import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { isCrmAdmin, requirePerm } from '../../lib/auth';
import { parse, optDate, optId } from '../../lib/validate';
import { sendCsv } from '../../lib/http';
import { today, localDate, localToUtc, dateOnly, addDaysStr } from '../../lib/dates';
import { moduleClosed } from '../../lib/moduleAccess';
import { activityVisible, type Role as LegacyRole } from '../../../../src/lib/access-config';
import { can } from '../../lib/roles';

/**
 * G8 of the 2026-12-11 review: visit and follow-up figures (counts, company names of visits, recent visit activity) belong to
 * "Visits & Follow-ups". When the Managing Director closes that module for the Admin Manager (md / nitija / staff only — the
 * marketing roles have no matrix), these figures are left out (null) instead of shown. Attendance and lead figures stay.
 */
const visitsClosed = (req: any) => moduleClosed(req, 'visits');

const r = Router();
/** Live dashboard numbers (the website re-reads this whenever a Socket.IO change event arrives). */
r.get('/dashboard', async (req, res) => {
  const admin = isCrmAdmin(req.user);
  const mine = admin ? {} : { userId: req.user.id };
  const t = today();
  const startToday = localToUtc(localDate(), '00:00');
  const startTomorrow = localToUtc(addDaysStr(localDate(), 1), '00:00');
  const fuBase: any = { workspace: req.ws, status: { in: ['PENDING', 'SNOOZED'] }, ...(admin ? {} : { assignedToId: req.user.id }) };
  const monthStart = dateOnly(localDate().slice(0, 8) + '01');
  const [execs, attendance, visitsToday, inProgress, overdue, dueToday, leadsByStatus, monthVisits, monthLeads, recent] = await Promise.all([
    admin ? prisma.user.findMany({ where: { role: 'mkt_exec', OR: [{ active: true }, { placeholder: true }] }, select: { id: true, name: true, executiveNo: true, active: true, placeholder: true }, orderBy: { executiveNo: 'asc' } }) : Promise.resolve([]),
    prisma.attendance.findMany({ where: { workspace: req.ws, workDate: t, ...mine } }),
    prisma.visit.findMany({ where: { workspace: req.ws, date: t, userId: admin ? { not: null } : req.user.id }, select: { id: true, userId: true, status: true, outcome: true, client: { select: { name: true } }, checkInAt: true } }),
    prisma.visit.findMany({ where: { workspace: req.ws, status: 'IN_PROGRESS', ...mine }, select: { id: true, userId: true, checkInAt: true, client: { select: { name: true } }, user: { select: { name: true } } } }),
    prisma.followUp.count({ where: { ...fuBase, dueAt: { lt: startToday } } }),
    prisma.followUp.count({ where: { ...fuBase, dueAt: { gte: startToday, lt: startTomorrow } } }),
    prisma.lead.groupBy({ by: ['transferStatus'], where: { workspace: req.ws, ...(admin ? {} : { executiveId: req.user.id }) }, _count: { _all: true } }),
    prisma.visit.count({ where: { workspace: req.ws, date: { gte: monthStart! }, status: 'COMPLETED', userId: admin ? { not: null } : req.user.id } }),
    prisma.lead.count({ where: { workspace: req.ws, createdAt: { gte: localToUtc(localDate().slice(0, 8) + '01', '00:00') }, ...(admin ? {} : { executiveId: req.user.id }) } }),
    prisma.activityLog.findMany({ where: { workspace: req.ws, app: 'CRM', ...(admin ? {} : { userId: req.user.id }) }, orderBy: { at: 'desc' }, take: 12, select: { id: true, at: true, text: true, action: true, entity: true, user: { select: { name: true } } } }),
  ]);
  // latest visit of every executive and the team's latest visits (where they went, whom they met, the result)
  const latestVisits = admin ? await prisma.visit.findMany({ where: { workspace: req.ws, userId: { not: null }, status: { in: ['COMPLETED', 'IN_PROGRESS'] } }, orderBy: [{ date: 'desc' }, { checkInAt: 'desc' }], take: 200,
    select: { id: true, userId: true, date: true, status: true, outcome: true, personMet: true, personMetDesignation: true, checkInAt: true, client: { select: { name: true } }, user: { select: { name: true } },
      followUps: { where: { status: { in: ['PENDING', 'SNOOZED'] } }, orderBy: { dueAt: 'asc' }, take: 1, select: { dueAt: true } } } }) : [];
  const team = execs.map((e) => {
    const a = attendance.find((x) => x.userId === e.id);
    const v = visitsToday.filter((x) => x.userId === e.id);
    const open = inProgress.find((x) => x.userId === e.id);
    return { ...e, office: a ? (a.checkOutAt ? 'Checked out' : a.checkInAt ? 'In office / field' : a.status) : e.placeholder ? 'Slot not assigned' : 'Not checked in', visitsToday: v.filter((x) => x.status === 'COMPLETED').length, atCompany: open?.client.name ?? null,
      lastVisit: latestVisits.find((x) => x.userId === e.id) ?? null };
  });
  const hide = visitsClosed(req), matrix = req.matrix;
  const recentRows = (matrix ? recent.filter((a) => activityVisible(req.user.role as LegacyRole, matrix, a, { seeAllTasks: true, seeMoney: can(req.user.role, 'erp.finance') && matrix.finance !== 'none' })) : recent)
    .map(({ entity: _e, ...a }) => a);
  if (hide) {
    return res.json({
      date: localDate(), presentToday: attendance.filter((a) => a.checkInAt).length, visitsHidden: true, visitsToday: null, inProgress: [], followUps: null,
      leads: Object.fromEntries(leadsByStatus.map((g) => [g.transferStatus, g._count._all])), month: { visits: null, leads: monthLeads },
      team: team.map(({ visitsToday: _v, atCompany: _c, lastVisit: _l, ...t }: any) => t), recent: recentRows,
    });
  }
  res.json({
    date: localDate(), presentToday: attendance.filter((a) => a.checkInAt).length, visitsToday: visitsToday.filter((v) => v.status === 'COMPLETED').length, inProgress,
    followUps: { overdue, today: dueToday }, leads: Object.fromEntries(leadsByStatus.map((g) => [g.transferStatus, g._count._all])), month: { visits: monthVisits, leads: monthLeads }, team, recent: recentRows, latestVisits: latestVisits.slice(0, 12),
  });
});

/** Executive performance report for a date range (admins: everyone; executives: themselves). ?format=csv */
r.get('/performance', requirePerm('crm.access'), async (req, res) => {
  const q = parse(z.object({ from: optDate(), to: optDate(), userId: optId() }), req.query);
  const from = q.from || localDate().slice(0, 8) + '01';
  const to = q.to || localDate();
  const users = await prisma.user.findMany({ where: { role: { in: ['mkt_exec', 'mkt_admin'] }, placeholder: false, ...(isCrmAdmin(req.user) ? (q.userId ? { id: q.userId } : {}) : { id: req.user.id }) }, select: { id: true, name: true, executiveNo: true }, orderBy: [{ executiveNo: 'asc' }, { name: 'asc' }] });
  const ids = users.map((u) => u.id);
  const dFrom = dateOnly(from)!; const dTo = dateOnly(to)!;
  const tFrom = localToUtc(from, '00:00'); const tTo = localToUtc(addDaysStr(to, 1), '00:00');
  const [att, visits, fuDone, fuOverdue, leads, converted] = await Promise.all([
    prisma.attendance.findMany({ where: { workspace: req.ws, userId: { in: ids }, workDate: { gte: dFrom, lte: dTo } } }),
    prisma.visit.findMany({ where: { workspace: req.ws, userId: { in: ids }, date: { gte: dFrom, lte: dTo }, status: 'COMPLETED' }, select: { userId: true, clientId: true, outcome: true, checkInAt: true, checkOutAt: true } }),
    prisma.followUp.groupBy({ by: ['assignedToId'], where: { workspace: req.ws, assignedToId: { in: ids }, status: 'COMPLETED', completedAt: { gte: tFrom, lt: tTo } }, _count: { _all: true } }),
    prisma.followUp.groupBy({ by: ['assignedToId'], where: { workspace: req.ws, assignedToId: { in: ids }, status: { in: ['PENDING', 'SNOOZED'] }, dueAt: { lt: localToUtc(localDate(), '00:00') } }, _count: { _all: true } }),
    prisma.lead.findMany({ where: { workspace: req.ws, executiveId: { in: ids }, createdAt: { gte: tFrom, lt: tTo } }, select: { executiveId: true, requirements: { select: { quantity: true } } } }),
    prisma.lead.groupBy({ by: ['executiveId'], where: { workspace: req.ws, executiveId: { in: ids }, transferredAt: { gte: tFrom, lt: tTo } }, _count: { _all: true } }),
  ]);
  const rows = users.map((u) => {
    const a = att.filter((x) => x.userId === u.id);
    const v = visits.filter((x) => x.userId === u.id);
    const l = leads.filter((x) => x.executiveId === u.id);
    const mins = v.reduce((s, x) => s + (x.checkInAt && x.checkOutAt ? (+x.checkOutAt - +x.checkInAt) / 60000 : 0), 0);
    return {
      userId: u.id, name: u.name, executiveNo: u.executiveNo, daysPresent: a.filter((x) => x.checkInAt).length,
      officeHours: Math.round(a.reduce((s, x) => s + (x.checkInAt && x.checkOutAt ? (+x.checkOutAt - +x.checkInAt) / 36e5 : 0), 0) * 10) / 10,
      visits: v.length, companies: new Set(v.map((x) => x.clientId)).size, avgVisitMinutes: v.length ? Math.round(mins / v.length) : 0,
      interested: v.filter((x) => ['Interested', 'Requirement Received', 'Quotation Requested', 'Quotation Sent', 'Negotiation', 'Order Confirmed'].includes(x.outcome)).length,
      ordersConfirmed: v.filter((x) => x.outcome === 'Order Confirmed').length,
      followUpsDone: fuDone.find((g) => g.assignedToId === u.id)?._count._all ?? 0, followUpsOverdue: fuOverdue.find((g) => g.assignedToId === u.id)?._count._all ?? 0,
      leads: l.length, manpower: l.reduce((s, x) => s + x.requirements.reduce((t, q) => t + q.quantity, 0), 0), leadsConverted: converted.find((g) => g.executiveId === u.id)?._count._all ?? 0,
    };
  });
  if (visitsClosed(req)) { // attendance and lead columns only
    const kept = rows.map((x) => ({ userId: x.userId, name: x.name, executiveNo: x.executiveNo, daysPresent: x.daysPresent, officeHours: x.officeHours, leads: x.leads, manpower: x.manpower, leadsConverted: x.leadsConverted }));
    if (req.query.format === 'csv') return sendCsv(res, `performance-${from}-to-${to}.csv`, [['Executive', 'Days present', 'Office hours', 'Leads', 'Manpower', 'Leads converted'], ...kept.map((x) => [x.name, x.daysPresent, x.officeHours, x.leads, x.manpower, x.leadsConverted])]);
    return res.json({ from, to, rows: kept, visitsHidden: true });
  }
  if (req.query.format === 'csv') return sendCsv(res, `performance-${from}-to-${to}.csv`, [['Executive', 'Days present', 'Office hours', 'Visits', 'Companies', 'Avg visit (min)', 'Positive outcomes', 'Orders confirmed', 'Follow-ups done', 'Follow-ups overdue', 'Leads', 'Manpower requested', 'Leads converted'],
    ...rows.map((x) => [x.name, x.daysPresent, x.officeHours, x.visits, x.companies, x.avgVisitMinutes, x.interested, x.ordersConfirmed, x.followUpsDone, x.followUpsOverdue, x.leads, x.manpower, x.leadsConverted])]);
  res.json({ from, to, rows });
});
export default r;
