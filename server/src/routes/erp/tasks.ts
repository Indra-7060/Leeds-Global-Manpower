import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { prisma, type Tx } from '../../db';
import { parse, reqStr, optStr, optId, reqInt, nullDate } from '../../lib/validate';
import { intId, paging, paged, sendCsv } from '../../lib/http';
import { dateOnly, iso } from '../../lib/dates';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { C } from '../../../../src/lib/config';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { notifyUser } from '../../services/notify';
import { nextCode } from '../../services/numbering';
import { LINKS, STATES, assignableWhere, canAssign, computeReminders, linkMeta, resolveLink, stateWhere, taskCounts, taskStateOf, today, visibleWhere } from '../../services/tasks';

/**
 * /api/erp/tasks — staff tasks with owners and due dates (Next.js "Tasks & Alerts", src/app/(app)/tasks/page.tsx).
 * Rules from src/lib/repo/mutations-v8.ts: only `erp.tasks.assign` (Next.js tasks.assign) may assign to others, see all tasks
 * and delete; everyone else sees/edits tasks assigned to or created by them; done/reopen by assignee, creator or an assigner.
 * Notifications are in-app only (e-mail / WhatsApp not connected — client question T3).
 */
const r = Router();
const body = z.object({
  title: reqStr(200), detail: optStr(2000),
  kind: z.enum(C.v8.taskKinds as [string, ...string[]], { message: 'Choose a task type' }).optional(),
  priority: z.enum(C.v8.taskPriorities as [string, ...string[]], { message: 'Choose a priority' }).optional(),
  assigneeId: reqInt(1), dueDate: nullDate(),
  linkedEntity: z.preprocess((v) => (v === null ? '' : v), z.string().max(30).optional()), linkedCode: optStr(40), linkedId: optId(),
});
const include = { assignee: { select: { id: true, name: true, role: true } } } as const;
type Row = NonNullable<Awaited<ReturnType<typeof prisma.task.findFirst<{ include: typeof include }>>>>;
type Who = { id: number; role: string; name?: string };

/** Adds computed state, creator name, link route and what the current user may do with the task. */
async function present(rows: Row[], u: Who) {
  const ids = [...new Set(rows.map((t) => t.createdById).filter((x): x is number => !!x))];
  const creators = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((x) => [x.id, x]));
  const day = today(), assign = canAssign(u), links = new Set(linkMeta(u).map((l) => l.key));
  return rows.map((t) => {
    const state = taskStateOf(t, day), due = iso(t.dueDate);
    const daysLate = t.status === 'Open' && due && due < day ? Math.round((Date.parse(day) - Date.parse(due)) / 86400000) : 0;
    const mine = t.assigneeId === u.id || t.createdById === u.id;
    const def = LINKS[t.linkedEntity];
    return {
      ...t, dueDate: due || null, state, daysLate, createdBy: t.createdById ? creators.get(t.createdById) ?? null : null,
      linkRoute: def && t.linkedId && links.has(t.linkedEntity) ? `${def.route}/${t.linkedId}` : '', linkLabel: def?.label ?? '',
      can: { edit: mine || assign, toggle: mine || assign, delete: assign },
    };
  });
}
async function loadVisible(req: Request, id: number) {
  const t = await prisma.task.findFirst({ where: { id, ...visibleWhere(req.ws, req.user) }, include });
  if (!t) throw notFound('Task not found');
  return t;
}
/** Active ERP user; a user without erp.tasks.assign may only assign to themselves (Next.js saveTask). */
async function checkAssignee(req: Request, assigneeId: number) {
  const msg = 'Only the Managing Director or Admin Manager can assign tasks to other people.';
  if (assigneeId !== req.user.id && !canAssign(req.user)) throw badRequest(msg, { assigneeId: msg });
  const u = await prisma.user.findFirst({ where: { id: assigneeId, ...assignableWhere }, select: { id: true, name: true } });
  if (!u) throw badRequest('Choose an active user.', { assigneeId: 'Choose an active user.' });
  return u;
}
/** In-app notification (+ socket via notifyUser) to the new assignee; notifiedAt records when they were told. */
async function notifyAssignee(req: Request, t: { id: number; code: string; title: string; dueDate: Date | null; assigneeId: number | null }, reassigned: boolean) {
  if (!t.assigneeId || t.assigneeId === req.user.id) return; // nobody to tell when you assign yourself
  await notifyUser(t.assigneeId, 'ERP', { type: reassigned ? 'TASK_REASSIGNED' : 'TASK_ASSIGNED', title: `Task ${t.code}: ${t.title}`, body: `Assigned to you by ${req.user.name}${t.dueDate ? ` · due ${iso(t.dueDate)}` : ''}`, link: `/tasks?id=${t.id}` });
  await prisma.task.update({ where: { id: t.id }, data: { notifiedAt: new Date() } });
}
/** TK-1001 on the shared `task` counter (Next.js codeOf(tx, a, 'task', 1001, 'TK-')); skips codes already used. */
const nextTaskCode = (tx: Tx, ws: string) => nextCode(tx, ws, 'task', 'TK', (c) => tx.task.findUnique({ where: { workspace_code: { workspace: ws, code: c } } }));

r.get('/meta', async (req, res) => {
  const assign = canAssign(req.user);
  const users = assign ? await prisma.user.findMany({ where: assignableWhere, select: { id: true, name: true, role: true }, orderBy: { name: 'asc' } }) : [{ id: req.user.id, name: req.user.name, role: req.user.role }];
  res.json({ kinds: C.v8.taskKinds, priorities: C.v8.taskPriorities, states: STATES, escalateAfterDays: C.v8.taskEscalateAfterDays, canAssign: assign, users, entities: linkMeta(req.user), today: today() });
});

r.get('/summary', async (req, res) => {
  const [all, mine] = await Promise.all([taskCounts(visibleWhere(req.ws, req.user)), taskCounts({ workspace: req.ws, assigneeId: req.user.id })]);
  res.json({ ...all, scope: canAssign(req.user) ? 'all' : 'own', mine, escalateAfterDays: C.v8.taskEscalateAfterDays });
});

r.get('/reminders', async (req, res) => { res.json({ items: await computeReminders(req.ws, req.user), today: today() }); });

r.get('/', async (req, res) => {
  const q = parse(z.object({
    scope: z.enum(['mine', 'created', 'all']).optional().or(z.literal('')), state: z.enum([...STATES, 'Open', 'Late'] as [string, ...string[]]).optional().or(z.literal('')),
    priority: optStr(10), kind: optStr(30), assigneeId: optId(), q: optStr(100), sort: z.enum(['due', 'due_desc', 'created_desc']).optional().or(z.literal('')),
  }), req.query);
  const p = paging(req.query);
  const and: Record<string, unknown>[] = [visibleWhere(req.ws, req.user)];
  if (q.scope === 'mine') and.push({ assigneeId: req.user.id });
  if (q.scope === 'created') and.push({ createdById: req.user.id });
  if (q.state) and.push(stateWhere(q.state));
  if (q.priority) and.push({ priority: q.priority });
  if (q.kind) and.push({ kind: q.kind });
  if (q.assigneeId) and.push({ assigneeId: q.assigneeId });
  if (q.q) and.push({ OR: [{ code: { contains: q.q } }, { title: { contains: q.q } }, { detail: { contains: q.q } }, { linkedCode: { contains: q.q } }, { assignee: { name: { contains: q.q } } }] });
  const where = { AND: and };
  // default order = Next.js tasks page (open first, then by due date)
  const orderBy: any = q.sort === 'due_desc' ? [{ status: 'asc' }, { dueDate: 'desc' }, { id: 'desc' }] : q.sort === 'created_desc' ? [{ id: 'desc' }] : [{ status: 'asc' }, { dueDate: 'asc' }, { id: 'asc' }];
  if (req.query.format === 'csv') { // same filters and visibility as the list (non-assigners only get their own / created tasks)
    const rows = await present(await prisma.task.findMany({ where, include, orderBy, take: 20000 }), req.user);
    await audit(req, 'TASKS_EXPORTED', 'tasks', null, `Task list exported to CSV (${rows.length} row(s))`);
    return sendCsv(res, `tasks-${today()}.csv`, [['Task', 'Title', 'Type', 'Priority', 'Status', 'State', 'Due date', 'Days late', 'Assigned to', 'Created by', 'Linked record', 'Detail'],
      ...rows.map((t) => [t.code, t.title, t.kind, t.priority, t.status, t.state, t.dueDate ?? '', t.daysLate || '', t.assignee?.name ?? '', t.createdBy?.name ?? '', t.linkedCode ? `${t.linkLabel || t.linkedEntity} ${t.linkedCode}`.trim() : '', t.detail ?? ''])]);
  }
  const [items, total] = await Promise.all([prisma.task.findMany({ where, include, orderBy, skip: p.skip, take: p.take }), prisma.task.count({ where })]);
  res.json(paged(await present(items, req.user), total, p));
});

r.get('/:id', async (req, res) => { res.json((await present([await loadVisible(req, intId(req.params.id))], req.user))[0]); });

r.get('/:id/history', async (req, res) => {
  const t = await loadVisible(req, intId(req.params.id));
  res.json(await prisma.activityLog.findMany({ where: { workspace: req.ws, entity: 'tasks', recordCode: t.code }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 200, select: { id: true, at: true, text: true, action: true, app: true, user: { select: { name: true } } } }));
});

r.post('/', async (req, res) => {
  const x = parse(body, req.body);
  const u = await checkAssignee(req, x.assigneeId);
  const t = await prisma.$transaction(async (tx) => {
    const link = await resolveLink(tx, req.ws, req.user, x.linkedEntity, x.linkedCode, x.linkedId);
    const code = await nextTaskCode(tx, req.ws);
    const row = await tx.task.create({ data: { workspace: req.ws, code, title: x.title, detail: x.detail ?? '', kind: x.kind ?? 'Manual', priority: x.priority ?? 'Normal', assigneeId: u.id, dueDate: dateOnly(x.dueDate), createdById: req.user.id, updatedAt: new Date(), ...link }, include });
    await audit(req, 'TASK_CREATED', 'tasks', row.id, `Task ${code} “${x.title}” assigned to ${u.name}`, { code, tx });
    return row;
  });
  await notifyAssignee(req, t, false);
  emitApp('ERP', 'task:changed', { id: t.id });
  res.status(201).json((await present([t], req.user))[0]);
});

r.put('/:id', async (req, res) => {
  const id = intId(req.params.id);
  const x = parse(body, req.body);
  const old = await loadVisible(req, id);
  if (old.assigneeId !== req.user.id && old.createdById !== req.user.id && !canAssign(req.user)) throw forbidden('You can only edit your own tasks.');
  const u = await checkAssignee(req, x.assigneeId);
  const reassigned = old.assigneeId !== u.id;
  const t = await prisma.$transaction(async (tx) => {
    const link = await resolveLink(tx, req.ws, req.user, x.linkedEntity, x.linkedCode, x.linkedId);
    const row = await tx.task.update({ where: { id }, data: { title: x.title, detail: x.detail ?? '', kind: x.kind ?? old.kind, priority: x.priority ?? old.priority, assigneeId: u.id, dueDate: dateOnly(x.dueDate), updatedAt: new Date(), ...link }, include });
    await audit(req, 'TASK_UPDATED', 'tasks', id, `Task ${old.code} updated${reassigned ? ` — reassigned from ${old.assignee?.name ?? 'nobody'} to ${u.name}` : ''}`, { code: old.code, tx });
    return row;
  });
  if (reassigned) await notifyAssignee(req, t, true);
  emitApp('ERP', 'task:changed', { id });
  res.json((await present([t], req.user))[0]);
});

const setStatus = (status: 'Open' | 'Done') => async (req: Request, res: Response) => {
  const id = intId(req.params.id);
  const old = await loadVisible(req, id);
  if (old.assigneeId !== req.user.id && old.createdById !== req.user.id && !canAssign(req.user)) throw forbidden('This task is assigned to someone else.');
  let t = old;
  if (old.status !== status) {
    t = await prisma.$transaction(async (tx) => {
      const row = await tx.task.update({ where: { id }, data: { status, doneAt: status === 'Done' ? new Date() : null, updatedAt: new Date() }, include });
      await audit(req, status === 'Done' ? 'TASK_DONE' : 'TASK_REOPENED', 'tasks', id, `Task ${old.code} ${status === 'Done' ? 'completed' : 'reopened'}`, { code: old.code, tx });
      return row;
    });
    emitApp('ERP', 'task:changed', { id });
  }
  res.json((await present([t], req.user))[0]);
};
r.post('/:id/done', setStatus('Done'));
r.post('/:id/reopen', setStatus('Open'));

r.delete('/:id', async (req, res) => {
  if (!canAssign(req.user)) throw forbidden('Only the Managing Director or Admin Manager can delete tasks (others can mark them done).');
  const id = intId(req.params.id);
  const t = await prisma.task.findFirst({ where: { id, workspace: req.ws } });
  if (!t) throw notFound('Task not found');
  await prisma.$transaction(async (tx) => {
    await tx.task.delete({ where: { id } });
    await audit(req, 'TASK_DELETED', 'tasks', id, `tasks record ${t.code} deleted`, { code: t.code, tx });
  });
  emitApp('ERP', 'task:changed', { id });
  res.status(204).end();
});

export default r;
