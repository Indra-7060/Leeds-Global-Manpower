import { Router } from 'express';
import { prisma } from '../../db';
import { hasFinance } from '../../lib/auth';
import { can } from '../../lib/roles';
import { dateOnly, localDate, addDaysStr, today } from '../../lib/dates';
import { C } from '../../../../src/lib/config';
import { MONEY_ACTIONS } from '../../services/domestic';
import { moduleClosed } from '../../lib/moduleAccess';
import { activityVisible, type Role as LegacyRole } from '../../../../src/lib/access-config';

/** activity_log rows about money: whole money modules, plus the money actions of modules that are otherwise open to everyone. */
export const MONEY_ENTITIES = ['finance', 'servicefees', 'refunds'];
export const MONEY_LOG_ACTIONS = [...MONEY_ACTIONS, 'PLACEMENT_FEE_SET', 'PLACEMENT_FEE_DELETED', 'PLACEMENT_RECEIPT_ADDED'];

/**
 * The dashboard's "recent activity" feed shows only rows about modules the user may open: money rows need finance access,
 * contract rows need erp.contracts.view, and task rows (titles can be private) only appear for users who see all tasks.
 */
export function recentWhere(ws: string, u: { role: string }) {
  const hidden = [...(hasFinance(u as any) ? [] : MONEY_ENTITIES), ...(can(u.role as any, 'erp.contracts.view') ? [] : ['contracts']), ...(can(u.role as any, 'erp.tasks.assign') ? [] : ['tasks'])];
  return { workspace: ws, app: 'ERP' as const, ...(hidden.length ? { entity: { notIn: hidden } } : {}), ...(hasFinance(u as any) ? {} : { action: { notIn: MONEY_LOG_ACTIONS } }) };
}

const r = Router();
r.get('/', async (req, res) => {
  const ws = req.ws;
  const [waiting, failed, orders, byStatus, reviewCv, upcoming, expiring, recent, newLeads] = await Promise.all([
    prisma.lead.count({ where: { workspace: ws, transferStatus: 'PENDING' } }),
    prisma.lead.count({ where: { workspace: ws, transferStatus: 'FAILED' } }),
    prisma.order.findMany({ where: { workspace: ws, status: { not: 'Closed' } }, select: { id: true, code: true, qty: true, trade: true, status: true, client: { select: { name: true } }, _count: { select: { candidates: true } } }, orderBy: { createdAt: 'desc' } }),
    prisma.candidate.groupBy({ by: ['status'], where: { workspace: ws }, _count: { _all: true } }),
    prisma.cvIntakeItem.count({ where: { workspace: ws, status: 'Needs review' } }),
    prisma.interview.findMany({ where: { workspace: ws, date: { gte: today(), lte: dateOnly(addDaysStr(localDate(), 14))! }, status: { notIn: ['Cancelled', 'Completed'] } }, orderBy: { date: 'asc' }, take: 10, select: { id: true, date: true, type: true, method: true, city: true, platform: true, client: { select: { name: true } }, order: { select: { code: true } } } }),
    prisma.document.count({ where: { workspace: ws, isCurrent: true, candidateId: { not: null }, expiryDate: { not: null, lte: dateOnly(addDaysStr(localDate(), 30))! } } }),
    prisma.activityLog.findMany({ where: recentWhere(ws, req.user), orderBy: { at: 'desc' }, take: 60, select: { id: true, at: true, text: true, app: true, entity: true, user: { select: { name: true } } } }),
    // requirements from marketing waiting to become orders (the client's "lead on the dashboard means we got the order")
    prisma.lead.findMany({ where: { workspace: ws, transferStatus: { in: ['PENDING', 'FAILED'] } }, orderBy: { sentAt: 'desc' }, take: 8,
      select: { id: true, code: true, sentAt: true, transferStatus: true, client: { select: { id: true, name: true } }, executive: { select: { name: true } }, requirements: { select: { trade: true, quantity: true } } } }),
  ]);
  // md / nitija / staff: also drop rows about modules the Managing Director closed for this role (same rule as the Next.js feeds)
  const matrix = req.matrix ?? null;
  const recentRows = (matrix ? recent.filter((a) => activityVisible(req.user.role as LegacyRole, matrix, a, { seeAllTasks: can(req.user.role, 'erp.tasks.assign'), seeMoney: hasFinance(req.user) && matrix.finance !== 'none' })) : recent)
    .slice(0, 12).map(({ entity: _e, ...a }) => a);
  const stage = Object.fromEntries(byStatus.map((g) => [g.status, g._count._all]));
  const groups = C.pipelineGroups.map((g) => ({ label: g.label, count: g.stages.reduce((s, k) => s + (stage[k] ?? 0), 0) }));
  groups.push({ label: 'Deployed', count: ['Arrived', 'Joined', 'Warranty'].reduce((s, k) => s + (stage[k] ?? 0), 0) });
  let finance: any;
  if (hasFinance(req.user) && !moduleClosed(req, 'finance')) { // G5: the month's totals belong to "Private Finance"
    const ym = localDate().slice(0, 7); const [y, m] = ym.split('-').map(Number);
    const rows = await prisma.financeEntry.groupBy({ by: ['direction'], where: { workspace: ws, division: 'labour', status: { not: 'CANCELLED' }, date: { gte: new Date(Date.UTC(y, m - 1, 1)), lt: new Date(Date.UTC(y, m, 1)) } }, _sum: { amount: true } });
    finance = { month: ym, outgoing: Number(rows.find((x) => x.direction === 'Outgoing')?._sum.amount ?? 0), incoming: Number(rows.find((x) => x.direction === 'Incoming')?._sum.amount ?? 0) };
  }
  res.json({
    leads: { waiting, failed, items: newLeads }, openOrders: orders.length, required: orders.reduce((s, o) => s + o.qty, 0), withCandidates: orders.reduce((s, o) => s + o._count.candidates, 0),
    orders: orders.slice(0, 8), stages: stage, groups, cvToReview: reviewCv, upcomingInterviews: upcoming, expiringDocuments: expiring, finance, recent: recentRows,
  });
});
export default r;
