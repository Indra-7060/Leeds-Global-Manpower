import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma, type Tx } from '../../db';
import { requirePerm, isErpAdmin } from '../../lib/auth';
import { parse, reqStr, optStr, optDate, optId, reqDate } from '../../lib/validate';
import { intId, paging, paged, sendCsv } from '../../lib/http';
import { dateOnly, localDate, iso } from '../../lib/dates';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import * as V from '../../../../src/lib/domain/v8';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { archiveFilter, archivedByName, assertActiveCompany } from '../../services/archive';
import { SF, n, eligibleWorkers, eligibleList, termFigures, invoiceState, received, outstandingOf, archiveBlockers } from '../../services/serviceFees';

/**
 * Blue-Collar service charges — port of the Next.js /service-fees module (saveServiceTerm, saveServiceInvoice,
 * saveServicePayment, eligibleWorkers in src/lib/repo/mutations-v8.ts). Money only: erp.finance (md, nitija, rec_admin).
 * Differences from Next.js (ERP conventions, no new business rule):
 *  • agreements are archived / restored with a reason (administrators) instead of deleted;
 *  • invoices are cancelled with a reason (only while they have no receipts) instead of deleted; a cancelled invoice
 *    stays visible and no longer counts as invoiced (as if deleted in Next.js);
 *  • receipts are never deleted or edited here (client decision A2 pending).
 */
const r = Router();
r.use(requirePerm('erp.finance'));
const ENTITY = 'servicefees'; // same activity_log entity as the Next.js app
const EVENT = 'servicefees:changed';

const yes = (v: unknown) => (v === 'Yes' || v === 'yes' || v === 'true' || v === '1' ? true : v === 'No' || v === 'no' || v === 'false' || v === '0' || v === '' ? false : v);
const bool = (def: boolean) => z.preprocess((v) => (v === undefined || v === null ? def : yes(v)), z.boolean({ message: 'Choose Yes or No' }));
const blank = (v: unknown) => (v === '' || v === null ? undefined : v);
const termBody = z.object({
  clientId: z.preprocess(blank, z.coerce.number({ message: 'Client is required.' }).int().min(1, 'Client is required.')),
  orderId: optId(), // blank = all orders of the client
  enabled: bool(false),
  currency: z.preprocess((v) => blank(v) ?? 'USD', z.enum(SF.currencies as [string, ...string[]], { message: 'Choose USD or QAR' })),
  basis: z.preprocess((v) => blank(v) ?? 'worker', z.enum(Object.keys(SF.basis) as [string, ...string[]], { message: 'Choose the charge basis' })),
  amount: z.preprocess(blank, z.coerce.number({ message: 'Negotiated charge is required.' }).finite().min(0, 'Negotiated charge must be at least 0.')),
  trigger: z.preprocess((v) => blank(v) ?? 'Verified arrival', z.enum(SF.triggers as [string, ...string[]], { message: 'Choose the invoice trigger' })),
  taxable: bool(false),
  notes: optStr(200),
});
const invoiceBody = z.object({
  termId: z.preprocess(blank, z.coerce.number({ message: 'Agreement is required.' }).int().min(1, 'Agreement is required.')),
  workers: z.preprocess(blank, z.coerce.number({ message: 'Workers invoiced must be a number.' }).int('Workers invoiced must be a whole number.').min(0, 'Workers invoiced must be at least 0.').optional()),
  invoiceNo: optStr(40),
  date: reqDate(),
  note: optStr(200),
});
const receiptBody = z.object({
  date: reqDate(),
  amount: z.preprocess(blank, z.coerce.number({ message: 'Amount is required.' }).finite().min(0.01, 'Amount must be at least 0.01.')),
  account: z.preprocess((v) => blank(v) ?? SF.defaultAccount, z.enum(SF.accounts as [string, ...string[]], { message: 'Choose the account' })),
  reference: optStr(200),
  note: optStr(200),
});
const reasonBody = z.object({ reason: reqStr(190) });

const money2 = (v: unknown) => n(v).toFixed(2);
const basisText = (b: string) => SF.basis[b] ?? b;
const userName = async (id: number | null) => (id ? (await prisma.user.findUnique({ where: { id }, select: { name: true } }))?.name ?? null : null);
const invInclude = { payments: { where: { direction: 'Incoming' }, orderBy: { id: 'asc' as const } } };
const termInclude = { client: { select: { id: true, name: true, segment: true, archivedAt: true } }, order: { select: { id: true, code: true, trade: true, qty: true, status: true } }, invoices: { include: invInclude, orderBy: { id: 'asc' as const } } };

async function loadTerm(db: Tx | typeof prisma, req: Request, id: number) {
  const t = await db.serviceFeeTerm.findFirst({ where: { id, workspace: req.ws }, include: termInclude });
  if (!t) throw notFound('Agreement not found.');
  return t;
}
type TermRow = Awaited<ReturnType<typeof loadTerm>>;
const assertNotArchived = (t: { archivedAt: Date | null }) => {
  if (t.archivedAt) throw conflict('This agreement is archived. An administrator must restore it before it can be changed or invoiced.');
};
async function termView(req: Request, t: TermRow) {
  const eligible = t.enabled ? await eligibleWorkers(prisma, req.ws, t) : 0;
  const { invoices, ...rest } = t;
  return { ...rest, basisLabel: basisText(t.basis), ...termFigures(t, eligible), allInvoices: invoices.length };
}
const invView = <T extends Parameters<typeof invoiceState>[0]>(i: T) => ({ ...i, received: received(i), outstanding: outstandingOf(i), state: invoiceState(i) });

/** Client must exist, must not be Corporate-only (Next.js rule) and — for new work — must not be archived (ERP rule). */
async function checkClientOrder(req: Request, x: { clientId: number; orderId?: number | null }, newWork: boolean) {
  const client = await prisma.client.findFirst({ where: { id: x.clientId, workspace: req.ws } });
  if (!client) throw badRequest('Client not found.', { clientId: 'Client not found.' });
  if (client.segment === 'Corporate') throw badRequest('Service charges apply to Blue-Collar clients; this company is Corporate-only.', { clientId: 'Service charges apply to Blue-Collar clients; this company is Corporate-only.' });
  if (newWork) assertActiveCompany(client);
  let order: { id: number; code: string } | null = null;
  if (x.orderId) {
    const o = await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws } });
    if (!o || o.clientId !== client.id) throw badRequest('That order does not belong to this client.', { orderId: 'That order does not belong to this client.' });
    order = o;
  }
  return { client, order };
}

// ───────────── meta & summary ─────────────
r.get('/meta', (_req, res) => res.json({
  triggers: SF.triggers, triggerStages: SF.stages, currencies: SF.currencies, basis: SF.basis, accounts: SF.accounts, defaultAccount: SF.defaultAccount, states: ['Unpaid', 'Partial', 'Paid', 'Cancelled'],
  notice: 'Client-paid service charges are kept apart from agency-paid revenue and costs. An invoice can only be created once workers have reached the agreed trigger. A fixed per-order charge is invoiceable once, after any worker reaches the trigger (assumption — confirm with the client). Taxes are only flagged, not calculated.',
}));

/** Dashboard figures (finance only). Outstanding / invoiced / collected per currency — USD and QAR are never converted. */
r.get('/summary', async (req, res) => {
  const [terms, invoices] = await Promise.all([
    prisma.serviceFeeTerm.findMany({ where: { workspace: req.ws, archivedAt: null }, include: { invoices: { include: invInclude } } }),
    prisma.serviceFeeInvoice.findMany({ where: { workspace: req.ws }, include: { ...invInclude, term: { select: { currency: true } } } }),
  ]);
  const cur = () => Object.fromEntries(SF.currencies.map((c) => [c, 0])) as Record<string, number>;
  const outstanding = cur(), invoiced = cur(), collected = cur(), estimate = cur();
  let workersReady = 0, ordersReady = 0, openInvoices = 0, cancelledInvoices = 0;
  for (const t of terms) {
    if (!t.enabled) continue;
    const f = termFigures(t, await eligibleWorkers(prisma, req.ws, t));
    if (t.basis === 'worker') workersReady += f.allowed; else ordersReady += f.allowed;
    estimate[t.currency] = V.round2((estimate[t.currency] ?? 0) + f.estimate);
  }
  for (const i of invoices) {
    const c = i.term.currency;
    collected[c] = V.round2((collected[c] ?? 0) + received(i));
    if (i.cancelledAt) { cancelledInvoices++; continue; }
    invoiced[c] = V.round2((invoiced[c] ?? 0) + n(i.amount));
    const out = outstandingOf(i);
    if (out > 0) { openInvoices++; outstanding[c] = V.round2((outstanding[c] ?? 0) + out); }
  }
  res.json({ agreements: terms.length, enabled: terms.filter((t) => t.enabled).length, workersReady, ordersReady, openInvoices, cancelledInvoices, outstanding, invoiced, collected, estimate });
});

// ───────────── agreements (terms) ─────────────
const termQuery = z.object({ q: optStr(100), clientId: optId(), enabled: z.enum(['1', '0', '']).optional(), currency: optStr(3), basis: optStr(10), archived: optStr(1), sort: z.enum(['newest', 'oldest', 'client', '']).optional() });
r.get('/terms', async (req, res) => {
  const q = parse(termQuery, req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, ...archiveFilter(q.archived) };
  if (q.clientId) where.clientId = q.clientId;
  if (q.enabled) where.enabled = q.enabled === '1';
  if (q.currency) where.currency = q.currency;
  if (q.basis) where.basis = q.basis;
  if (q.q) where.OR = [{ client: { name: { contains: q.q } } }, { order: { code: { contains: q.q } } }, { trigger: { contains: q.q } }, { notes: { contains: q.q } }];
  const orderBy: any = q.sort === 'oldest' ? [{ id: 'asc' }] : q.sort === 'client' ? [{ client: { name: 'asc' } }, { id: 'asc' }] : [{ id: 'desc' }];
  if (req.query.format === 'csv') {
    const all = await prisma.serviceFeeTerm.findMany({ where, include: termInclude, orderBy, take: 5000 });
    const rows = await Promise.all(all.map((t) => termView(req, t)));
    return sendCsv(res, `service-charge-agreements-${localDate()}.csv`, [
      ['ID', 'Client', 'Order', 'Status', 'Currency', 'Negotiated charge', 'Basis', 'Trigger', 'Taxable', 'Workers reached', 'Invoiceable now', 'Estimate', 'Invoiced', 'Collected', 'Outstanding', 'Notes', 'Archived', 'Archive reason'],
      ...rows.map((t) => [t.id, t.client.name, t.order?.code ?? 'All orders', t.enabled ? 'Active' : 'Not enabled', t.currency, money2(t.amount), t.basisLabel, t.trigger, t.taxable ? 'Yes' : 'No', t.enabled ? t.eligible : '', t.enabled ? t.allowed : '', money2(t.estimate), money2(t.invoiced), money2(t.collected), money2(t.outstanding), t.notes, t.archivedAt ? iso(t.archivedAt) : '', t.archiveReason ?? '']),
    ]);
  }
  const [items, total] = await Promise.all([prisma.serviceFeeTerm.findMany({ where, include: termInclude, orderBy, skip: p.skip, take: p.take }), prisma.serviceFeeTerm.count({ where })]);
  res.json(paged(await Promise.all(items.map((t) => termView(req, t))), total, p));
});

r.post('/terms', async (req, res) => {
  const x = parse(termBody, req.body);
  const { client, order } = await checkClientOrder(req, x, true);
  const data = { clientId: client.id, orderId: order?.id ?? null, enabled: x.enabled, currency: x.currency, basis: x.basis, amount: x.amount, trigger: x.trigger, taxable: x.taxable, notes: x.notes ?? '' };
  const t = await prisma.$transaction(async (tx) => {
    const t = await tx.serviceFeeTerm.create({ data: { ...data, workspace: req.ws } });
    await audit(req, 'SERVICE_TERM_CREATED', ENTITY, t.id, `Service-charge agreement added: ${data.currency} ${data.amount} ${basisText(data.basis)}, ${data.enabled ? 'enabled' : 'not enabled'}${order ? ` (order ${order.code})` : ''}`, { client: client.name, tx });
    return t;
  });
  emitApp('ERP', EVENT, { id: t.id });
  res.status(201).json(t);
});

r.get('/terms/:id', async (req, res) => {
  const t = await loadTerm(prisma, req, intId(req.params.id));
  const view = await termView(req, t);
  const invoices = await Promise.all(t.invoices.map(async (i) => ({ ...invView(i), cancelledBy: await userName(i.cancelledById) })));
  const receipts = t.invoices.flatMap((i) => i.payments.map((p) => ({ ...p, invoiceCode: i.code, invoiceId: i.id }))).sort((a, b) => +b.date - +a.date || b.id - a.id);
  res.json({ ...view, archivedBy: await archivedByName(t), invoices, receipts, eligibleDetail: await eligibleList(prisma, req.ws, t) });
});

/** Who / what counts towards the trigger right now. */
r.get('/terms/:id/eligible', async (req, res) => {
  const t = await loadTerm(prisma, req, intId(req.params.id));
  const eligible = await eligibleWorkers(prisma, req.ws, t);
  const f = termFigures(t, eligible);
  res.json({ enabled: t.enabled, basis: t.basis, trigger: t.trigger, eligible, invoicedWorkers: f.invoicedWorkers, invoiceCount: f.invoiceCount, allowed: f.allowed, ...(await eligibleList(prisma, req.ws, t)) });
});

r.put('/terms/:id', async (req, res) => {
  const old = await loadTerm(prisma, req, intId(req.params.id));
  assertNotArchived(old);
  const x = parse(termBody, req.body);
  const { client, order } = await checkClientOrder(req, x, x.clientId !== old.clientId);
  const data = { clientId: client.id, orderId: order?.id ?? null, enabled: x.enabled, currency: x.currency, basis: x.basis, amount: x.amount, trigger: x.trigger, taxable: x.taxable, notes: x.notes ?? '', updatedAt: new Date() };
  const yn = (b: boolean) => (b ? 'Yes' : 'No');
  const changes = ([['client', old.client.name, client.name], ['order', old.order?.code ?? 'All orders', order?.code ?? 'All orders'], ['enabled', yn(old.enabled), yn(data.enabled)],
    ['currency', old.currency, data.currency], ['basis', basisText(old.basis), basisText(data.basis)], ['charge', money2(old.amount), money2(data.amount)],
    ['trigger', old.trigger, data.trigger], ['taxable', yn(old.taxable), yn(data.taxable)], ['notes', old.notes || '—', data.notes || '—']] as [string, string, string][])
    .filter(([, a, b]) => a !== b).map(([k, a, b]) => `${k}: ${a} → ${b}`).join('; ');
  const u = await prisma.$transaction(async (tx) => {
    const u = await tx.serviceFeeTerm.update({ where: { id: old.id }, data });
    await audit(req, 'SERVICE_TERM_UPDATED', ENTITY, old.id, `Service-charge terms updated (${data.enabled ? 'enabled' : 'disabled'})${changes ? ` – ${changes}` : ''}`, { client: client.name, tx });
    return u;
  });
  emitApp('ERP', EVENT, { id: old.id });
  res.json(u);
});

/** Archive / restore (administrators, with a reason) instead of the Next.js delete. Nothing linked is deleted. */
r.post('/terms/:id/archive', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can archive a service-charge agreement');
  const t = await loadTerm(prisma, req, intId(req.params.id));
  if (t.archivedAt) throw conflict('This agreement is already archived');
  const { reason } = parse(reasonBody, req.body);
  const blockers = archiveBlockers(t.invoices, t.currency);
  if (blockers.length) throw conflict(`This agreement cannot be archived yet: ${blockers.join('; ')}.`, { blockers });
  const u = await prisma.$transaction(async (tx) => {
    const u = await tx.serviceFeeTerm.update({ where: { id: t.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason, updatedAt: new Date() } });
    await audit(req, 'SERVICE_TERM_ARCHIVED', ENTITY, t.id, `Service-charge agreement (${t.currency} ${money2(t.amount)} ${basisText(t.basis)}) archived: ${reason}`, { client: t.client.name, tx });
    return u;
  });
  emitApp('ERP', EVENT, { id: t.id });
  res.json(u);
});
r.post('/terms/:id/restore', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can restore a service-charge agreement');
  const t = await loadTerm(prisma, req, intId(req.params.id));
  if (!t.archivedAt) throw conflict('This agreement is not archived');
  const u = await prisma.$transaction(async (tx) => {
    const u = await tx.serviceFeeTerm.update({ where: { id: t.id }, data: { archivedAt: null, archivedById: null, archiveReason: null, updatedAt: new Date() } });
    await audit(req, 'SERVICE_TERM_RESTORED', ENTITY, t.id, `Service-charge agreement restored from the archive (was archived: ${t.archiveReason ?? ''})`, { client: t.client.name, tx });
    return u;
  });
  emitApp('ERP', EVENT, { id: t.id });
  res.json(u);
});

/** Audit trail of one agreement: rows written by the ERP (entityId = agreement id) and Next.js rows for its invoices (record code). */
r.get('/terms/:id/history', async (req, res) => {
  const t = await loadTerm(prisma, req, intId(req.params.id));
  const codes = t.invoices.map((i) => i.code);
  res.json(await prisma.activityLog.findMany({
    where: { workspace: req.ws, entity: ENTITY, OR: [{ entityId: String(t.id) }, ...(codes.length ? [{ recordCode: { in: codes } }] : [])] },
    orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 200, select: { id: true, at: true, action: true, text: true, recordCode: true, app: true, user: { select: { name: true } } },
  }));
});

// ───────────── invoices ─────────────
const STATES = ['Unpaid', 'Partial', 'Paid', 'Cancelled'] as const;
const invQuery = z.object({ q: optStr(100), clientId: optId(), termId: optId(), currency: optStr(3), state: z.enum([...STATES, '']).optional(), from: optDate(), to: optDate() });
r.get('/invoices', async (req, res) => {
  const q = parse(invQuery, req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, term: { ...(q.clientId ? { clientId: q.clientId } : {}), ...(q.currency ? { currency: q.currency } : {}) } };
  if (q.termId) where.termId = q.termId;
  if (q.from || q.to) where.date = { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { invoiceNo: { contains: q.q } }, { term: { client: { name: { contains: q.q } } } }];
  if (q.state === 'Cancelled') where.cancelledAt = { not: null };
  else if (q.state) where.cancelledAt = null;
  // Paid / Partial / Unpaid depend on the receipts, so the (small) filtered set is evaluated in memory.
  const all = (await prisma.serviceFeeInvoice.findMany({ where, include: { ...invInclude, term: { select: { id: true, currency: true, basis: true, archivedAt: true, client: { select: { id: true, name: true } } } } }, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: 20000 }))
    .map(invView).filter((i) => !q.state || i.state === q.state);
  if (req.query.format === 'csv') {
    return sendCsv(res, `service-charge-invoices-${localDate()}.csv`, [
      ['Invoice', 'Client', 'Date', 'Invoice no.', 'Basis', 'Workers', 'Currency', 'Amount', 'Received', 'Outstanding', 'Status', 'Cancel reason', 'Remarks'],
      ...all.map((i) => [i.code, i.term.client.name, iso(i.date), i.invoiceNo, basisText(i.term.basis), i.term.basis === 'order' ? '' : i.workers, i.term.currency, money2(i.amount), money2(i.received), money2(i.outstanding), i.state, i.cancelReason ?? '', i.note]),
    ]);
  }
  const totals: Record<string, { amount: number; received: number; outstanding: number }> = {};
  for (const i of all) {
    const t = (totals[i.term.currency] ??= { amount: 0, received: 0, outstanding: 0 });
    if (!i.cancelledAt) t.amount = V.round2(t.amount + n(i.amount));
    t.received = V.round2(t.received + i.received); t.outstanding = V.round2(t.outstanding + Math.max(0, i.outstanding));
  }
  res.json({ ...paged(all.slice(p.skip, p.skip + p.take).map(({ payments, ...i }) => ({ ...i, receiptCount: payments.length })), all.length, p), totals });
});

r.post('/invoices', async (req, res) => {
  const x = parse(invoiceBody, req.body);
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM service_fee_terms WHERE id = ${x.termId} FOR UPDATE`; // one invoice at a time per agreement
    const t = await tx.serviceFeeTerm.findFirst({ where: { id: x.termId, workspace: req.ws }, include: { client: true, invoices: { include: invInclude } } });
    if (!t) throw badRequest('Agreement not found.', { termId: 'Agreement not found.' });
    assertNotArchived(t);
    if (!t.enabled) throw badRequest('This client has no service charge enabled — nothing can be invoiced.', { termId: 'This client has no service charge enabled — nothing can be invoiced.' });
    const f = termFigures(t, await eligibleWorkers(tx, req.ws, t));
    const workers = t.basis === 'order' ? 1 : Number(x.workers ?? 0);
    const notReached = `The agreed trigger (“${t.trigger}”) has not been reached by any un-invoiced worker yet.`;
    if (f.allowed <= 0) throw badRequest(notReached, { termId: notReached });
    if (workers < 1) throw badRequest('Enter the number of workers to invoice.', { workers: 'Enter the number of workers to invoice.' });
    const tooMany = `Only ${f.allowed} worker(s) have reached “${t.trigger}” and are not yet invoiced.`;
    if (workers > f.allowed) throw badRequest(tooMany, { workers: tooMany });
    const amount = V.serviceInvoiceAmount({ basis: t.basis, amount: n(t.amount) }, workers);
    const code = await nextCode(tx, req.ws, 'serviceinv', 'SI', (c) => tx.serviceFeeInvoice.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    const inv = await tx.serviceFeeInvoice.create({ data: { workspace: req.ws, code, termId: t.id, invoiceNo: x.invoiceNo ?? '', date: dateOnly(x.date)!, workers, amount, note: x.note ?? '' } });
    await audit(req, 'SERVICE_INVOICE_CREATED', ENTITY, t.id, `Service-charge invoice ${code}: ${t.currency} ${amount} for ${t.basis === 'order' ? 'the order' : workers + ' worker(s)'}`, { code, client: t.client.name, tx });
    return inv;
  });
  emitApp('ERP', EVENT, { id: out.termId });
  res.status(201).json(out);
});

async function loadInvoice(db: Tx | typeof prisma, req: Request, id: number) {
  const i = await db.serviceFeeInvoice.findFirst({ where: { id, workspace: req.ws }, include: { ...invInclude, term: { include: { client: { select: { id: true, name: true } } } } } });
  if (!i) throw notFound('Invoice not found.');
  return i;
}
r.get('/invoices/:id', async (req, res) => {
  const i = await loadInvoice(prisma, req, intId(req.params.id));
  res.json({ ...invView(i), cancelledBy: await userName(i.cancelledById) });
});

/** Cancel with a reason — only while no receipt is recorded against it (receipts are never deleted). */
r.post('/invoices/:id/cancel', async (req, res) => {
  const id = intId(req.params.id);
  const { reason } = parse(reasonBody, req.body);
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM service_fee_invoices WHERE id = ${id} FOR UPDATE`;
    const i = await loadInvoice(tx, req, id);
    if (i.cancelledAt) throw conflict(`${i.code} is already cancelled`);
    if (i.payments.length) throw conflict(`${i.code} has ${i.payments.length} receipt(s) recorded against it and cannot be cancelled. Receipts are never deleted.`, { receipts: i.payments.map((p) => p.receiptNo) });
    const u = await tx.serviceFeeInvoice.update({ where: { id }, data: { cancelledAt: new Date(), cancelledById: req.user.id, cancelReason: reason } });
    await audit(req, 'SERVICE_INVOICE_CANCELLED', ENTITY, i.termId, `Service-charge invoice ${i.code} (${i.term.currency} ${money2(i.amount)}) cancelled: ${reason}`, { code: i.code, client: i.term.client.name, tx });
    return u;
  });
  emitApp('ERP', EVENT, { id: out.termId });
  res.json(out);
});

// ───────────── receipts ─────────────
r.post('/invoices/:id/receipts', async (req, res) => {
  const id = intId(req.params.id);
  const x = parse(receiptBody, req.body);
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM service_fee_invoices WHERE id = ${id} FOR UPDATE`; // no two receipts beyond the outstanding amount
    const i = await loadInvoice(tx, req, id);
    if (i.cancelledAt) throw conflict(`${i.code} is cancelled — no receipt can be recorded against it.`);
    assertNotArchived(i.term);
    const outstanding = outstandingOf(i);
    const only = `Only ${i.term.currency} ${outstanding} is outstanding on ${i.code}.`;
    if (x.amount > outstanding + 0.001) throw badRequest(only, { amount: only });
    const receiptNo = await nextCode(tx, req.ws, 'receipt', 'RC', (c) => tx.receivablePayment.findFirst({ where: { workspace: req.ws, receiptNo: c }, select: { id: true } }));
    const p = await tx.receivablePayment.create({ data: { workspace: req.ws, direction: 'Incoming', date: dateOnly(x.date)!, amount: x.amount, currency: i.term.currency, account: x.account, category: 'Service charge', receiptNo, reference: x.reference ?? '', note: x.note ?? '', serviceInvoiceId: i.id, createdById: req.user.id } });
    await audit(req, 'SERVICE_RECEIPT_ADDED', ENTITY, i.termId, `Received ${i.term.currency} ${x.amount} against ${i.code} — receipt ${receiptNo}`, { code: i.code, client: i.term.client.name, tx });
    return { ...p, termId: i.termId };
  });
  emitApp('ERP', EVENT, { id: out.termId });
  res.status(201).json(out);
});

const rcQuery = z.object({ q: optStr(100), clientId: optId(), termId: optId(), currency: optStr(3), account: optStr(20), from: optDate(), to: optDate() });
r.get('/receipts', async (req, res) => {
  const q = parse(rcQuery, req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, direction: 'Incoming', serviceInvoiceId: { not: null } };
  if (q.clientId || q.termId) where.serviceInvoice = { ...(q.termId ? { termId: q.termId } : {}), ...(q.clientId ? { term: { clientId: q.clientId } } : {}) };
  if (q.currency) where.currency = q.currency;
  if (q.account) where.account = q.account;
  if (q.from || q.to) where.date = { ...(q.from ? { gte: dateOnly(q.from) } : {}), ...(q.to ? { lte: dateOnly(q.to) } : {}) };
  if (q.q) where.OR = [{ receiptNo: { contains: q.q } }, { reference: { contains: q.q } }, { serviceInvoice: { code: { contains: q.q } } }, { serviceInvoice: { term: { client: { name: { contains: q.q } } } } }];
  const include = { serviceInvoice: { select: { id: true, code: true, termId: true, cancelledAt: true, term: { select: { client: { select: { id: true, name: true } } } } } } };
  const orderBy = [{ date: 'desc' as const }, { id: 'desc' as const }];
  if (req.query.format === 'csv') {
    const all = await prisma.receivablePayment.findMany({ where, include, orderBy, take: 20000 });
    return sendCsv(res, `service-charge-receipts-${localDate()}.csv`, [
      ['Receipt', 'Date', 'Client', 'Invoice', 'Currency', 'Amount', 'Account', 'Reference', 'Remarks'],
      ...all.map((x) => [x.receiptNo, iso(x.date), x.serviceInvoice?.term.client.name, x.serviceInvoice?.code, x.currency, money2(x.amount), x.account, x.reference, x.note]),
    ]);
  }
  const [items, total, sums] = await Promise.all([
    prisma.receivablePayment.findMany({ where, include, orderBy, skip: p.skip, take: p.take }), prisma.receivablePayment.count({ where }),
    prisma.receivablePayment.groupBy({ by: ['currency'], where, _sum: { amount: true } }),
  ]);
  res.json({ ...paged(items, total, p), totals: Object.fromEntries(sums.map((s) => [s.currency, n(s._sum.amount)])) });
});

export default r;
