import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { requirePerm } from '../../lib/auth';
import { parse, optId, optStr } from '../../lib/validate';
import { sendCsv } from '../../lib/http';
import { badRequest } from '../../lib/errors';
import { iso, localDate } from '../../lib/dates';
import { PROCESS_STEPS } from '../../lib/constants';
import { earned } from '../../services/process';
import { agencyBalances } from '../../services/agencyBalances';
import { monthlyFigures, isClientReceipt } from './finance';
import { C } from '../../../../src/lib/config';
import { groupOf } from '../../../../src/lib/domain/lifecycle';

/**
 * Recruitment ERP reports (V4): candidate pipeline, agency balances and revenue versus cost.
 * Every report has a CSV export (?format=csv). Money reports need finance access.
 */
const r = Router();
r.use(requirePerm('erp.access'));

const n = (v: any) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

// ───────── candidate pipeline ─────────
r.get('/pipeline', async (req, res) => {
  const q = parse(z.object({ clientId: optId(), orderId: optId(), country: optStr(60) }), req.query);
  const where: any = { workspace: req.ws, clientId: q.clientId ?? undefined, orderId: q.orderId ?? undefined, country: q.country ?? undefined };
  const cands = await prisma.candidate.findMany({
    where, take: 50000,
    select: { status: true, country: true, process: { select: { currentStep: true } }, client: { select: { id: true, name: true } }, order: { select: { id: true, code: true, trade: true, qty: true } } },
  });
  const stages = [...C.stages, C.rejectedStage] as string[];
  const byStage = stages.map((s) => ({ stage: s, group: groupOf(s) ?? (s === C.rejectedStage ? 'Rejected' : ''), count: cands.filter((c) => c.status === s).length }));
  const byGroup = [...C.pipelineGroups.map((g) => ({ group: g.label, count: cands.filter((c) => g.stages.includes(c.status)).length })), { group: 'Rejected', count: cands.filter((c) => c.status === C.rejectedStage).length }];
  const steps = [...PROCESS_STEPS.map((s) => ({ key: s.key, label: s.label })), { key: 'COMPLETE', label: 'Complete' }];
  const byStep = steps.map((s) => ({ ...s, count: cands.filter((c) => (c.process?.currentStep ?? 'INTERVIEW') === s.key).length }));
  const countries = [...new Set(cands.map((c) => c.country || '—'))].sort();
  const byCountry = countries.map((country) => ({ country, total: cands.filter((c) => (c.country || '—') === country).length }));
  // per order: required quantity against candidates at each pipeline group
  const orders = new Map<number, any>();
  for (const c of cands) {
    if (!c.order) continue;
    const o = orders.get(c.order.id) ?? { orderId: c.order.id, code: c.order.code, trade: c.order.trade, qty: c.order.qty, company: c.client.name, total: 0, rejected: 0, groups: Object.fromEntries(C.pipelineGroups.map((g) => [g.label, 0])) };
    o.total += 1;
    if (c.status === C.rejectedStage) o.rejected += 1;
    else { const g = groupOf(c.status); if (g) o.groups[g] += 1; }
    orders.set(c.order.id, o);
  }
  const byOrder = [...orders.values()].sort((a, b) => b.orderId - a.orderId);
  if (req.query.format === 'csv') {
    const groups = C.pipelineGroups.map((g) => g.label);
    return sendCsv(res, `candidate-pipeline-${localDate()}.csv`, [
      ['Section', 'Name', 'Count'], ...byStage.map((s) => ['Stage', s.stage, s.count]), ...byStep.map((s) => ['Next process step', s.label, s.count]), ...byCountry.map((c) => ['Source country', c.country, c.total]),
      [], ['Order', 'Company', 'Trade', 'Required', 'Candidates', ...groups, 'Rejected'],
      ...byOrder.map((o) => [o.code, o.company, o.trade, o.qty, o.total, ...groups.map((g) => o.groups[g]), o.rejected]),
    ]);
  }
  res.json({ total: cands.length, active: cands.filter((c) => c.status !== C.rejectedStage).length, byStage, byGroup, byStep, byCountry, byOrder, groups: C.pipelineGroups.map((g) => g.label) });
});

// ───────── money reports ─────────
const money = Router();
money.use(requirePerm('erp.finance'));

/** What is owed to each overseas agency: agency orders minus payments, per currency (never added across currencies). */
money.get('/agency-balances', async (req, res) => {
  const q = parse(z.object({ archived: optStr(1), onlyDue: optStr(1) }), req.query);
  const agencies = await prisma.agency.findMany({ where: { workspace: req.ws, ...(q.archived === '1' ? {} : { archivedAt: null }) }, orderBy: { name: 'asc' }, select: { id: true, name: true, country: true, contact: true, phone: true, archivedAt: true } });
  const bal = await agencyBalances(req.ws, agencies.map((a) => a.id));
  let rows = agencies.map((a) => ({ ...a, ...(bal.get(a.id) ?? { orders: 0, openOrders: 0, byCurrency: [], lastPaymentDate: null }) }));
  if (q.onlyDue === '1') rows = rows.filter((a) => a.byCurrency.some((c) => c.balance > 0.005));
  const totals: Record<string, { currency: string; total: number; paid: number; balance: number }> = {};
  for (const a of rows) for (const c of a.byCurrency) {
    const t = (totals[c.currency] ??= { currency: c.currency, total: 0, paid: 0, balance: 0 });
    t.total = r2(t.total + c.total); t.paid = r2(t.paid + c.paid); t.balance = r2(t.balance + c.balance);
  }
  if (req.query.format === 'csv') {
    return sendCsv(res, `agency-balances-${localDate()}.csv`, [
      ['Agency', 'Country', 'Contact', 'Phone', 'Agency orders', 'Open orders', 'Currency', 'Billed', 'Paid', 'Balance due', 'Last payment', 'Archived'],
      ...rows.flatMap((a) => (a.byCurrency.length ? a.byCurrency : [{ currency: '', total: 0, paid: 0, balance: 0 }]).map((c) => [a.name, a.country, a.contact, a.phone, a.orders, a.openOrders, c.currency, c.total, c.paid, c.balance, iso(a.lastPaymentDate), a.archivedAt ? 'Yes' : ''])),
      ...Object.values(totals).map((t) => ['TOTAL', '', '', '', '', '', t.currency, t.total, t.paid, t.balance, '', '']),
    ]);
  }
  res.json({ items: rows, totals: Object.values(totals) });
});

/**
 * Revenue versus cost for a year: per month (from the monthly cost tracker), per order and per company.
 * Revenue = revenue earned by the order's trigger (Selected / Arrived / Deployed) in the year. Cost = outgoing ledger entries
 * (agency payments, QVC / visa, other expenses) dated in the year and linked to the order. Costs not linked to any order are shown
 * on their own line, so the per-order totals add up to the monthly totals.
 */
money.get('/revenue-cost', async (req, res) => {
  const year = Number(req.query.year) || Number(localDate().slice(0, 4));
  if (year < 2000 || year > 2100) throw badRequest('Invalid year');
  const from = new Date(Date.UTC(year, 0, 1)); const to = new Date(Date.UTC(year + 1, 0, 1));
  const [{ months, totals }, entries, cands] = await Promise.all([
    monthlyFigures(req.ws, year),
    prisma.financeEntry.findMany({ where: { workspace: req.ws, division: 'labour', date: { gte: from, lt: to }, status: { not: 'CANCELLED' } }, select: { direction: true, category: true, amount: true, orderId: true, agencyOrderId: true, division: true } }),
    prisma.candidate.findMany({ where: { workspace: req.ws, status: { not: 'Rejected' }, orderId: { not: null } }, select: { status: true, orderId: true, process: { select: { interviewDate: true, arrivalDate: true, deployedDate: true } }, order: { select: { ratePerHead: true, revenueTrigger: true } } } }),
  ]);
  type Row = { revenue: number; cost: number; received: number; earnedHeads: number };
  const per = new Map<number | null, Row>();
  const get = (id: number | null) => { let x = per.get(id); if (!x) { x = { revenue: 0, cost: 0, received: 0, earnedHeads: 0 }; per.set(id, x); } return x; };
  for (const e of entries) {
    const a = n(e.amount);
    if (e.direction === 'Incoming') { if (isClientReceipt(e)) get(e.orderId).received += a; continue; }
    get(e.orderId).cost += a;
  }
  for (const c of cands) {
    if (!c.order || !c.orderId) continue;
    const p = c.process;
    const when = c.order.revenueTrigger === 'SELECTED' ? p?.interviewDate : c.order.revenueTrigger === 'ARRIVED' ? p?.arrivalDate : p?.deployedDate ?? p?.arrivalDate;
    const e = earned(c, c.order as any);
    if (e && when && when >= from && when < to) { const x = get(c.orderId); x.revenue += e; x.earnedHeads += 1; }
  }
  const ids = [...per.keys()].filter((k): k is number => k !== null);
  const orders = await prisma.order.findMany({ where: { id: { in: ids }, workspace: req.ws }, select: { id: true, code: true, trade: true, qty: true, ratePerHead: true, revenueTrigger: true, client: { select: { id: true, name: true } } } });
  const byOrder = orders.map((o) => {
    const x = per.get(o.id)!; const margin = r2(x.revenue - x.cost);
    return { orderId: o.id, code: o.code, trade: o.trade, qty: o.qty, company: o.client.name, clientId: o.client.id, ratePerHead: o.ratePerHead === null ? null : n(o.ratePerHead), revenueTrigger: o.revenueTrigger,
      earnedHeads: x.earnedHeads, revenue: r2(x.revenue), cost: r2(x.cost), received: r2(x.received), margin, marginPct: pct(margin, x.revenue) };
  }).sort((a, b) => b.margin - a.margin || a.code.localeCompare(b.code));
  const companies = new Map<number, any>();
  for (const o of byOrder) {
    const c = companies.get(o.clientId) ?? { clientId: o.clientId, company: o.company, orders: 0, revenue: 0, cost: 0, received: 0 };
    c.orders += 1; c.revenue = r2(c.revenue + o.revenue); c.cost = r2(c.cost + o.cost); c.received = r2(c.received + o.received);
    companies.set(o.clientId, c);
  }
  const byCompany = [...companies.values()].map((c) => ({ ...c, margin: r2(c.revenue - c.cost), marginPct: pct(r2(c.revenue - c.cost), c.revenue) })).sort((a, b) => b.margin - a.margin);
  const u = per.get(null);
  const unlinked = { cost: r2(u?.cost ?? 0), received: r2(u?.received ?? 0) };
  const monthRows = months.map((m) => ({ month: m.month, revenue: m.revenueEarned, cost: m.totalCost, received: m.received, agencyPayments: m.agencyPayments, qvcVisa: m.qvcVisa, otherExpenses: m.otherExpenses,
    margin: r2(m.revenueEarned - m.totalCost), marginPct: pct(r2(m.revenueEarned - m.totalCost), m.revenueEarned) }));
  const total = { revenue: totals.revenueEarned, cost: totals.totalCost, received: totals.received, margin: r2(totals.revenueEarned - totals.totalCost), marginPct: pct(r2(totals.revenueEarned - totals.totalCost), totals.revenueEarned) };
  if (req.query.format === 'csv') {
    return sendCsv(res, `revenue-vs-cost-${year}.csv`, [
      ['Month', 'Revenue earned', 'Total cost', 'Margin', 'Margin %', 'Received from clients', 'Agency payments', 'QVC / visa', 'Other expenses'],
      ...monthRows.map((m) => [m.month, m.revenue, m.cost, m.margin, m.marginPct ?? '', m.received, m.agencyPayments, m.qvcVisa, m.otherExpenses]),
      ['TOTAL', total.revenue, total.cost, total.margin, total.marginPct ?? '', total.received, totals.agencyPayments, totals.qvcVisa, totals.otherExpenses],
      [], ['Order', 'Company', 'Trade', 'Qty', 'Heads earned', 'Revenue earned', 'Cost', 'Margin', 'Margin %', 'Received'],
      ...byOrder.map((o) => [o.code, o.company, o.trade, o.qty, o.earnedHeads, o.revenue, o.cost, o.margin, o.marginPct ?? '', o.received]),
      ['Not linked to an order', '', '', '', '', 0, unlinked.cost, r2(-unlinked.cost), '', unlinked.received],
      [], ['Company', 'Orders', 'Revenue earned', 'Cost', 'Margin', 'Margin %', 'Received'],
      ...byCompany.map((c) => [c.company, c.orders, c.revenue, c.cost, c.margin, c.marginPct ?? '', c.received]),
    ]);
  }
  res.json({ year, currency: C.app.currency, months: monthRows, total, byOrder, byCompany, unlinked });
});

r.use('/', money);
export default r;
