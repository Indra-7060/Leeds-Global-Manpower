import { agencyBalances, balanceKey } from '../../services/agencyBalances';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { isErpAdmin, hasFinance } from '../../lib/auth';
import { parse, reqStr, optStr, optNum, optDate, optId, reqInt, defined } from '../../lib/validate';
import { intId, paging, paged, sendCsv, norm, sortOrder, wantsPage } from '../../lib/http';
import { dateOnly, localDate, iso } from '../../lib/dates';
import { conflict, notFound, forbidden, badRequest } from '../../lib/errors';
import { C } from '../../../../src/lib/config';
import { canonicalCountry } from '../../../../src/lib/domain/rules';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { earned } from '../../services/process';
import { agencyBlockers, archiveFilter, archivedByName, assertActiveAgency, assertActiveCompany } from '../../services/archive';
import { strip as stripInterviewMoney } from './interviews';

const r = Router();
const body = z.object({
  clientId: reqInt(1), trade: reqStr(190), qty: reqInt(1), country: reqStr(60), status: z.enum(C.orderStatuses as [string, ...string[]]).optional(), agencyId: optId(),
  workCountry: optStr(80), jobLocation: optStr(120), gender: optStr(10), ageRange: optStr(20), experience: optStr(160), salary: optNum(0), foodAllowance: optNum(0), accommodation: optStr(120), transport: optStr(120),
  otherAllowances: optStr(190), contractYears: optNum(0), workingHours: optStr(60), interviewMode: z.enum(['ONLINE', 'DIRECT', 'CV_ONLY', '']).optional(), interviewRequirements: optStr(5000),
  ratePerHead: optNum(0), revenueTrigger: z.enum(['SELECTED', 'ARRIVED', 'DEPLOYED']).optional(), qvcFee: optNum(0), visaFee: optNum(0), qvcPayer: z.enum(['', 'CLIENT', 'LEADS_GLOBAL', 'CANDIDATE']).optional(), visaPayer: z.enum(['', 'CLIENT', 'LEADS_GLOBAL', 'CANDIDATE']).optional(),
  orderDate: optDate(), notes: optStr(10000),
});
/** Commercial terms of an order: only users with finance permission (erp.finance) may set or see them.
 *  Salary / food allowance are job-offer details for recruiters and stay visible. */
export const FINANCE_FIELDS = ['ratePerHead', 'revenueTrigger', 'qvcFee', 'visaFee', 'qvcPayer', 'visaPayer'] as const;
export const hideMoney = (o: any, fin: boolean) => { if (!fin) for (const k of FINANCE_FIELDS) delete o[k]; return o; };
/** Silently drops finance fields sent by a user without finance permission (same as the edit form always did). */
export const stripMoney = (x: any, fin: boolean) => { if (!fin) for (const k of FINANCE_FIELDS) delete x[k]; return x; };

r.get('/', async (req, res) => {
  const q = parse(z.object({ clientId: optId(), status: optStr(40), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, clientId: q.clientId ?? undefined, status: q.status ?? undefined };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { trade: { contains: q.q } }, { client: { name: { contains: q.q } } }];
  const include = { client: { select: { id: true, name: true } }, agencyRef: { select: { id: true, name: true } }, lead: { select: { id: true, code: true } }, _count: { select: { candidates: true } } };
  if (req.query.format === 'csv') {
    const all = await prisma.order.findMany({ where, include, orderBy: { createdAt: 'desc' }, take: 20000 });
    return sendCsv(res, `orders-${localDate()}.csv`, [['Order', 'Date', 'Company', 'Trade', 'Qty', 'Source country', 'Work country', 'Status', 'Agency', 'Interview mode', 'Candidates', 'Marketing lead'],
      ...all.map((o) => [o.code, iso(o.orderDate || o.createdAt), o.client.name, o.trade, o.qty, o.country, o.workCountry, o.status, o.agencyRef?.name || o.agency, o.interviewMode, o._count.candidates, o.lead?.code])]);
  }
  const orderBy = sortOrder(req.query, { code: (d) => ({ id: d }), date: (d) => ({ orderDate: d }), company: (d) => ({ client: { name: d } }), trade: (d) => ({ trade: d }), qty: (d) => ({ qty: d }), status: (d) => ({ status: d }), candidates: (d) => ({ candidates: { _count: d } }) }, [{ createdAt: 'desc' }, { id: 'desc' }]);
  const [items, total] = await Promise.all([prisma.order.findMany({ where, include, orderBy, skip: p.skip, take: p.take }), prisma.order.count({ where })]);
  res.json(paged(items.map((o) => hideMoney(o, hasFinance(req.user))), total, p));
});
r.get('/meta', (_req, res) => res.json({ statuses: C.orderStatuses, countries: C.countries }));
r.post('/', async (req, res) => {
  // Several trades in one go (e.g. 25 Mason + 25 Steel Fixer + 100 Labour): one order per trade, same company and terms, one transaction.
  const lines = req.body?.lines === undefined ? null : parse(z.array(z.object({ trade: reqStr(190), qty: reqInt(1) })).min(1, 'Add at least one trade').max(30), req.body.lines);
  const x = parse(body, lines ? { ...req.body, trade: lines[0].trade, qty: lines[0].qty } : req.body);
  const client = await prisma.client.findFirst({ where: { id: x.clientId, workspace: req.ws } });
  if (!client) throw badRequest('Choose the company first', { clientId: 'Company is required' });
  assertActiveCompany(client);
  // Same rule and wording as Next.js saveOrder (src/lib/repo/mutations.ts): orders belong to the Blue-Collar division.
  if (client.segment === 'Corporate') throw badRequest('This company is a Corporate-division client. Orders are for Blue-Collar clients — set its division to “Both” if it also hires blue-collar workers.', { clientId: 'Corporate-division client' });
  stripMoney(x, hasFinance(req.user));
  const agency = x.agencyId ? await prisma.agency.findFirst({ where: { id: x.agencyId, workspace: req.ws } }) : null;
  if (x.agencyId && !agency) throw notFound('Agency not found');
  assertActiveAgency(agency);
  const created = await prisma.$transaction(async (tx) => {
    if (!client.isRecruitmentClient) await tx.client.update({ where: { id: client.id }, data: { isRecruitmentClient: true, stage: 'Active' } });
    const out: Awaited<ReturnType<typeof tx.order.create>>[] = [];
    for (const line of lines ?? [{ trade: x.trade, qty: x.qty }]) {
    const code = await nextCode(tx, req.ws, 'order', 'ORD', (c) => tx.order.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    const { clientId: _c, orderDate, ...base } = x; const rest = { ...base, trade: line.trade, qty: line.qty };
    out.push(await tx.order.create({ data: { ...(defined(rest) as any), workspace: req.ws, code, clientId: client.id, country: canonicalCountry(x.country), status: x.status ?? 'New Order', agency: agency?.name ?? '', title: `${line.qty} × ${line.trade}`.slice(0, 190), orderDate: dateOnly(orderDate || localDate()) } }));
    }
    return out;
  });
  for (const o of created) await audit(req, 'ORDER_CREATED', 'orders', o.id, `Order ${o.code} created: ${o.qty} × ${o.trade} for ${client.name}`, { code: o.code, client: client.name });
  emitApp('ERP', 'order:changed', { id: created[0].id });
  const fin = hasFinance(req.user);
  // single-trade requests keep the old response (one order); several trades return the first order plus the full list
  res.status(201).json(lines ? { ...hideMoney(created[0], fin), orders: created.map((o) => hideMoney(o, fin)) } : hideMoney(created[0], fin));
});
r.get('/:id', async (req, res) => {
  const o = await prisma.order.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: {
    client: { select: { id: true, name: true, archivedAt: true } }, agencyRef: true, lead: { select: { id: true, code: true, executive: { select: { name: true } } } }, requirement: true,
    candidates: { orderBy: { createdAt: 'desc' }, select: { id: true, code: true, name: true, status: true, passport: true, country: true, process: { select: { currentStep: true } } } },
    visaQuotas: true, submissions: { orderBy: { submittedAt: 'desc' }, include: { _count: { select: { items: true } } } }, interviewsV2: { orderBy: { date: 'desc' } },
    documents: { where: { isCurrent: true }, include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } },
    ...(hasFinance(req.user) ? { agencyOrders: { include: { agency: { select: { name: true } }, payments: { select: { amount: true, status: true } } } } } : {}),
  } });
  if (!o) throw notFound('Order not found');
  const fin = hasFinance(req.user);
  const summary = {
    total: o.qty, candidates: o.candidates.length,
    selected: o.candidates.filter((c) => !['CV Submitted', 'Client Review', 'Interview', 'Rejected'].includes(c.status)).length,
    deployed: o.candidates.filter((c) => ['Arrived', 'Joined', 'Warranty'].includes(c.status)).length,
    revenueEarned: fin ? o.candidates.reduce((s, c) => s + earned(c, o as any), 0) : undefined,
  };
  if (!fin) o.interviewsV2.forEach((i) => stripInterviewMoney(i, fin));
  // agency orders: billed, paid (cancelled payments excluded) and balance, without the payment rows
  const ao = (o as any).agencyOrders?.map(({ payments, ...a }: any) => { const total = a.quantity * Number(a.feePerHead ?? 0) + Number(a.otherCharges ?? 0); const paid = payments.filter((p: any) => p.status !== 'CANCELLED').reduce((t: number, p: any) => t + Number(p.amount), 0); return { ...a, total, paid, balance: Math.round((total - paid) * 100) / 100 }; });
  res.json({ ...hideMoney(o, fin), ...(ao ? { agencyOrders: ao } : {}), summary });
});
r.put('/:id', async (req, res) => {
  const o = await prisma.order.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!o) throw notFound('Order not found');
  const x = parse(body.partial(), req.body);
  stripMoney(x, hasFinance(req.user));
  if (x.clientId && x.clientId !== o.clientId) throw conflict('The company of an order cannot be changed – create a new order instead');
  const { clientId: _c, orderDate, agencyId, ...rest } = x;
  const data: any = defined({ ...rest, country: x.country ? canonicalCountry(x.country) : undefined, orderDate: orderDate === undefined ? undefined : dateOnly(orderDate) });
  if (agencyId !== undefined) { const a = agencyId ? await prisma.agency.findFirst({ where: { id: agencyId, workspace: req.ws } }) : null; if (agencyId && !a) throw notFound('Agency not found'); if (a && a.id !== o.agencyId) assertActiveAgency(a); data.agencyId = a?.id ?? null; data.agency = a?.name ?? ''; }
  const u = await prisma.order.update({ where: { id: o.id }, data });
  await audit(req, 'ORDER_UPDATED', 'orders', o.id, `Order ${o.code} updated${x.status && x.status !== o.status ? ` (status ${o.status} → ${x.status})` : ''}`, { code: o.code });
  emitApp('ERP', 'order:changed', { id: o.id });
  res.json(hideMoney(u, hasFinance(req.user)));
});
r.delete('/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete orders');
  const o = await prisma.order.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: { _count: { select: {
    candidates: true, agencyOrders: true, submissions: true, financeLinks: true, allocationsV8: true, allocations: true, interviewsV2: true, documents: true, visaQuotas: true,
    demands: true, contracts: true, warrantyCases: true, serviceTerms: true,
  } } } });
  if (!o) throw notFound('Order not found');
  if (o._count.candidates || o._count.agencyOrders || o._count.submissions) throw conflict('This order has candidates, CV submissions or agency orders – set its status to Closed instead');
  // Deleting would silently unlink (or, for documents, remove) these records: refuse and say what is linked.
  const linked = ([
    ['financeLinks', 'finance entries'], ['allocationsV8', 'finance allocations'], ['allocations', 'agency allocations'], ['interviewsV2', 'interviews'], ['documents', 'documents'],
    ['visaQuotas', 'visa quotas'], ['demands', 'demand letters'], ['contracts', 'contracts'], ['warrantyCases', 'warranty cases'], ['serviceTerms', 'service-fee terms'],
  ] as const).filter(([k]) => (o._count as any)[k] > 0).map(([k, label]) => `${(o._count as any)[k]} ${label}`);
  if (linked.length) throw conflict(`Order ${o.code} cannot be deleted because it is linked to ${linked.join(', ')} – set its status to Closed instead`, { linked });
  if (o.leadId) throw conflict('This order came from a marketing lead and is kept for the transfer history – set its status to Closed instead');
  await prisma.order.delete({ where: { id: o.id } });
  await audit(req, 'ORDER_DELETED', 'orders', o.id, `Order ${o.code} deleted`, { code: o.code });
  emitApp('ERP', 'order:changed', { id: o.id });
  res.json({ ok: true });
});

/** Overseas agencies register (existing agencies table). */
export const agencies = Router();
const agencyBody = z.object({ name: reqStr(190), country: optStr(60), contact: optStr(190), phone: optStr(40), email: optStr(190), notes: optStr(2000) });
/**
 * Agency register. ?q= searches name, country, contact, phone and e-mail. With finance access each agency carries its balance
 * (agency orders minus payments, per currency). ?sort= name | country | orders | balance; ?page= returns a page (plain array otherwise,
 * as the order and agency-order dropdowns expect).
 */
agencies.get('/', async (req, res) => {
  const q = parse(z.object({ q: optStr(100) }), req.query);
  const where: any = { workspace: req.ws, ...archiveFilter(req.query.archived) };
  if (q.q) where.OR = [{ name: { contains: q.q } }, { country: { contains: q.q } }, { contact: { contains: q.q } }, { phone: { contains: q.q } }, { email: { contains: q.q } }];
  const list = await prisma.agency.findMany({ where, orderBy: { name: 'asc' }, include: { _count: { select: { orders: true, agencyOrders: true } } } });
  const money = hasFinance(req.user);
  const bal = money ? await agencyBalances(req.ws, list.map((a) => a.id)) : new Map();
  let items: any[] = list.map((a) => (money ? { ...a, balance: bal.get(a.id) ?? { agencyId: a.id, orders: 0, openOrders: 0, byCurrency: [], lastPaymentDate: null } } : a));
  const raw = typeof req.query.sort === 'string' ? req.query.sort : '';
  const desc = raw.startsWith('-'), key = desc ? raw.slice(1) : raw;
  const val: Record<string, (a: any) => any> = { name: (a) => a.name.toLowerCase(), country: (a) => (a.country || '').toLowerCase(), orders: (a) => a._count.agencyOrders, ...(money ? { balance: (a: any) => balanceKey(a.balance) } : {}) };
  if (val[key]) items = [...items].sort((a, b) => { const x = val[key](a), y = val[key](b); return (x < y ? -1 : x > y ? 1 : 0) * (desc ? -1 : 1) || a.name.localeCompare(b.name); });
  if (!wantsPage(req.query)) return res.json(items);
  const p = paging(req.query);
  res.json(paged(items.slice(p.skip, p.skip + p.take), items.length, p));
});
agencies.post('/', async (req, res) => {
  const x = parse(agencyBody, req.body);
  const nameKey = norm(x.name);
  const dup = await prisma.agency.findUnique({ where: { workspace_nameKey: { workspace: req.ws, nameKey } } });
  if (dup) throw conflict(`An agency with this name already exists${dup.archivedAt ? ' (archived – an administrator can restore it)' : ''}`);
  const a = await prisma.agency.create({ data: { workspace: req.ws, name: x.name, nameKey, country: x.country ?? '', contact: x.contact ?? '', phone: x.phone ?? '', email: x.email ?? '', notes: x.notes ?? '' } });
  await audit(req, 'AGENCY_CREATED', 'agencyRecords', a.id, `Agency ${a.name} added`);
  res.status(201).json(a);
});
agencies.put('/:id', async (req, res) => {
  const a = await prisma.agency.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!a) throw notFound('Agency not found');
  const x = parse(agencyBody.partial(), req.body);
  const data: any = defined({ country: x.country, contact: x.contact, phone: x.phone, email: x.email, notes: x.notes });
  if (x.name && x.name !== a.name) { data.name = x.name; data.nameKey = norm(x.name); }
  if (data.name) { const dup = await prisma.agency.findUnique({ where: { workspace_nameKey: { workspace: req.ws, nameKey: data.nameKey } } }); if (dup && dup.id !== a.id) throw conflict('An agency with this name already exists'); }
  const u = await prisma.agency.update({ where: { id: a.id }, data });
  await audit(req, 'AGENCY_UPDATED', 'agencyRecords', a.id, `Agency ${u.name} updated`);
  res.json(u);
});
agencies.get('/:id', async (req, res) => {
  const a = await prisma.agency.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: { _count: { select: { orders: true, agencyOrders: true } } } });
  if (!a) throw notFound('Agency not found');
  res.json({ ...a, archivedBy: await archivedByName(a) });
});
/** Archive / restore (administrators only, with a reason). Agencies used by open orders or unpaid agency orders cannot be archived. */
agencies.post('/:id/archive', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can archive an agency');
  const a = await prisma.agency.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!a) throw notFound('Agency not found');
  if (a.archivedAt) throw conflict('This agency is already archived');
  const { reason } = parse(z.object({ reason: reqStr(190) }), req.body);
  const blockers = await agencyBlockers(req.ws, a.id);
  if (blockers.length) throw conflict(`${a.name} cannot be archived yet: ${blockers.join('; ')}.`, { blockers });
  const u = await prisma.agency.update({ where: { id: a.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason } });
  await audit(req, 'AGENCY_ARCHIVED', 'agencyRecords', a.id, `Agency ${a.name} archived: ${reason}`);
  res.json(u);
});
agencies.post('/:id/restore', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can restore an agency');
  const a = await prisma.agency.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!a) throw notFound('Agency not found');
  if (!a.archivedAt) throw conflict('This agency is not archived');
  const u = await prisma.agency.update({ where: { id: a.id }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
  await audit(req, 'AGENCY_RESTORED', 'agencyRecords', a.id, `Agency ${a.name} restored from the archive`);
  res.json(u);
});
export default r;
