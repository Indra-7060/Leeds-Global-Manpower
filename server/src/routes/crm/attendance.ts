import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { isCrmAdmin } from '../../lib/auth';
import { parse, optCoord, optDate, optId, optStr, reqDate, time } from '../../lib/validate';
import { sendCsv, intId } from '../../lib/http';
import { today, localDate, dateOnly, localToUtc, iso } from '../../lib/dates';
import { conflict, forbidden, badRequest, notFound } from '../../lib/errors';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';

/** OFFICE attendance (start/end of the working day). Company-visit check-in/out is a separate feature (visits.ts). */
const r = Router();
const fmt = (d: Date | null) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) : '');

r.get('/today', async (req, res) => {
  res.json(await prisma.attendance.findUnique({ where: { userId_workDate: { userId: req.user.id, workDate: today() } } }));
});
r.post('/check-in', async (req, res) => {
  const x = parse(z.object({ lat: optCoord(), lng: optCoord(), notes: optStr(500) }), req.body);
  const existing = await prisma.attendance.findUnique({ where: { userId_workDate: { userId: req.user.id, workDate: today() } } });
  if (existing?.checkInAt) throw conflict('You have already checked in at the office today');
  const a = existing
    ? await prisma.attendance.update({ where: { id: existing.id }, data: { checkInAt: new Date(), checkInLat: x.lat, checkInLng: x.lng, status: 'PRESENT' } })
    : await prisma.attendance.create({ data: { workspace: req.ws, userId: req.user.id, workDate: today(), checkInAt: new Date(), checkInLat: x.lat, checkInLng: x.lng, notes: x.notes ?? '' } });
  await audit(req, 'ATTENDANCE_CHECK_IN', 'attendance', a.id, `${req.user.name} checked in at the office`);
  emitApp('CRM', 'attendance:changed', { userId: req.user.id });
  res.status(201).json(a);
});
r.post('/check-out', async (req, res) => {
  const x = parse(z.object({ lat: optCoord(), lng: optCoord(), notes: optStr(500) }), req.body);
  const a = await prisma.attendance.findUnique({ where: { userId_workDate: { userId: req.user.id, workDate: today() } } });
  if (!a?.checkInAt) throw conflict('Check in at the office first');
  if (a.checkOutAt) throw conflict('You have already checked out today');
  const open = await prisma.visit.findFirst({ where: { userId: req.user.id, status: 'IN_PROGRESS' }, include: { client: { select: { name: true } } } });
  const u = await prisma.attendance.update({ where: { id: a.id }, data: { checkOutAt: new Date(), checkOutLat: x.lat, checkOutLng: x.lng, notes: x.notes ?? a.notes } });
  await audit(req, 'ATTENDANCE_CHECK_OUT', 'attendance', a.id, `${req.user.name} checked out of the office`);
  emitApp('CRM', 'attendance:changed', { userId: req.user.id });
  res.json({ ...u, warning: open ? `You are still checked in at ${open.client.name}` : undefined });
});

/** List / report. Executives see their own rows; admins see everyone (optionally filtered). ?format=csv exports. */
r.get('/', async (req, res) => {
  const q = parse(z.object({ from: optDate(), to: optDate(), userId: optId() }), req.query);
  const from = q.from || localDate().slice(0, 8) + '01';
  const to = q.to || localDate();
  const where: any = { workspace: req.ws, workDate: { gte: dateOnly(from), lte: dateOnly(to) } };
  where.userId = isCrmAdmin(req.user) ? q.userId ?? undefined : req.user.id;
  const rows = await prisma.attendance.findMany({ where, orderBy: [{ workDate: 'desc' }, { userId: 'asc' }], include: { user: { select: { id: true, name: true, executiveNo: true } } }, take: 5000 });
  const out = rows.map((a) => ({ ...a, hours: a.checkInAt && a.checkOutAt ? Math.round(((+a.checkOutAt - +a.checkInAt) / 36e5) * 100) / 100 : null }));
  if (req.query.format === 'csv') return sendCsv(res, `attendance-${from}-to-${to}.csv`, [['Date', 'Executive', 'Check-in', 'Check-out', 'Hours', 'Status', 'Notes'], ...out.map((a) => [iso(a.workDate), a.user.name, fmt(a.checkInAt), fmt(a.checkOutAt), a.hours ?? '', a.status, a.notes])]);
  res.json(out);
});
/** Admin correction (forgotten check-out, leave, absence). */
r.put('/:id', async (req, res) => {
  if (!isCrmAdmin(req.user)) throw forbidden('Only an administrator can correct attendance');
  const a = await prisma.attendance.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!a) throw notFound('Attendance not found');
  const x = parse(z.object({ checkInTime: time().optional(), checkOutTime: time().optional(), status: z.enum(['PRESENT', 'LEAVE', 'ABSENT']).optional(), notes: optStr(500) }), req.body);
  const d = iso(a.workDate);
  const data: any = { status: x.status, notes: x.notes };
  if (x.checkInTime) data.checkInAt = localToUtc(d, x.checkInTime);
  if (x.checkOutTime) data.checkOutAt = localToUtc(d, x.checkOutTime);
  if (data.checkInAt && data.checkOutAt && data.checkOutAt <= data.checkInAt) throw badRequest('Check-out must be after check-in', { checkOutTime: 'Before check-in' });
  const u = await prisma.attendance.update({ where: { id: a.id }, data });
  await audit(req, 'ATTENDANCE_CORRECTED', 'attendance', a.id, `Attendance of ${d} corrected`);
  emitApp('CRM', 'attendance:changed', { userId: a.userId });
  res.json(u);
});
/** Admin: mark leave/absence for a day that has no row. */
r.post('/', async (req, res) => {
  if (!isCrmAdmin(req.user)) throw forbidden('Only an administrator can add attendance');
  const x = parse(z.object({ userId: z.coerce.number().int().min(1), workDate: reqDate(), status: z.enum(['PRESENT', 'LEAVE', 'ABSENT']), checkInTime: time().optional(), checkOutTime: time().optional(), notes: optStr(500) }), req.body);
  const a = await prisma.attendance.create({ data: { workspace: req.ws, userId: x.userId, workDate: dateOnly(x.workDate)!, status: x.status, notes: x.notes ?? '',
    checkInAt: x.checkInTime ? localToUtc(x.workDate, x.checkInTime) : null, checkOutAt: x.checkOutTime ? localToUtc(x.workDate, x.checkOutTime) : null } });
  emitApp('CRM', 'attendance:changed', { userId: x.userId });
  res.status(201).json(a);
});
export default r;
