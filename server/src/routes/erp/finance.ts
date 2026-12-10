import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { requirePerm, isErpAdmin } from '../../lib/auth';
import { parse, reqStr, optStr, optNum, optDate, reqDate, optId, reqInt, defined } from '../../lib/validate';
import { intId, sendCsv } from '../../lib/http';
import { dateOnly, localDate, iso } from '../../lib/dates';
import { notFound, badRequest, conflict, forbidden } from '../../lib/errors';
import { C } from '../../../../src/lib/config';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { earned } from '../../services/process';

/** Step 6 — agency orders, payments and the monthly cost tracker. Money: md, nitija and recruitment admins only (erp.finance). */
const r = Router();
r.use(requirePerm('erp.finance'));
const n = (v: any) => Number(v ?? 0);
const agencyTotal = (a: { quantity: number; feePerHead: any; otherCharges: any }) => a.quantity * n(a.feePerHead) + n(a.otherCharges);
const paidOf = (pays: { amount: any; status: string }[]) => pays.filter((p) => p.status !== 'CANCELLED').reduce((s, p) => s + n(p.amount), 0);

r.get('/meta', (_req, res) => res.json({ accounts: C.financeAccounts, categories: C.financeCategories, currency: C.app.currency }));

// ── agency orders ──
const aoBody = z.object({ agencyId: reqInt(1), orderId: optId(), quantity: reqInt(1), feePerHead: z.coerce.number().min(0), otherCharges: optNum(0), currency: optStr(3), orderDate: optDate(), status: z.enum(['OPEN', 'PARTLY_PAID', 'PAID', 'CANCELLED']).optional(), notes: optStr(5000) });
r.get('/agency-orders', async (req, res) => {
  const q = parse(z.object({ agencyId: optId(), orderId: optId(), status: optStr(20) }), req.query);
  const items = await prisma.agencyOrder.findMany({ where: { workspace: req.ws, agencyId: q.agencyId ?? undefined, orderId: q.orderId ?? undefined, status: q.status ?? undefined }, orderBy: { createdAt: 'desc' }, take: 1000,
    include: { agency: { select: { id: true, name: true } }, order: { select: { id: true, code: true, trade: true } }, client: { select: { name: true } }, payments: { select: { amount: true, status: true } } } });
  const out = items.map(({ payments, ...a }) => { const total = agencyTotal(a); const paid = paidOf(payments); return { ...a, total, paid, balance: Math.round((total - paid) * 100) / 100 }; });
  if (req.query.format === 'csv') return sendCsv(res, `agency-orders-${localDate()}.csv`, [['Code', 'Date', 'Agency', 'Order', 'Company', 'Qty', 'Fee/head', 'Other charges', 'Total', 'Paid', 'Balance', 'Status'], ...out.map((a) => [a.code, iso(a.orderDate), a.agency.name, a.order?.code, a.client?.name, a.quantity, n(a.feePerHead), n(a.otherCharges), a.total, a.paid, a.balance, a.status])]);
  res.json(out);
});
r.post('/agency-orders', async (req, res) => {
  const x = parse(aoBody, req.body);
  const agency = await prisma.agency.findFirst({ where: { id: x.agencyId, workspace: req.ws } });
  if (!agency) throw notFound('Agency not found');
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
r.put('/agency-orders/:id', async (req, res) => {
  const a = await loadAO(req, intId(req.params.id));
  const x = parse(aoBody.partial(), req.body);
  if (x.agencyId && x.agencyId !== a.agencyId) throw conflict('The agency of an agency order cannot be changed');
  const u = await prisma.agencyOrder.update({ where: { id: a.id }, data: defined({ quantity: x.quantity, feePerHead: x.feePerHead, otherCharges: x.otherCharges, status: x.status, notes: x.notes, orderDate: x.orderDate === undefined ? undefined : dateOnly(x.orderDate) }) as any });
  await audit(req, 'AGENCY_ORDER_UPDATED', 'finance', a.id, `Agency order ${a.code} updated`, { code: a.code });
  emitApp('ERP', 'finance:changed', {});
  res.json(u);
});
/** Payment to an agency = an Outgoing "Agency payment" row in the existing finance ledger (visible in the Next.js finance screen). */
const payBody = z.object({ date: reqDate(), amount: z.coerce.number().positive('Amount must be more than 0'), account: z.enum(C.financeAccounts as [string, ...string[]]), method: optStr(30), ref: optStr(190), note: optStr(190), category: z.enum(['Agency payment', 'Agency advance']).optional() });
r.post('/agency-orders/:id/payments', async (req, res) => {
  const a = await loadAO(req, intId(req.params.id));
  if (a.status === 'CANCELLED') throw conflict('This agency order is cancelled');
  const x = parse(payBody, req.body);
  if (x.amount > a.balance + 0.005) throw badRequest(`Payment is more than the balance (${a.balance.toFixed(2)})`, { amount: 'More than balance' });
  const out = await prisma.$transaction(async (tx) => {
    const p = await tx.financeEntry.create({ data: { workspace: req.ws, date: dateOnly(x.date)!, division: 'labour', direction: 'Outgoing', account: x.account, party: a.agency.name, client: a.order?.client.name ?? '', country: a.agency.country, orderRef: a.order?.code ?? a.code,
      category: x.category ?? 'Agency payment', amount: x.amount, ref: x.ref ?? '', note: x.note ?? `Agency order ${a.code}`, agencyOrderId: a.id, orderId: a.orderId, method: x.method ?? '', status: 'COMPLETED', createdById: req.user.id } });
    const paid = a.paid + x.amount;
    await tx.agencyOrder.update({ where: { id: a.id }, data: { status: paid + 0.005 >= a.total ? 'PAID' : 'PARTLY_PAID' } });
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
  await prisma.financeEntry.update({ where: { id: p.id }, data: { status: 'CANCELLED', note: `${p.note} [CANCELLED: ${reason}]`.slice(0, 190) } });
  const a = await loadAO(req, p.agencyOrderId!);
  await prisma.agencyOrder.update({ where: { id: a.id }, data: { status: a.paid <= 0 ? 'OPEN' : a.paid + 0.005 >= a.total ? 'PAID' : 'PARTLY_PAID' } });
  await audit(req, 'AGENCY_PAYMENT_CANCELLED', 'finance', p.id, `Payment ${n(p.amount).toFixed(2)} cancelled: ${reason}`);
  emitApp('ERP', 'finance:changed', {});
  res.json(await loadAO(req, a.id));
});

// ── Leads Global expenses (outgoing ledger rows that are not agency payments) ──
const expBody = z.object({ date: reqDate(), amount: z.coerce.number().positive(), account: z.enum(C.financeAccounts as [string, ...string[]]), category: z.enum(C.financeCategories as [string, ...string[]]), party: reqStr(190), orderId: optId(), ref: optStr(190), note: optStr(190) });
r.get('/expenses', async (req, res) => {
  const q = parse(z.object({ month: optStr(7) }), req.query);
  const ym = q.month || localDate().slice(0, 7);
  const [y, m] = ym.split('-').map(Number);
  res.json(await prisma.financeEntry.findMany({ where: { workspace: req.ws, division: 'labour', direction: 'Outgoing', agencyOrderId: null, date: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } }, orderBy: { date: 'desc' } }));
});
r.post('/expenses', async (req, res) => {
  const x = parse(expBody, req.body);
  const order = x.orderId ? await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws }, include: { client: true } }) : null;
  const e = await prisma.financeEntry.create({ data: { workspace: req.ws, date: dateOnly(x.date)!, division: 'labour', direction: 'Outgoing', account: x.account, party: x.party, client: order?.client.name ?? '', country: order?.country ?? '', orderRef: order?.code ?? '', category: x.category, amount: x.amount, ref: x.ref ?? '', note: x.note ?? '', orderId: order?.id ?? null, status: 'COMPLETED', createdById: req.user.id } });
  await audit(req, 'EXPENSE_ADDED', 'finance', e.id, `${x.category} ${x.amount.toFixed(2)} – ${x.party}`);
  emitApp('ERP', 'finance:changed', {});
  res.status(201).json(e);
});

/** V4 12-month tracker: agency payments, other expenses, QVC/visa (ledger), revenue earned (by order trigger) and payroll estimate. */
r.get('/monthly', async (req, res) => {
  const year = Number(req.query.year) || Number(localDate().slice(0, 4));
  if (year < 2000 || year > 2100) throw badRequest('Invalid year');
  const from = new Date(Date.UTC(year, 0, 1)); const to = new Date(Date.UTC(year + 1, 0, 1));
  const [entries, cands] = await Promise.all([
    prisma.financeEntry.findMany({ where: { workspace: req.ws, division: 'labour', date: { gte: from, lt: to }, status: { not: 'CANCELLED' } }, select: { date: true, direction: true, category: true, amount: true, agencyOrderId: true } }),
    prisma.candidate.findMany({ where: { workspace: req.ws, status: { not: 'Rejected' }, orderId: { not: null } }, select: { status: true, process: { select: { interviewDate: true, arrivalDate: true, deployedDate: true } }, order: { select: { ratePerHead: true, revenueTrigger: true, salary: true, foodAllowance: true } } } }),
  ]);
  const months = Array.from({ length: 12 }, (_, i) => ({ month: `${year}-${String(i + 1).padStart(2, '0')}`, agencyPayments: 0, qvcVisa: 0, otherExpenses: 0, totalCost: 0, received: 0, revenueEarned: 0, payrollEstimate: 0, deployed: 0 }));
  const QV = ['QVC charge', 'Visa investment'];
  for (const e of entries) {
    const m = months[e.date.getUTCMonth()]; const a = n(e.amount);
    if (e.direction === 'Incoming') { m.received += a; continue; }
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
  if (req.query.format === 'csv') return sendCsv(res, `monthly-cost-${year}.csv`, [['Month', 'Agency payments', 'QVC / visa', 'Other expenses', 'Total cost', 'Received', 'Revenue earned', 'Deployed (end of month)', 'Payroll estimate'], ...months.map((m) => [m.month, m.agencyPayments, m.qvcVisa, m.otherExpenses, m.totalCost, m.received, m.revenueEarned, m.deployed, m.payrollEstimate]), ['TOTAL', totals.agencyPayments, totals.qvcVisa, totals.otherExpenses, totals.totalCost, totals.received, totals.revenueEarned, '', totals.payrollEstimate]]);
  res.json({ year, currency: C.app.currency, months, totals });
});
export default r;
