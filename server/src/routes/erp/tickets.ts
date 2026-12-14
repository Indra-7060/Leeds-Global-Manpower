import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { requirePerm, isErpAdmin } from '../../lib/auth';
import { parse, optStr, optDate, nullDate, optId } from '../../lib/validate';
import { intId, paging, paged, sendCsv } from '../../lib/http';
import { dateOnly, iso, localDate, addDaysStr } from '../../lib/dates';
import { notFound, forbidden, badRequest, conflict } from '../../lib/errors';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { currentStep, stageFromProcess, syncStage } from '../../services/process';
import type { Tx } from '../../db';
import {
  ALERTS, DEPARTURE_ALERT_DAYS, TICKET_BY, TICKET_STEPS, TRAVEL_STAGES, alertsFor, canonicalStep, canonicalTicketBy, nextStep, type AlertId,
} from '../../services/travel';
import { C } from '../../../../src/lib/config';
import { norm } from '../../../../src/lib/util';

/**
 * Tickets & arrival coordination — AIR tickets, flights and arrivals (V4 "7 · Ticket & travel" / "8 · Arrival"; Next.js /tickets).
 * One travel record per candidate (travel_records). The flight / departure date lives on the candidate (Candidate.flightDate),
 * exactly as the Next.js saveTicket writes it (src/lib/repo/mutations-more.ts:88) and as PUT /candidates/:id/process copies
 * the tracker's ticket date into it. Saving or advancing a travel record moves the nine-step tracker's Ticket / Arrival steps
 * and the candidate stage forward in the same transaction (syncTracker). The tracker can still be edited directly.
 */
const r = Router();
r.use(requirePerm('erp.access'));

const ENTITY = 'tickets'; // same activity_log entity string as Next.js
const candInclude = {
  client: { select: { id: true, name: true } },
  order: { select: { id: true, code: true, trade: true } },
  process: { select: { ticketDate: true, ticketStatus: true, arrivalDate: true, arrivalStatus: true, deployedDate: true, deployedStatus: true } },
  travel: true,
} as const;

/** Candidates the travel board covers: travel stages (Visa Printed onward), anyone with a travel record, anyone with a flight date. */
function loadCandidates(ws: string, extra: Record<string, any> = {}) {
  const { AND = [], ...rest } = extra;
  return prisma.candidate.findMany({
    where: { workspace: ws, ...rest, AND: [{ OR: [{ status: { in: TRAVEL_STAGES } }, { travel: { isNot: null } }, { flightDate: { not: null } }] }, ...AND] },
    include: candInclude, orderBy: { id: 'asc' }, take: 20000,
  });
}
type Cand = Awaited<ReturnType<typeof loadCandidates>>[number];
function row(c: Cand, today: string) {
  const t = c.travel;
  return {
    id: c.id, code: c.code, name: c.name, passport: c.passport, status: c.status, country: c.country, agency: c.agency, trade: c.trade,
    client: c.client, order: c.order, flightDate: c.flightDate, process: c.process ?? null, travel: t ?? null,
    eligible: TRAVEL_STAGES.includes(c.status), nextStep: t ? nextStep(t.step) : null,
    arrivalDate: t?.arrivalDate ?? c.process?.arrivalDate ?? null,
    alerts: alertsFor(c, today),
  };
}
type Row = ReturnType<typeof row>;

// ───────── meta / lookup ─────────
r.get('/meta', (_req, res) => res.json({
  steps: TICKET_STEPS, ticketBy: TICKET_BY, travelStages: TRAVEL_STAGES, flightPendingStages: C.stageSets['Flight Pending'], alerts: ALERTS, departureAlertDays: DEPARTURE_ALERT_DAYS,
  checklist: ['Visa Printed', 'Confirm Ticket Responsibility', 'Request Booking', 'Share Flight Details', 'Send Arrival Notice', 'Driver Name & Phone', 'Verify Qatar Arrival', 'Confirm Joining'], // Next.js tickets/page.tsx
}));
/** Candidates that may get a travel record: Visa Printed onward and no record yet (Next.js lookups.travelCandidates). */
r.get('/eligible', async (req, res) => {
  const q = parse(z.object({ q: optStr(100) }), req.query);
  const where: any = { workspace: req.ws, status: { in: TRAVEL_STAGES }, travel: { is: null } };
  if (q.q) where.OR = [{ name: { contains: q.q } }, { code: { contains: q.q } }, { passport: { contains: q.q } }];
  const items = await prisma.candidate.findMany({ where, take: 20, orderBy: { code: 'asc' }, select: { id: true, code: true, name: true, status: true, flightDate: true, client: { select: { name: true } } } });
  res.json(items);
});

// ───────── board ─────────
const VIEWS = ['all', 'departures', 'arrivals', 'missing', 'records'] as const;
const listQuery = z.object({
  view: z.enum(VIEWS).optional(), step: optStr(30), clientId: optId(), orderId: optId(), from: optDate(), to: optDate(), q: optStr(100),
  alert: z.enum(ALERTS.map((a) => a.id) as [AlertId, ...AlertId[]]).optional(), sort: z.enum(['departure', 'arrival', 'code', 'updated']).optional(),
});
const between = (d: string, from?: string, to?: string) => !!d && (!from || d >= from) && (!to || d <= to);

async function board(req: Request) {
  const q = parse(listQuery, req.query);
  const today = localDate();
  const extra: Record<string, any> = { clientId: q.clientId ?? undefined, orderId: q.orderId ?? undefined };
  if (q.q) extra.AND = [{ OR: [
    { name: { contains: q.q } }, { code: { contains: q.q } }, { passport: { contains: q.q } },
    { travel: { is: { OR: [{ flight: { contains: q.q } }, { flightNo: { contains: q.q } }, { pnr: { contains: q.q } }, { airline: { contains: q.q } }, { route: { contains: q.q } }, { driverName: { contains: q.q } }] } } },
  ] }];
  if (q.step) {
    if (q.step === 'NONE') extra.travel = { is: null };
    else {
      const s = canonicalStep(q.step);
      if (!s) throw badRequest('Please correct the highlighted fields', { step: `"${q.step}" is not a ticket status` });
      extra.travel = { is: { step: s } };
    }
  }
  const base = (await loadCandidates(req.ws, extra)).map((c) => row(c, today));
  const departureWindow = { from: q.from ?? today, to: q.to ?? addDaysStr(today, DEPARTURE_ALERT_DAYS) };
  const views: Record<(typeof VIEWS)[number], (x: Row) => boolean> = {
    all: (x) => (!q.from && !q.to) || between(iso(x.flightDate), q.from, q.to),
    departures: (x) => between(iso(x.flightDate), departureWindow.from, departureWindow.to),
    arrivals: (x) => !!x.arrivalDate && between(iso(x.arrivalDate), q.from, q.to),
    missing: (x) => x.alerts.length > 0,
    records: (x) => !!x.travel,
  };
  const counts = Object.fromEntries(VIEWS.map((v) => [v, base.filter(views[v]).length]));
  const view = q.view ?? 'all';
  let rows = base.filter(views[view]);
  if (q.alert) rows = rows.filter((x) => x.alerts.includes(q.alert!));
  const sort = q.sort ?? (view === 'arrivals' ? 'arrival' : 'departure');
  const key = (d: Date | null | undefined, empty: string) => (d ? iso(d) : empty);
  rows.sort((a, b) => {
    if (sort === 'arrival') return key(b.arrivalDate, '0000').localeCompare(key(a.arrivalDate, '0000')) || a.code.localeCompare(b.code);
    if (sort === 'updated') return iso(b.travel?.updatedAt ?? b.travel?.createdAt).localeCompare(iso(a.travel?.updatedAt ?? a.travel?.createdAt)) || a.code.localeCompare(b.code);
    if (sort === 'code') return a.code.localeCompare(b.code);
    return key(a.flightDate, '9999').localeCompare(key(b.flightDate, '9999')) || a.code.localeCompare(b.code);
  });
  return { rows, counts, view, departureWindow };
}

r.get('/', async (req, res) => {
  const { rows, counts, view, departureWindow } = await board(req);
  if (req.query.format === 'csv') {
    const label = Object.fromEntries(ALERTS.map((a) => [a.id, a.action]));
    return sendCsv(res, `tickets-${view}-${localDate()}.csv`, [
      ['Candidate ID', 'Candidate', 'Passport', 'Client', 'Order', 'Country', 'Ticket by', 'Airline', 'Flight no', 'Flight details', 'PNR', 'Route', 'Flight / departure date', 'Arrival date', 'Driver', 'Driver phone', 'Ticket status', 'Candidate stage', 'Tracker ticket', 'Tracker arrival', 'Missing details'],
      ...rows.map((x) => [x.code, x.name, x.passport, x.client.name, x.order?.code, x.country, x.travel ? x.travel.ticketBy || 'Not confirmed' : '', x.travel?.airline, x.travel?.flightNo, x.travel?.flight, x.travel?.pnr, x.travel?.route,
        iso(x.flightDate), iso(x.arrivalDate), x.travel?.driverName, x.travel?.driverPhone, x.travel?.step ?? 'No travel record', x.status,
        [x.process?.ticketStatus, iso(x.process?.ticketDate)].filter(Boolean).join(' '), [x.process?.arrivalStatus, iso(x.process?.arrivalDate)].filter(Boolean).join(' '), x.alerts.map((a) => label[a]).join('; ')]),
    ]);
  }
  const p = paging(req.query);
  res.json({ ...paged(rows.slice(p.skip, p.skip + p.take), rows.length, p), counts, departureWindow });
});

/** Dashboard counters: departures in the next 14 days and missing details (no money involved — ticket cost is not tracked, TK3). */
r.get('/summary', async (req, res) => {
  const today = localDate(); const end = addDaysStr(today, DEPARTURE_ALERT_DAYS);
  const rows = (await loadCandidates(req.ws)).map((c) => row(c, today));
  const alerts = ALERTS.map((a) => ({ id: a.id, action: a.action, count: rows.filter((x) => x.alerts.includes(a.id)).length }));
  res.json({
    departuresNext14: rows.filter((x) => between(iso(x.flightDate), today, end)).length,
    departuresToday: rows.filter((x) => iso(x.flightDate) === today).length,
    missingDetails: rows.filter((x) => x.alerts.length > 0).length,
    noArrival: alerts.find((a) => a.id === 'no-arrival')!.count,
    readyToFly: rows.filter((x) => (C.stageSets['Flight Pending'] ?? []).includes(x.status)).length,
    records: rows.filter((x) => x.travel).length,
    byStep: Object.fromEntries(TICKET_STEPS.map((s) => [s, rows.filter((x) => x.travel?.step === s).length])),
    alerts,
  });
});

// ───────── one candidate's travel record ─────────
async function candidate(req: Request) {
  const c = await prisma.candidate.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: candInclude });
  if (!c) throw notFound('Candidate not found');
  return c;
}
const notEligible = (c: { code: string; status: string }) => conflict(`${c.code} is at ${c.status}; travel records start once the visa is printed.`); // Next.js wording

r.get('/candidates/:id/travel', async (req, res) => {
  const c = await candidate(req);
  const docs = await prisma.document.findMany({ where: { workspace: req.ws, candidateId: c.id, category: 'TICKET' }, orderBy: { version: 'desc' }, include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } });
  res.json({ ...row(c, localDate()), ticketDocuments: docs, canDelete: isErpAdmin(req.user) });
});

const travelBody = z.object({
  ticketBy: optStr(10), airline: optStr(80), flightNo: optStr(20), flight: optStr(191), pnr: optStr(20), route: optStr(80),
  departureDate: nullDate(), arrivalDate: nullDate(), driverName: optStr(191), driverPhone: optStr(191), step: optStr(30),
});
const LABELS: Record<string, string> = { ticketBy: 'ticket by', airline: 'airline', flightNo: 'flight no', flight: 'flight details', pnr: 'PNR', route: 'route', departureDate: 'flight date', arrivalDate: 'arrival date', driverName: 'driver name', driverPhone: 'driver phone', step: 'status' };


/**
 * Keeps the nine-step tracker (candidate_process) and the candidate stage in step with the travel record, in the same
 * transaction. Forward only: a DONE step is never reopened and the stage never moves back (syncStage).
 *  • Request Booking → Ticket in progress · Flight Details Shared / Arrival Notice → Ticket done (ticket date = flight date)
 *  • Arrival Notice → Arrival in progress · an arrival date on or before today → Arrival done (arrival date copied)
 */
async function syncTracker(tx: Tx, req: Request, candidateId: number, t: { step: string; departureDate: Date | null; arrivalDate: Date | null }) {
  const c = await tx.candidate.findUniqueOrThrow({ where: { id: candidateId }, include: { process: true } });
  if (c.status === 'Rejected') return null;
  const p: any = c.process ?? {};
  const rank = TICKET_STEPS.findIndex((s) => norm(s) === norm(t.step));
  const data: Record<string, any> = {};
  const raise = (key: 'ticketStatus' | 'arrivalStatus', to: 'IN_PROGRESS' | 'DONE') => {
    if (p[key] === 'DONE' || p[key] === to) return;
    data[key] = to;
  };
  const flight = t.departureDate ?? c.flightDate;
  if (flight && iso(p.ticketDate) !== iso(flight)) data.ticketDate = dateOnly(flight);
  if (rank >= 1) raise('ticketStatus', 'IN_PROGRESS');
  if (rank >= 2) raise('ticketStatus', 'DONE');
  if (rank >= 3) raise('arrivalStatus', 'IN_PROGRESS');
  if (t.arrivalDate) {
    if (iso(p.arrivalDate) !== iso(t.arrivalDate)) data.arrivalDate = dateOnly(t.arrivalDate);
    if (iso(t.arrivalDate) <= localDate()) { raise('ticketStatus', 'DONE'); raise('arrivalStatus', 'DONE'); }
  }
  if (!Object.keys(data).length) return { stage: c.status, changed: [] as string[] };
  let pr = await tx.candidateProcess.upsert({ where: { candidateId: c.id }, create: { workspace: c.workspace, candidateId: c.id, ...data }, update: data });
  pr = await tx.candidateProcess.update({ where: { id: pr.id }, data: { currentStep: currentStep(pr) } });
  const stage = await syncStage(tx, c, stageFromProcess(pr), req.user.role, req.user.id, 'Tickets & arrivals');
  await audit(req, 'PROCESS_UPDATED', 'candidates', c.id, `Process of ${c.code} updated from the travel record (${pr.currentStep}${stage !== c.status ? `; stage ${c.status} → ${stage}` : ''})`, { code: c.code, tx });
  return { stage, changed: Object.keys(data) };
}

async function save(req: Request, mode: 'create' | 'upsert') {
  const x = parse(travelBody, req.body);
  const errors: Record<string, string> = {};
  let ticketBy: string | undefined;
  if (x.ticketBy !== undefined) { ticketBy = x.ticketBy === '' ? '' : canonicalTicketBy(x.ticketBy); if (ticketBy === undefined) errors.ticketBy = `Ticket by: "${x.ticketBy}" is not an allowed value.`; }
  let step: string | undefined;
  if (x.step !== undefined) {
    step = x.step === '' ? undefined : canonicalStep(x.step);
    if (x.step === '') errors.step = 'Ticket status is required.';
    else if (!step) errors.step = `Ticket status: "${x.step}" is not an allowed value.`;
  }
  if (Object.keys(errors).length) throw badRequest('Please correct the highlighted fields', errors);
  const c0 = await candidate(req);
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM candidates WHERE id = ${c0.id} FOR UPDATE`; // serialises concurrent saves for one candidate
    const c = await tx.candidate.findFirstOrThrow({ where: { id: c0.id, workspace: req.ws }, include: { client: { select: { name: true } } } });
    if (!TRAVEL_STAGES.includes(c.status)) throw notEligible(c);
    const existing = await tx.travelRecord.findUnique({ where: { candidateId: c.id } });
    if (existing && mode === 'create') throw conflict('This candidate already has a travel record.', { id: existing.id });
    // Same rule as the other V4 date pairs (contract signed/expiry, warranty start/expiry, domestic arrival/handover): a worker
    // cannot arrive before the flight leaves. Compared with the dates already stored when only one side is being changed.
    const dep = x.departureDate !== undefined ? x.departureDate : iso(existing?.departureDate ?? c.flightDate ?? null);
    const arr = x.arrivalDate !== undefined ? x.arrivalDate : iso(existing?.arrivalDate ?? null);
    if (dep && arr && arr < dep) throw badRequest('Please correct the highlighted fields', { arrivalDate: 'Arrival date cannot be before the flight / departure date.' });
    const fields: Record<string, unknown> = {
      ticketBy, airline: x.airline, flightNo: x.flightNo === undefined ? undefined : x.flightNo || null, flight: x.flight, pnr: x.pnr, route: x.route,
      departureDate: x.departureDate === undefined ? undefined : dateOnly(x.departureDate), arrivalDate: x.arrivalDate === undefined ? undefined : dateOnly(x.arrivalDate),
      driverName: x.driverName, driverPhone: x.driverPhone, step,
    };
    const data = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    const t = existing
      ? await tx.travelRecord.update({ where: { id: existing.id }, data: { ...data, updatedAt: new Date() } })
      : await tx.travelRecord.create({ data: { step: 'Pending', departureDate: c.flightDate, ...data, workspace: req.ws, candidateId: c.id, createdById: req.user.id } });
    // Next.js saveTicket: the flight date is saved on the candidate record, in the same transaction.
    if (x.departureDate !== undefined) await tx.candidate.update({ where: { id: c.id }, data: { flightDate: dateOnly(x.departureDate) } });
    const same = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? iso(a as Date) === iso(b as Date) : (a ?? '') === (b ?? ''));
    const changed = existing ? Object.keys(data).filter((k) => !same((existing as any)[k], (data as any)[k])) : [];
    if (existing && x.departureDate !== undefined && !same(c.flightDate, dateOnly(x.departureDate)) && !changed.includes('departureDate')) changed.push('departureDate');
    const text = `Travel record for ${c.code} ${existing ? 'updated' : 'added'} (${t.step})${changed.length ? ` · changed: ${changed.map((k) => LABELS[k] ?? k).join(', ')}` : ''}`;
    await audit(req, existing ? 'TRAVEL_UPDATED' : 'TRAVEL_CREATED', ENTITY, t.id, text, { code: c.code, client: c.client.name, tx });
    const tracker = await syncTracker(tx, req, c.id, t);
    return { travel: t, created: !existing, code: c.code, tracker };
  });
  emitApp('ERP', 'tickets:changed', { id: c0.id });
  emitApp('ERP', 'candidate:changed', { id: c0.id });
  return out;
}
r.post('/candidates/:id/travel', async (req, res) => { res.status(201).json(await save(req, 'create')); });
r.put('/candidates/:id/travel', async (req, res) => { const out = await save(req, 'upsert'); res.status(out.created ? 201 : 200).json(out); });

/** "Next step" (Next.js advanceStatus): Pending → Request Booking → Flight Details Shared → Arrival Notice. */
r.post('/candidates/:id/travel/advance', async (req, res) => {
  const x = parse(z.object({ from: optStr(30) }), req.body);
  const c0 = await candidate(req);
  if (!c0.travel) throw notFound('Travel record not found.');
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM travel_records WHERE id = ${c0.travel!.id} FOR UPDATE`;
    const cur = await tx.travelRecord.findFirst({ where: { id: c0.travel!.id, workspace: req.ws } });
    if (!cur) throw notFound('Travel record not found.');
    if (x.from && norm(x.from) !== norm(cur.step)) throw conflict(`The ticket status is already ${cur.step} – reload and try again.`);
    const i = TICKET_STEPS.findIndex((s) => norm(s) === norm(cur.step));
    if (i < 0 || i >= TICKET_STEPS.length - 1) throw conflict('Already at the last step.');
    const u = await tx.travelRecord.update({ where: { id: cur.id }, data: { step: TICKET_STEPS[i + 1], updatedAt: new Date() } });
    await audit(req, 'TRAVEL_ADVANCED', ENTITY, cur.id, `${c0.code}: ${TICKET_STEPS[i]} → ${TICKET_STEPS[i + 1]}`, { code: c0.code, client: c0.client.name, tx });
    const tracker = await syncTracker(tx, req, c0.id, u);
    return { u, tracker };
  });
  emitApp('ERP', 'tickets:changed', { id: c0.id });
  emitApp('ERP', 'candidate:changed', { id: c0.id });
  res.json({ travel: out.u, nextStep: nextStep(out.u.step), tracker: out.tracker });
});

/** Delete (administrators only). The candidate, its flight date and its ticket documents are kept. */
r.delete('/candidates/:id/travel', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete travel records');
  const x = parse(z.object({ reason: optStr(500) }), req.body);
  const c = await candidate(req);
  const t = c.travel;
  if (!t) throw notFound('Travel record not found.');
  await prisma.$transaction(async (tx) => {
    await tx.travelRecord.delete({ where: { id: t.id } });
    await audit(req, 'TRAVEL_DELETED', ENTITY, t.id, `Travel record for ${c.code} deleted (${t.step})${x.reason ? ` – ${x.reason}` : ''}`, { code: c.code, client: c.client.name, tx });
  });
  emitApp('ERP', 'tickets:changed', { id: c.id });
  emitApp('ERP', 'candidate:changed', { id: c.id });
  res.json({ ok: true });
});

/** Change history: every 'tickets' activity row for this candidate from both apps (Next.js "next step" rows carry no code, only "tickets #id"). */
r.get('/candidates/:id/travel/history', async (req, res) => {
  const c = await candidate(req);
  const or: any[] = [{ recordCode: c.code }];
  if (c.travel) or.push({ recordCode: '', text: { startsWith: `tickets #${c.travel.id}:` } });
  res.json(await prisma.activityLog.findMany({
    where: { workspace: req.ws, entity: ENTITY, OR: or }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 200,
    select: { id: true, at: true, action: true, text: true, app: true, role: true, user: { select: { name: true } } },
  }));
});

export default r;
