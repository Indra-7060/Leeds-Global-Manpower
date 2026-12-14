import { Router } from 'express';
import { assertActiveCompany } from '../../services/archive';
import { z } from 'zod';
import { prisma } from '../../db';
import { isCrmAdmin, assertAppUser } from '../../lib/auth';
import { FOLLOW_KEYS, FOLLOW_TYPES } from '../../lib/constants';
import { parse, optStr, optId, reqStr } from '../../lib/validate';
import { intId, sendCsv } from '../../lib/http';
import { localDate, localToUtc, addDaysStr } from '../../lib/dates';
import { notFound, forbidden, conflict } from '../../lib/errors';
import { dueFor, followLabel } from '../../services/followups';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';

const r = Router();
const include = { client: { select: { id: true, name: true, city: true, phone: true } }, visit: { select: { id: true, date: true, outcome: true, personMet: true } }, assignedTo: { select: { id: true, name: true } } };

r.get('/types', (_req, res) => res.json(FOLLOW_TYPES));
/** ?bucket=overdue|today|upcoming|done|all  — executives see their own, admins everyone (or ?userId). */
r.get('/', async (req, res) => {
  const q = parse(z.object({ bucket: optStr(10), userId: optId(), clientId: optId(), mine: optStr(1) }), req.query);
  const startToday = localToUtc(localDate(), '00:00');
  const startTomorrow = localToUtc(addDaysStr(localDate(), 1), '00:00');
  const where: any = { workspace: req.ws, clientId: q.clientId ?? undefined };
  if (isCrmAdmin(req.user) && !q.mine) { if (q.userId) where.assignedToId = q.userId; } else where.assignedToId = req.user.id;
  const open = { in: ['PENDING', 'SNOOZED'] };
  switch (q.bucket) {
    case 'overdue': Object.assign(where, { status: open, dueAt: { lt: startToday } }); break;
    case 'today': Object.assign(where, { status: open, dueAt: { gte: startToday, lt: startTomorrow } }); break;
    case 'upcoming': Object.assign(where, { status: open, dueAt: { gte: startTomorrow } }); break;
    case 'done': Object.assign(where, { status: { in: ['COMPLETED', 'CANCELLED'] } }); break;
    case 'due': Object.assign(where, { status: open, dueAt: { lte: new Date() } }); break; // reminder pop-up: everything due by now
    case 'all': break;
    default: Object.assign(where, { status: open });
  }
  const items = await prisma.followUp.findMany({ where, include, orderBy: q.bucket === 'done' ? { completedAt: 'desc' } : { dueAt: 'asc' }, take: 1000 });
  if (req.query.format === 'csv') return sendCsv(res, `follow-ups-${localDate()}.csv`, [['ID', 'Company', 'Executive', 'Schedule', 'Due (Qatar)', 'Status', 'Note', 'Outcome'],
    ...items.map((f) => [f.id, f.client.name, f.assignedTo?.name, followLabel(f.scheduleType), f.dueAt ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', dateStyle: 'short', timeStyle: 'short' }).format(f.dueAt) : '', f.status, f.note, f.outcome])]);
  res.json(items);
});
r.get('/counts', async (req, res) => {
  const startToday = localToUtc(localDate(), '00:00');
  const startTomorrow = localToUtc(addDaysStr(localDate(), 1), '00:00');
  const base: any = { workspace: req.ws, status: { in: ['PENDING', 'SNOOZED'] }, ...(isCrmAdmin(req.user) ? {} : { assignedToId: req.user.id }) };
  const [overdue, today, upcoming] = await Promise.all([
    prisma.followUp.count({ where: { ...base, dueAt: { lt: startToday } } }),
    prisma.followUp.count({ where: { ...base, dueAt: { gte: startToday, lt: startTomorrow } } }),
    prisma.followUp.count({ where: { ...base, dueAt: { gte: startTomorrow } } }),
  ]);
  res.json({ overdue, today, upcoming });
});
async function load(req: any, id: number) {
  const f = await prisma.followUp.findFirst({ where: { id, workspace: req.ws }, include });
  if (!f) throw notFound('Follow-up not found');
  if (!isCrmAdmin(req.user) && f.assignedToId !== req.user.id) throw forbidden('This follow-up belongs to another executive');
  return f;
}
/** Standalone follow-up (e.g. after a phone call). */
r.post('/', async (req, res) => {
  const x = parse(z.object({ clientId: z.coerce.number().int().min(1), type: z.enum(FOLLOW_KEYS), dueAt: optStr(40), note: optStr(2000), assignedToId: optId() }), req.body);
  const fc = await prisma.client.findFirst({ where: { id: x.clientId, workspace: req.ws } });
  if (!fc) throw notFound('Company not found');
  assertActiveCompany(fc);
  const assignedToId = isCrmAdmin(req.user) && x.assignedToId ? (await assertAppUser(x.assignedToId, 'CRM')).id : req.user.id;
  const f = await prisma.followUp.create({ data: { workspace: req.ws, clientId: x.clientId, assignedToId, createdById: req.user.id, scheduleType: x.type, dueAt: dueFor(x.type, x.dueAt), note: x.note ?? '' }, include });
  await audit(req, 'FOLLOW_UP_CREATED', 'followups', f.id, `Follow-up for ${f.client.name}: ${followLabel(f.scheduleType)}`, { client: f.client.name });
  emitApp('CRM', 'followup:changed', {});
  res.status(201).json(f);
});
r.post('/:id/complete', async (req, res) => {
  const f = await load(req, intId(req.params.id));
  if (!['PENDING', 'SNOOZED'].includes(f.status)) throw conflict('This follow-up is already closed');
  const x = parse(z.object({ outcome: reqStr(2000), next: z.object({ type: z.enum(FOLLOW_KEYS), dueAt: optStr(40), note: optStr(2000) }).optional() }), req.body);
  const out = await prisma.$transaction(async (tx) => {
    const done = await tx.followUp.update({ where: { id: f.id }, data: { status: 'COMPLETED', completedAt: new Date(), outcome: x.outcome } });
    const next = x.next ? await tx.followUp.create({ data: { workspace: req.ws, clientId: f.clientId, visitId: f.visitId, assignedToId: f.assignedToId, createdById: req.user.id, scheduleType: x.next.type, dueAt: dueFor(x.next.type, x.next.dueAt), note: x.next.note ?? '' } }) : null;
    return { done, next };
  });
  await audit(req, 'FOLLOW_UP_COMPLETED', 'followups', f.id, `Follow-up for ${f.client.name} completed: ${x.outcome}`, { client: f.client.name });
  emitApp('CRM', 'followup:changed', {});
  res.json(out);
});
/** Reschedule (snooze) with one of the standard options or a custom date/time. */
r.post('/:id/reschedule', async (req, res) => {
  const f = await load(req, intId(req.params.id));
  if (!['PENDING', 'SNOOZED'].includes(f.status)) throw conflict('This follow-up is already closed');
  const x = parse(z.object({ type: z.enum(FOLLOW_KEYS), dueAt: optStr(40), note: optStr(2000) }), req.body);
  const u = await prisma.followUp.update({ where: { id: f.id }, data: { status: 'SNOOZED', scheduleType: x.type, dueAt: dueFor(x.type, x.dueAt), notifiedAt: null, note: x.note ?? f.note }, include });
  await audit(req, 'FOLLOW_UP_RESCHEDULED', 'followups', f.id, `Follow-up for ${f.client.name} moved: ${followLabel(x.type)}`, { client: f.client.name });
  emitApp('CRM', 'followup:changed', {});
  res.json(u);
});
r.post('/:id/cancel', async (req, res) => {
  const f = await load(req, intId(req.params.id));
  if (!['PENDING', 'SNOOZED'].includes(f.status)) throw conflict('This follow-up is already closed');
  const u = await prisma.followUp.update({ where: { id: f.id }, data: { status: 'CANCELLED', completedAt: new Date(), outcome: String(req.body?.reason || 'Cancelled').slice(0, 2000) } });
  await audit(req, 'FOLLOW_UP_CANCELLED', 'followups', f.id, `Follow-up for ${f.client.name} cancelled`, { client: f.client.name });
  emitApp('CRM', 'followup:changed', {});
  res.json(u);
});
export default r;
