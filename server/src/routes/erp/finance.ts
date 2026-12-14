import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Tx } from '../../db';
import { requirePerm, isErpAdmin } from '../../lib/auth';
import { parse, reqStr, optStr, optNum, optDate, reqDate, optId, reqInt, defined } from '../../lib/validate';
import { intId, sendCsv, sortOrder, wantsPage, paging, paged } from '../../lib/http';
import { dateOnly, localDate, iso } from '../../lib/dates';
import { notFound, badRequest, conflict, forbidden } from '../../lib/errors';
import { C } from '../../../../src/lib/config';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { earned } from '../../services/process';
import { assertActiveAgency } from '../../services/archive';

/** Step 6 — agency orders, payments and the monthly cost tracker. Money: md, nitija and recruitment admins only (erp.finance). */
const r = Router();
r.use(requirePerm('erp.finance'));
const n = (v: any) => Number(v ?? 0);
const agencyTotal = (a: { quantity: number; feePerHead: any; otherCharges: any }) => a.quantity * n(a.feePerHead) + n(a.otherCharges);
const paidOf = (pays: { amount: any; status: string }[]) => pays.filter((p) => p.status !== 'CANCELLED').reduce((s, p) => s + n(p.amount), 0);

r.get('/meta', (_req, res) => res.json({ accounts: C.financeAccounts, categories: C.financeCategories, receiptCategories: RECEIPT_CATEGORIES, currency: C.app.currency }));

// ── agency orders ──
const aoBody = z.object({ agencyId: reqInt(1), orderId: optId(), quantity: reqInt(1), feePerHead: z.coerce.number().min(0), otherCharges: optNum(0), currency: optStr(3), orderDate: optDate(), status: z.enum(['OPEN', 'PARTLY_PAID', 'PAID', 'CANCELLED']).optional(), notes: optStr(5000) });
r.get('/agency-orders', async (req, res) => {
  const q = parse(z.object({ agencyId: optId(), orderId: optId(), status: optStr(20), q: optStr(100) }), req.query);
  const where: any = { workspace: req.ws, agencyId: q.agencyId ?? undefined, orderId: q.orderId ?? undefined, status: q.status ?? undefined };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { agency: { name: { contains: q.q } } }, { order: { code: { contains: q.q } } }, { order: { trade: { contains: q.q } } }, { client: { name: { contains: q.q } } }];
  const orderBy = sortOrder(req.query, { code: (d) => ({ id: d }), date: (d) => ({ orderDate: d }), agency: (d) => ({ agency: { name: d } }), order: (d) => ({ order: { code: d } }), status: (d) => ({ status: d }), qty: (d) => ({ quantity: d }) }, [{ createdAt: 'desc' }, { id: 'desc' }]);
  const items = await prisma.agencyOrder.findMany({ where, orderBy, take: 5000,
    include: { agency: { select: { id: true, name: true } }, order: { select: { id: true, code: true, trade: true } }, client: { select: { name: true } }, payments: { select: { amount: true, status: true } } } });
  const out = items.map(({ payments, ...a }) => { const total = agencyTotal(a); const paid = paidOf(payments); return { ...a, total, paid, balance: Math.round((total - paid) * 100) / 100 }; });
  // total / paid / balance are computed, so they are sorted here rather than in the query
  const rs = typeof req.query.sort === 'string' ? req.query.sort : '', rd = rs.startsWith('-') ? -1 : 1, rk = rs.replace(/^-/, '');
  if (rk === 'total' || rk === 'paid' || rk === 'balance') out.sort((a: any, b: any) => (a[rk] - b[rk]) * rd || b.id - a.id);
  if (req.query.format === 'csv') return sendCsv(res, `agency-orders-${localDate()}.csv`, [['Code', 'Date', 'Agency', 'Order', 'Company', 'Qty', 'Fee/head', 'Other charges', 'Total', 'Paid', 'Balance', 'Status'], ...out.map((a) => [a.code, iso(a.orderDate), a.agency.name, a.order?.code, a.client?.name, a.quantity, n(a.feePerHead), n(a.otherCharges), a.total, a.paid, a.balance, a.status])]);
  if (!wantsPage(req.query)) return res.json(out);
  const p = paging(req.query);
  res.json(paged(out.slice(p.skip, p.skip + p.take), out.length, p));
});
r.post('/agency-orders', async (req, res) => {
  const x = parse(aoBody, req.body);
  const agency = await prisma.agency.findFirst({ where: { id: x.agencyId, workspace: req.ws } });
  if (!agency) throw notFound('Agency not found');
  assertActiveAgency(agency);
  const order = x.orderId ? await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws } }) : null;
  if (x.orderId && !order) throw notFound('Order not found');
  const a = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, req.ws, 'agencyorder', 'AO', (c) => tx.agencyOrder.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    return tx.agencyOrder.create({ data: { workspace: req.ws, code, agencyId: agency.id, orderId: order?.id ?? null, clientId: order?.clientId ?? null, quantity: x.quantity, feePerHead: x.feePerHead, otherCharges: x.otherCharges ?? 0, currency: (x.currency || C.app.currency).toUpperCase(), orderDate: dateOnly(x.orderDate || localDate()), notes: x.notes ?? null, createdById: req.user.id } });
  });
  await audit(req, 'AGENCY_ORDER_CREATED', 'finance', a.id, `Agency order ${a.code}: ${a.quantity} × ${n(a.feePerHead)} with ${agency.name}`, { code: a.code });
  emitApp('ERP', 'finance:changed', {});
  res.status(201).json(a);
});
async function loadAO(req: any, id: number) {
  const a = await prisma.agencyOrder.findFirst({ where: { id, workspace: req.ws }, include: { agency: true, order: { select: { id: true, code: true, trade: true, client: { select: { name: true } } } }, payments: { orderBy: { date: 'desc' } } } });
  if (!a) throw notFound('Agency order not found');
  const total = agencyTotal(a); const paid = paidOf(a.payments);
  return { ...a, total, paid, balance: Math.round((total - paid) * 100) / 100 };
}
r.get('/agency-orders/:id', async (req, res) => res.json(await loadAO(req, intId(req.params.id))));
/** Locks one agency order row for the rest of the transaction and returns it with the amount paid by its non-cancelled payments. */
async function lockAO(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT id FROM agency_orders WHERE id = ${id} FOR UPDATE`;
  const cur = await tx.agencyOrder.findUniqueOrThrow({ where: { id }, include: { payments: { select: { amount: true, status: true } } } });
  return { cur, total: agencyTotal(cur), paid: paidOf(cur.payments) };
}
const AO_FIELDS: [string, string, 'n' | 'd' | 's'][] = [['quantity', 'quantity', 's'], ['feePerHead', 'fee per head', 'n'], ['otherCharges', 'other charges', 'n'], ['status', 'status', 's'], ['orderDate', 'order date', 'd'], ['notes', 'notes', 's']];
const aoShow = (t: 'n' | 'd' | 's', v: any) => (v == null || v === '' ? '—' : t === 'd' ? iso(v) : t === 'n' ? n(v).toFixed(2) : String(v));
const aoDiff = (before: any, after: any) => AO_FIELDS.filter(([k, , t]) => aoShow(t, before[k]) !== aoShow(t, after[k])).map(([k, l, t]) => `${l}: ${aoShow(t, before[k])} → ${aoShow(t, after[k])}`).join('; ');
r.put('/agency-orders/:id', async (req, res) => {
  const a = await loadAO(req, intId(req.params.id));
  const x = parse(aoBody.partial(), req.body);
  if (x.agencyId && x.agencyId !== a.agencyId) throw conflict('The agency of an agency order cannot be changed');
  const { before, u } = await prisma.$transaction(async (tx) => {
    const { cur, paid } = await lockAO(tx, a.id); // payments cannot be added or cancelled meanwhile
    if (x.quantity !== undefined || x.feePerHead !== undefined || x.otherCharges !== undefined) {
      const total = agencyTotal({ quantity: x.quantity ?? cur.quantity, feePerHead: x.feePerHead ?? cur.feePerHead, otherCharges: x.otherCharges === undefined ? cur.otherCharges : x.otherCharges });
      if (total + 0.005 < paid) throw badRequest(`The new total (${total.toFixed(2)}) is less than the amount already paid (${paid.toFixed(2)})`, { quantity: 'Total below amount paid', feePerHead: 'Total below amount paid' });
    }
    if (x.status === 'CANCELLED' && cur.status !== 'CANCELLED' && cur.payments.some((p) => p.status !== 'CANCELLED'))
      throw conflict('This agency order has payments – cancel those payments before cancelling the agency order', { status: 'Has payments' });
    const u = await tx.agencyOrder.update({ where: { id: a.id }, data: defined({ quantity: x.quantity, feePerHead: x.feePerHead, otherCharges: x.otherCharges, status: x.status, notes: x.notes, orderDate: x.orderDate === undefined ? undefined : dateOnly(x.orderDate) }) as any });
    return { before: cur, u };
  });
  const changes = aoDiff(before, u);
  await audit(req, 'AGENCY_ORDER_UPDATED', 'finance', a.id, `Agency order ${a.code} updated${changes ? ` – ${changes}` : ' (no changes)'}`, { code: a.code });
  emitApp('ERP', 'finance:changed', {});
  res.json(u);
});
/** Payment to an agency = an Outgoing "Agency payment" row in the existing finance ledger (visible in the Next.js finance screen). */
const payBody = z.object({ date: reqDate(), amount: z.coerce.number().positive('Amount must be more than 0'), account: z.enum(C.financeAccounts as [string, ...string[]]), method: optStr(30), ref: optStr(190), note: optStr(190), category: z.enum(['Agency payment', 'Agency advance']).optional() });
r.post('/agency-orders/:id/payments', async (req, res) => {
  const a = await loadAO(req, intId(req.params.id));
  if (a.status === 'CANCELLED') throw conflict('This agency order is cancelled');
  const x = parse(payBody, req.body);
  const out = await prisma.$transaction(async (tx) => {
    // Balance and status are decided on the locked row with the payments as they are now (two payments at once cannot overpay).
    const { cur, total, paid: paidBefore } = await lockAO(tx, a.id);
    if (cur.status === 'CANCELLED') throw conflict('This agency order is cancelled');
    const balance = Math.round((total - paidBefore) * 100) / 100;
    if (x.amount > balance + 0.005) throw badRequest(`Payment is more than the balance (${balance.toFixed(2)})`, { amount: 'More than balance' });
    const p = await tx.financeEntry.create({ data: { workspace: req.ws, date: dateOnly(x.date)!, division: 'labour', direction: 'Outgoing', account: x.account, party: a.agency.name, client: a.order?.client.name ?? '', country: a.agency.country, orderRef: a.order?.code ?? a.code,
      category: x.category ?? 'Agency payment', amount: x.amount, ref: x.ref ?? '', note: x.note ?? `Agency order ${a.code}`, agencyOrderId: a.id, orderId: a.orderId, method: x.method ?? '', status: 'COMPLETED', createdById: req.user.id } });
    const paid = paidBefore + x.amount;
    await tx.agencyOrder.update({ where: { id: a.id }, data: { status: paid + 0.005 >= total ? 'PAID' : 'PARTLY_PAID' } });
    return p;
  });
  await audit(req, 'AGENCY_PAYMENT', 'finance', out.id, `Payment ${x.amount.toFixed(2)} to ${a.agency.name} for ${a.code}`, { code: a.code });
  emitApp('ERP', 'finance:changed', {});
  res.status(201).json(await loadAO(req, a.id));
});
/** Money records are never deleted: a wrong payment is cancelled (kept for the audit trail). */
r.post('/payments/:pid/cancel', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden();
  const p = await prisma.financeEntry.findFirst({ where: { id: intId(req.params.pid), workspace: req.ws, agencyOrderId: { not: null } } });
  if (!p) throw notFound('Payment not found');
  if (p.status === 'CANCELLED') throw conflict('Already cancelled');
  const reason = parse(z.object({ reason: reqStr(150) }), req.body).reason;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM agency_orders WHERE id = ${p.agencyOrderId!} FOR UPDATE`;
    const done = await tx.financeEntry.updateMany({ where: { id: p.id, status: { not: 'CANCELLED' } }, data: { status: 'CANCELLED', note: `${p.note} [CANCELLED: ${reason}]`.slice(0, 190), cancelledAt: new Date(), cancelledById: req.user.id, cancelReason: reason } });
    if (!done.count) throw conflict('Already cancelled');
    const { total, paid } = await lockAO(tx, p.agencyOrderId!);
    await tx.agencyOrder.update({ where: { id: p.agencyOrderId! }, data: { status: paid <= 0 ? 'OPEN' : paid + 0.005 >= total ? 'PAID' : 'PARTLY_PAID' } });
  });
  const a = await loadAO(req, p.agencyOrderId!);
  await audit(req, 'AGENCY_PAYMENT_CANCELLED', 'finance', p.id, `Payment ${n(p.amount).toFixed(2)} cancelled: ${reason}`);
  emitApp('ERP', 'finance:changed', {});
  res.json(await loadAO(req, a.id));
});

// ── Leads Global expenses (outgoing ledger rows that are not agency payments) ──
const expBody = z.object({ date: reqDate(), amount: z.coerce.number().positive(), account: z.enum(C.financeAccounts as [string, ...string[]]), category: z.enum(C.financeCategories as [string, ...string[]]), party: reqStr(190), orderId: optId(), ref: optStr(190), note: optStr(190) });
r.get('/expenses', async (req, res) => {
  const q = parse(z.object({ month: optStr(7), q: optStr(100), category: optStr(60), status: optStr(12) }), req.query);
  const ym = q.month || localDate().slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  const where: any = { workspace: req.ws, division: 'labour', direction: 'Outgoing', agencyOrderId: null, category: q.category ?? undefined, status: q.status ?? undefined, date: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } };
  if (q.q) where.OR = [{ party: { contains: q.q } }, { category: { contains: q.q } }, { ref: { contains: q.q } }, { note: { contains: q.q } }, { orderRef: { contains: q.q } }, { client: { contains: q.q } }];
  const orderBy = sortOrder(req.query, { date: (d) => ({ date: d }), amount: (d) => ({ amount: d }), category: (d) => ({ category: d }), party: (d) => ({ party: d }), account: (d) => ({ account: d }), status: (d) => ({ status: d }) }, [{ date: 'desc' }, { id: 'desc' }]);
  if (!wantsPage(req.query)) return res.json(await prisma.financeEntry.findMany({ where, orderBy }));
  const p = paging(req.query);
  const [items, total, sum] = await Promise.all([prisma.financeEntry.findMany({ where, orderBy, skip: p.skip, take: p.take }), prisma.financeEntry.count({ where }),
    prisma.financeEntry.aggregate({ where: { ...where, status: { not: 'CANCELLED' } }, _sum: { amount: true } })]);
  res.json({ ...paged(items, total, p), totalAmount: n(sum._sum.amount) });
});
r.post('/expenses', async (req, res) => {
  const x = parse(expBody, req.body);
  const order = x.orderId ? await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws }, include: { client: true } }) : null;
  const e = await prisma.financeEntry.create({ data: { workspace: req.ws, date: dateOnly(x.date)!, division: 'labour', direction: 'Outgoing', account: x.account, party: x.party, client: order?.client.name ?? '', country: order?.country ?? '', orderRef: order?.code ?? '', category: x.category, amount: x.amount, ref: x.ref ?? '', note: x.note ?? '', orderId: order?.id ?? null, status: 'COMPLETED', createdById: req.user.id } });
  await audit(req, 'EXPENSE_ADDED', 'finance', e.id, `${x.category} ${x.amount.toFixed(2)} – ${x.party}`);
  emitApp('ERP', 'finance:changed', {});
  res.status(201).json(e);
});

// ── Manual edit / cancel of expenses and client receipts ──
// Money rows are never deleted. A wrong row is corrected (each change is written to activity_log as before → after)
// or cancelled with a reason; cancelled rows stay visible but are excluded from every total.
type Kind = 'expense' | 'receipt';
const KIND = {
  expense: { direction: 'Outgoing', label: 'Expense', act: 'EXPENSE' },
  receipt: { direction: 'Incoming', label: 'Receipt', act: 'RECEIPT' },
} as const;
/** Incoming categories offered for money received from clients (existing finance categories only — none added). */
export const RECEIPT_CATEGORIES = ['Client visa charge', 'Refund', 'Other'] as const;
/** A genuine client receipt: incoming labour money in a receipt category, not tied to an agency order.
 *  Agency deposits ("Agency advance") and agency-linked rows are managed in their own flows, never here. */
export const isClientReceipt = (e: { direction: string; division: string; category: string; agencyOrderId: number | null }) =>
  e.direction === 'Incoming' && e.division === 'labour' && e.agencyOrderId == null && (RECEIPT_CATEGORIES as readonly string[]).includes(e.category);
const CLIENT_RECEIPTS = { division: 'labour', direction: 'Incoming', agencyOrderId: null, category: { in: [...RECEIPT_CATEGORIES] } };
const monthRange = (month?: string) => {
  const ym = month || localDate().slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  return { ym, range: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } };
};
async function loadEntry(req: any, kind: Kind) {
  const e = await prisma.financeEntry.findFirst({ where: { id: intId(req.params.id), workspace: req.ws, division: 'labour', direction: KIND[kind].direction, agencyOrderId: null }, include: { _count: { select: { allocations: true } } } });
  if (!e) throw notFound(`${KIND[kind].label} not found`);
  if (kind === 'receipt' && !isClientReceipt(e))
    throw conflict(`This entry (category “${e.category}”) is not a payment received from a client. It can only be changed where it was recorded (agency deposits / allocations).`);
  return e;
}
function assertEditable(e: { status: string; _count: { allocations: number } }) {
  if (e.status === 'CANCELLED') throw conflict('This entry is cancelled and can no longer be changed');
  if (e._count.allocations > 0) throw conflict('This entry has order/candidate allocations. Change it from the finance allocations screen instead');
}
async function orderOf(req: any, orderId: number | null | undefined) {
  if (!orderId) return null;
  const o = await prisma.order.findFirst({ where: { id: orderId, workspace: req.ws }, include: { client: true } });
  if (!o) throw badRequest('Order not found', { orderId: 'Not found' });
  return o;
}
const FIELDS: [string, string][] = [['date', 'date'], ['amount', 'amount'], ['account', 'account'], ['category', 'category'], ['party', 'party'], ['client', 'client'], ['orderRef', 'order'], ['method', 'method'], ['ref', 'reference'], ['note', 'note']];
const show = (k: string, v: any) => (v == null || v === '' ? '—' : k === 'date' ? iso(v) : k === 'amount' ? n(v).toFixed(2) : String(v));
function diffText(before: any, after: any) {
  return FIELDS.filter(([k]) => show(k, before[k]) !== show(k, after[k])).map(([k, l]) => `${l}: ${show(k, before[k])} → ${show(k, after[k])}`).join('; ');
}

r.put('/expenses/:id', async (req, res) => {
  const e = await loadEntry(req, 'expense');
  assertEditable(e);
  const x = parse(expBody.partial().extend({ orderId: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(1).nullable().optional()) }), req.body);
  const data: any = defined({ account: x.account, category: x.category, party: x.party, ref: x.ref, note: x.note, amount: x.amount });
  if (x.date) data.date = dateOnly(x.date);
  if (x.orderId !== undefined) { const o = await orderOf(req, x.orderId); Object.assign(data, { orderId: o?.id ?? null, orderRef: o?.code ?? '', client: o?.client.name ?? '', country: o?.country ?? '' }); }
  Object.assign(data, { updatedAt: new Date(), updatedById: req.user.id });
  const u = await prisma.financeEntry.update({ where: { id: e.id }, data });
  const changes = diffText(e, u);
  await audit(req, 'EXPENSE_UPDATED', 'finance', e.id, `Expense #${e.id} edited${changes ? ` – ${changes}` : ' (no changes)'}`);
  emitApp('ERP', 'finance:changed', {});
  res.json(u);
});

const receiptBody = z.object({
  date: reqDate(), amount: z.coerce.number().positive(), account: z.enum(C.financeAccounts as [string, ...string[]]), category: z.enum(RECEIPT_CATEGORIES),
  clientId: optId(), party: optStr(190), orderId: optId(), method: optStr(30), ref: optStr(190), note: optStr(190),
});
/** Resolves who paid: the order's company, else the chosen company, else the typed payer name (one is required). */
async function payer(req: any, x: { clientId?: number | null; orderId?: number | null; party?: string }) {
  const o = await orderOf(req, x.orderId);
  let client = o?.client ?? null;
  if (!client && x.clientId) {
    client = await prisma.client.findFirst({ where: { id: x.clientId, workspace: req.ws } });
    if (!client) throw badRequest('Company not found', { clientId: 'Not found' });
  }
  if (o && x.clientId && o.clientId !== x.clientId) throw badRequest('The order belongs to a different company', { orderId: `Order ${o.code} is for ${o.client.name}` });
  const party = x.party || client?.name || '';
  if (!party) throw badRequest('Choose the company or type who paid', { party: 'Required' });
  return { order: o, client, party };
}
r.get('/receipts', async (req, res) => {
  const q = parse(z.object({ month: optStr(7) }), req.query);
  const { range } = monthRange(q.month);
  res.json(await prisma.financeEntry.findMany({ where: { workspace: req.ws, ...CLIENT_RECEIPTS, date: range }, orderBy: [{ date: 'desc' }, { id: 'desc' }] }));
});
r.post('/receipts', async (req, res) => {
  const x = parse(receiptBody, req.body);
  const { order, client, party } = await payer(req, x);
  const e = await prisma.financeEntry.create({ data: {
    workspace: req.ws, date: dateOnly(x.date)!, division: 'labour', direction: 'Incoming', account: x.account, party, client: client?.name ?? '', country: order?.country ?? '', orderRef: order?.code ?? '',
    category: x.category, amount: x.amount, method: x.method ?? '', ref: x.ref ?? '', note: x.note ?? '', orderId: order?.id ?? null, status: 'COMPLETED', createdById: req.user.id,
  } });
  await audit(req, 'RECEIPT_ADDED', 'finance', e.id, `Received ${x.amount.toFixed(2)} from ${party} (${x.category})${order ? ` for ${order.code}` : ''}`, { code: order?.code, client: client?.name });
  emitApp('ERP', 'finance:changed', {});
  res.status(201).json(e);
});
r.put('/receipts/:id', async (req, res) => {
  const e = await loadEntry(req, 'receipt');
  assertEditable(e);
  const x = parse(receiptBody.partial().extend({ orderId: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(1).nullable().optional()), clientId: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(1).nullable().optional()) }), req.body);
  const data: any = defined({ account: x.account, category: x.category, method: x.method, ref: x.ref, note: x.note, amount: x.amount });
  if (x.date) data.date = dateOnly(x.date);
  if (x.orderId !== undefined || x.clientId !== undefined || x.party !== undefined) {
    const { order, client, party } = await payer(req, { orderId: x.orderId === undefined ? e.orderId : x.orderId, clientId: x.clientId, party: x.party ?? (x.clientId || x.orderId ? undefined : e.party) });
    Object.assign(data, { party, client: client?.name ?? (x.clientId === null ? '' : e.client), orderId: order?.id ?? null, orderRef: order?.code ?? '', country: order?.country ?? '' });
  }
  Object.assign(data, { updatedAt: new Date(), updatedById: req.user.id });
  const u = await prisma.financeEntry.update({ where: { id: e.id }, data });
  const changes = diffText(e, u);
  await audit(req, 'RECEIPT_UPDATED', 'finance', e.id, `Receipt #${e.id} edited${changes ? ` – ${changes}` : ' (no changes)'}`, { client: u.client });
  emitApp('ERP', 'finance:changed', {});
  res.json(u);
});

/** Cancel with a reason (administrators only, like agency payments). The row stays for the audit trail and is excluded from totals. */
for (const kind of ['expense', 'receipt'] as const) {
  r.post(`/${kind}s/:id/cancel`, async (req, res) => {
    if (!isErpAdmin(req.user)) throw forbidden(`Only an administrator can cancel a ${kind}`);
    const e = await loadEntry(req, kind);
    assertEditable(e);
    const reason = parse(z.object({ reason: reqStr(150) }), req.body).reason;
    const u = await prisma.financeEntry.update({ where: { id: e.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: req.user.id, cancelReason: reason } });
    await audit(req, `${KIND[kind].act}_CANCELLED`, 'finance', e.id, `${KIND[kind].label} #${e.id} of ${n(e.amount).toFixed(2)} (${e.party}) cancelled: ${reason}`, { client: e.client });
    emitApp('ERP', 'finance:changed', {});
    res.json(u);
  });
}
/** Change history of one ledger row (created / edited / cancelled), newest first. */
r.get('/entries/:id/history', async (req, res) => {
  const id = intId(req.params.id);
  const e = await prisma.financeEntry.findFirst({ where: { id, workspace: req.ws }, select: { id: true } });
  if (!e) throw notFound('Entry not found');
  res.json(await prisma.activityLog.findMany({ where: { workspace: req.ws, entity: 'finance', entityId: String(id), action: { in: ['EXPENSE_ADDED', 'EXPENSE_UPDATED', 'EXPENSE_CANCELLED', 'RECEIPT_ADDED', 'RECEIPT_UPDATED', 'RECEIPT_CANCELLED', 'AGENCY_PAYMENT', 'AGENCY_PAYMENT_CANCELLED'] } },
    orderBy: { at: 'desc' }, take: 100, select: { id: true, at: true, action: true, text: true, user: { select: { name: true } } } }));
});

/** V4 12-month tracker: agency payments, other expenses, QVC/visa (ledger), revenue earned (by order trigger) and payroll estimate. */
/** The V4 12-month cost tracker figures (also used by the revenue-versus-cost report). */
export async function monthlyFigures(ws: string, year: number) {
  const from = new Date(Date.UTC(year, 0, 1)); const to = new Date(Date.UTC(year + 1, 0, 1));
  const [entries, cands] = await Promise.all([
    prisma.financeEntry.findMany({ where: { workspace: ws, division: 'labour', date: { gte: from, lt: to }, status: { not: 'CANCELLED' } }, select: { date: true, direction: true, division: true, category: true, amount: true, agencyOrderId: true } }),
    prisma.candidate.findMany({ where: { workspace: ws, status: { not: 'Rejected' }, orderId: { not: null } }, select: { status: true, process: { select: { interviewDate: true, arrivalDate: true, deployedDate: true } }, order: { select: { ratePerHead: true, revenueTrigger: true, salary: true, foodAllowance: true } } } }),
  ]);
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, agencyPayments: 0, qvcVisa: 0, otherExpenses: 0, totalCost: 0, received: 0, revenueEarned: 0, payrollEstimate: 0, deployed: 0 }));
  const QV = ['QVC charge', 'Visa investment'];
  for (const e of entries) {
    const m = months[e.date.getUTCMonth()]; const a = n(e.amount);
    // "Received" = payments received from clients only; agency deposits and other incoming money are not client receipts.
    if (e.direction === 'Incoming') { if (isClientReceipt(e)) m.received += a; continue; }
    if (e.agencyOrderId || e.category.startsWith('Agency')) m.agencyPayments += a; else if (QV.includes(e.category)) m.qvcVisa += a; else m.otherExpenses += a;
  }
  for (const c of cands) {
    const p = c.process; if (!c.order) continue;
    const when = c.order.revenueTrigger === 'SELECTED' ? p?.interviewDate : c.order.revenueTrigger === 'ARRIVED' ? p?.arrivalDate : p?.deployedDate ?? p?.arrivalDate;
    const e = earned(c, c.order as any);
    if (e && when && when >= from && when < to) months[when.getUTCMonth()].revenueEarned += e;
    const dep = p?.deployedDate ?? p?.arrivalDate;
    if (dep && ['Arrived', 'Joined', 'Warranty'].includes(c.status)) for (const m of months) {
      const end = new Date(Date.UTC(year, Number(m.month.slice(5)), 0));
      if (dep <= end) { m.deployed++; m.payrollEstimate += n(c.order.salary) + n(c.order.foodAllowance); }
    }
  }
  for (const m of months) { m.totalCost = m.agencyPayments + m.qvcVisa + m.otherExpenses; for (const k of Object.keys(m) as (keyof typeof m)[]) if (typeof m[k] === 'number') (m as any)[k] = Math.round((m[k] as number) * 100) / 100; }
  const totals = months.reduce((t, m) => { for (const k of Object.keys(m)) if (k !== 'month' && k !== 'deployed') (t as any)[k] = Math.round(((t as any)[k] + (m as any)[k]) * 100) / 100; return t; }, { agencyPayments: 0, qvcVisa: 0, otherExpenses: 0, totalCost: 0, received: 0, revenueEarned: 0, payrollEstimate: 0 });
  return { months, totals };
}
r.get('/monthly', async (req, res) => {
  const year = Number(req.query.year) || Number(localDate().slice(0, 4));
  if (year < 2000 || year > 2100) throw badRequest('Invalid year');
  const { months, totals } = await monthlyFigures(req.ws, year);
  if (req.query.format === 'csv') return sendCsv(res, `monthly-cost-${year}.csv`, [['Month', 'Agency payments', 'QVC / visa', 'Other expenses', 'Total cost', 'Received', 'Revenue earned', 'Deployed (end of month)', 'Payroll estimate'], ...months.map((m) => [m.month, m.agencyPayments, m.qvcVisa, m.otherExpenses, m.totalCost, m.received, m.revenueEarned, m.deployed, m.payrollEstimate]), ['TOTAL', totals.agencyPayments, totals.qvcVisa, totals.otherExpenses, totals.totalCost, totals.received, totals.revenueEarned, '', totals.payrollEstimate]]);
  res.json({ year, currency: C.app.currency, months, totals });
});
export default r;
