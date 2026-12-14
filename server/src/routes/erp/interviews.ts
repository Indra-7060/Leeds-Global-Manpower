import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { isErpAdmin, hasFinance, assertAppUser } from '../../lib/auth';
import { parse, reqStr, optStr, optNum, optDate, optId, reqInt, time, defined } from '../../lib/validate';
import { intId, sendCsv, sortOrder, wantsPage, paging, paged } from '../../lib/http';
import { dateOnly, localDate, iso } from '../../lib/dates';
import { notFound, forbidden, badRequest } from '../../lib/errors';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { syncStage, stageFromProcess, currentStep } from '../../services/process';

/** Step 5 — online / direct interviews on the existing interviews + interview_entries tables. */
const r = Router();
const body = z.object({
  orderId: reqInt(1), type: z.enum(['ONLINE', 'DIRECT']), date: optDate(), time: time().optional(), status: z.enum(['Scheduled', 'Pending', 'Selected', 'Completed', 'Cancelled']).optional(),
  platform: optStr(60), meetingLink: optStr(500), interviewer: optStr(160), city: optStr(80), venue: optStr(190), assignedToId: optId(), assignedPerson: optStr(120),
  travelFrom: optDate(), travelTo: optDate(), travelCost: optNum(0), otherExpenses: optNum(0), feedback: optStr(10000), notes: optStr(10000),
});
const method = (t: string) => (t === 'ONLINE' ? 'Zoom' : 'Overseas Drive'); // existing vocabulary of the Next.js app
const include = { client: { select: { id: true, name: true } }, order: { select: { id: true, code: true, trade: true, qty: true } }, entries: { include: { candidate: { select: { id: true, code: true, name: true, status: true, passport: true } } } } };
/** Money columns of an interview (travel cost / other expenses) are for finance users only. */
export const INTERVIEW_MONEY_FIELDS = ['travelCost', 'otherExpenses'] as const;
export const strip = (i: any, fin: boolean) => { if (!fin && i) for (const k of INTERVIEW_MONEY_FIELDS) delete i[k]; return i; };

r.get('/', async (req, res) => {
  const q = parse(z.object({ type: optStr(10), orderId: optId(), from: optDate(), to: optDate(), q: optStr(100), status: optStr(20) }), req.query);
  const where: any = { workspace: req.ws, type: q.type ?? undefined, orderId: q.orderId ?? undefined, status: q.status ?? undefined, date: { gte: q.from ? dateOnly(q.from) : undefined, lte: q.to ? dateOnly(q.to) : undefined } };
  // Search: company, order, trade, interviewer, platform / city, or a candidate on the interview (name or code).
  if (q.q) where.OR = [{ client: { name: { contains: q.q } } }, { order: { code: { contains: q.q } } }, { order: { trade: { contains: q.q } } }, { interviewer: { contains: q.q } }, { platform: { contains: q.q } }, { city: { contains: q.q } },
    { entries: { some: { candidate: { OR: [{ name: { contains: q.q } }, { code: { contains: q.q } }] } } } }];
  const orderBy = sortOrder(req.query, { date: (d) => ({ date: d }), company: (d) => ({ client: { name: d } }), order: (d) => ({ order: { code: d } }), type: (d) => ({ type: d }), status: (d) => ({ status: d }), candidates: (d) => ({ entries: { _count: d } }) }, [{ date: 'desc' }, { id: 'desc' }]);
  if (wantsPage(req.query) && req.query.format !== 'csv') {
    const p = paging(req.query);
    const [rows, total] = await Promise.all([prisma.interview.findMany({ where, include, orderBy, skip: p.skip, take: p.take }), prisma.interview.count({ where })]);
    return res.json(paged(rows.map((i) => strip(i, hasFinance(req.user))), total, p));
  }
  const items = await prisma.interview.findMany({ where, include, orderBy, take: 500 });
  if (req.query.format === 'csv') return sendCsv(res, `interviews-${localDate()}.csv`, [['ID', 'Type', 'Date', 'Time', 'Company', 'Order', 'Platform / City', 'Interviewer', 'Candidates', 'Selected', 'Status'],
    ...items.map((i) => [i.id, i.type || i.method, iso(i.date), i.time, i.client.name, i.order?.code, i.type === 'ONLINE' ? i.platform : i.city, i.interviewer, i.entries.length, i.entries.filter((e) => e.decision === 'Selected').length, i.status])]);
  res.json(items.map((i) => strip(i, hasFinance(req.user))));
});
r.post('/', async (req, res) => {
  const x = parse(body, req.body);
  const order = await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws } });
  if (!order) throw notFound('Order not found');
  if (x.type === 'ONLINE' && !x.platform) throw badRequest('Enter the online platform', { platform: 'Required for online interviews' });
  if (x.type === 'DIRECT' && !x.city) throw badRequest('Enter the interview city', { city: 'Required for direct interviews' });
  if (!hasFinance(req.user)) { delete (x as any).travelCost; delete (x as any).otherExpenses; }
  if (x.assignedToId) await assertAppUser(x.assignedToId, 'ERP');
  const { orderId: _o, date, travelFrom, travelTo, ...rest } = x;
  const i = await prisma.interview.create({ data: { ...(defined(rest) as any), workspace: req.ws, clientId: order.clientId, orderId: order.id, method: method(x.type), country: order.country, date: dateOnly(date), travelFrom: dateOnly(travelFrom), travelTo: dateOnly(travelTo), status: x.status ?? 'Scheduled' } });
  await audit(req, 'INTERVIEW_CREATED', 'interviews', i.id, `${x.type === 'ONLINE' ? 'Online' : 'Direct'} interview for ${order.code} on ${date || 'TBC'}`, { code: order.code });
  emitApp('ERP', 'interview:changed', { id: i.id });
  res.status(201).json(strip(i, hasFinance(req.user)));
});
async function load(req: any, id: number) {
  const i = await prisma.interview.findFirst({ where: { id, workspace: req.ws }, include });
  if (!i) throw notFound('Interview not found');
  return i;
}
r.get('/:id', async (req, res) => res.json(strip(await load(req, intId(req.params.id)), hasFinance(req.user))));
r.put('/:id', async (req, res) => {
  const i = await load(req, intId(req.params.id));
  const x = parse(body.partial(), req.body);
  if (!hasFinance(req.user)) { delete (x as any).travelCost; delete (x as any).otherExpenses; }
  if (x.assignedToId && x.assignedToId !== i.assignedToId) await assertAppUser(x.assignedToId, 'ERP');
  const { orderId: _o, date, travelFrom, travelTo, ...rest } = x;
  const data: any = defined({ ...rest, method: x.type ? method(x.type) : undefined, date: date === undefined ? undefined : dateOnly(date), travelFrom: travelFrom === undefined ? undefined : dateOnly(travelFrom), travelTo: travelTo === undefined ? undefined : dateOnly(travelTo) });
  const u = await prisma.interview.update({ where: { id: i.id }, data });
  await audit(req, 'INTERVIEW_UPDATED', 'interviews', i.id, `Interview #${i.id} updated`);
  emitApp('ERP', 'interview:changed', { id: i.id });
  res.json(strip(u, hasFinance(req.user)));
});
r.delete('/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete interviews');
  const i = await load(req, intId(req.params.id));
  if (i.entries.some((e) => e.decision === 'Selected')) throw badRequest('This interview has selected candidates – cancel it instead');
  await prisma.interview.delete({ where: { id: i.id } });
  await audit(req, 'INTERVIEW_DELETED', 'interviews', i.id, `Interview #${i.id} deleted`);
  res.json({ ok: true });
});
/** Add candidates of the order to the interview list. */
r.post('/:id/candidates', async (req, res) => {
  const i = await load(req, intId(req.params.id));
  const x = parse(z.object({ candidateIds: z.array(z.coerce.number().int().min(1)).min(1).max(500) }), req.body);
  // Always the interview's company; and its order when the interview has one.
  const cands = await prisma.candidate.findMany({ where: { id: { in: x.candidateIds }, workspace: req.ws, clientId: i.clientId, ...(i.orderId ? { orderId: i.orderId } : {}) } });
  if (cands.length !== new Set(x.candidateIds).size) throw badRequest(i.orderId ? 'All candidates must belong to the interview’s order' : 'All candidates must belong to the interview’s company');
  await prisma.$transaction(async (tx) => {
    for (const c of cands) {
      await tx.interviewEntry.upsert({ where: { interviewId_candidateId: { interviewId: i.id, candidateId: c.id } }, create: { workspace: req.ws, interviewId: i.id, candidateId: c.id }, update: {} });
      await tx.candidateProcess.upsert({ where: { candidateId: c.id }, create: { workspace: req.ws, candidateId: c.id, interviewDate: i.date, interviewStatus: 'IN_PROGRESS' }, update: { interviewDate: i.date } });
      await syncStage(tx, c, 'Interview', req.user.role, req.user.id, `Added to interview #${i.id}`);
    }
    await tx.interview.update({ where: { id: i.id }, data: { candidates: await tx.interviewEntry.count({ where: { interviewId: i.id } }) } });
  });
  emitApp('ERP', 'interview:changed', { id: i.id }); emitApp('ERP', 'candidate:changed', {});
  res.json(await load(req, i.id));
});
/** Attendance + decision per candidate. "Selected" moves the candidate forward (interview step DONE). */
r.put('/:id/entries/:entryId', async (req, res) => {
  const i = await load(req, intId(req.params.id));
  const e = i.entries.find((k) => k.id === intId(req.params.entryId));
  if (!e) throw notFound('Candidate is not on this interview');
  const x = parse(z.object({ attended: z.enum(['', 'Yes', 'No']).optional(), decision: z.enum(['Pending', 'Selected', 'Rejected']).optional(), note: optStr(190), salaryOffered: optNum(0) }), req.body);
  // Same rule and wording as Next.js saveInterviewEntry: a no-show has no decision.
  const attended = x.attended ?? e.attended, decision = x.decision ?? e.decision;
  if (attended === 'No' && decision !== 'Pending') throw badRequest('A candidate who did not attend cannot be selected or rejected.', { decision: 'A candidate who did not attend cannot be selected or rejected.' });
  await prisma.$transaction(async (tx) => {
    await tx.interviewEntry.update({ where: { id: e.id }, data: defined({ attended: x.attended, decision: x.decision, note: x.note, salaryOffered: x.salaryOffered }) as any });
    if (x.decision && x.decision !== e.decision) {
      const status = x.decision === 'Selected' ? 'DONE' : x.decision === 'Rejected' ? 'FAILED' : 'IN_PROGRESS';
      const p = await tx.candidateProcess.upsert({ where: { candidateId: e.candidateId }, create: { workspace: req.ws, candidateId: e.candidateId, interviewDate: i.date, interviewStatus: status }, update: { interviewStatus: status, interviewDate: i.date } });
      await tx.candidateProcess.update({ where: { id: p.id }, data: { currentStep: currentStep(p) } });
      if (x.decision === 'Selected') await syncStage(tx, e.candidate, stageFromProcess(p), req.user.role, req.user.id, `Selected at interview #${i.id}`);
      if (x.decision === 'Rejected' && ['CV Submitted', 'Client Review', 'Interview'].includes(e.candidate.status)) {
        await tx.candidate.update({ where: { id: e.candidateId }, data: { status: 'Rejected' } });
        await tx.candidateStage.create({ data: { candidateId: e.candidateId, stage: 'Rejected', byRole: req.user.role.slice(0, 20), userId: req.user.id, detail: `Rejected at interview #${i.id}` } });
      }
    }
    // Once every candidate has a result (selected / rejected), a scheduled interview is complete.
    if (['Scheduled', 'Pending'].includes(i.status)) {
      const open = await tx.interviewEntry.count({ where: { interviewId: i.id, decision: 'Pending' } });
      if (!open) await tx.interview.update({ where: { id: i.id }, data: { status: 'Completed' } });
    }
  });
  if ((x.decision && x.decision !== e.decision) || (x.attended !== undefined && x.attended !== e.attended))
    await audit(req, 'INTERVIEW_RESULT', 'candidates', e.candidateId, `Interview result for ${e.candidate.code} (interview #${i.id}): attended ${attended || 'not recorded'}, decision ${decision}`, { code: e.candidate.code });
  emitApp('ERP', 'interview:changed', { id: i.id }); emitApp('ERP', 'candidate:changed', { id: e.candidateId });
  res.json(await load(req, i.id));
});
export default r;
