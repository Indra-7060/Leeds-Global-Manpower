import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { localDate, addDaysStr } from '../src/lib/dates';
import { makeUser, login, uid } from './helpers';

/** Tickets & arrival (air tickets / flights / arrivals): travel record per candidate, board, alerts, summary, documents, permissions. */
let admin: any, team: any, md: any, crm: any;
const T = `T-tickets-${uid()}`;
const today = localDate();
const pdf = (tag = uid()) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
let company: any, order: any;

async function cand(status: string | null, extra: Record<string, unknown> = {}) {
  const c = await admin.post('/candidates', { orderId: order.id, name: `${T} ${uid()}`, passport: `P${uid()}`, country: 'Nepal' });
  expect(c.status).toBe(201);
  if (status) await prisma.candidate.update({ where: { id: c.body.id }, data: { status, ...extra } });
  return c.body as { id: number; code: string; name: string };
}
const travel = (s: any, id: number) => s.get(`/tickets/candidates/${id}/travel`);
const board = async (qs: string) => { const r = await team.get(`/tickets?pageSize=200&${qs}`); expect(r.status).toBe(200); return r.body; };

beforeAll(async () => {
  const [ra, rt, m, ma] = await Promise.all([makeUser('rec_admin'), makeUser('rec_team'), makeUser('md'), makeUser('mkt_admin')]);
  admin = await login('erp', ra.username!); team = await login('erp', rt.username!); md = await login('erp', m.username!); crm = await login('crm', ma.username!);
  company = (await admin.post('/companies', { name: `${T} Co`, city: 'Doha' })).body;
  order = (await admin.post('/orders', { clientId: company.id, trade: 'Mason', qty: 20, country: 'Nepal' })).body;
  expect(order.id).toBeTruthy();
});
afterAll(async () => { await prisma.$disconnect(); });

describe('travel record: create / read / update with every V4 field', () => {
  let c: any;
  const full = { ticketBy: 'client', airline: 'Qatar Airways', flightNo: 'QR 641', flight: 'QR641 KTM-DOH 09:40', pnr: 'ABC123', route: 'KTM → DOH', departureDate: addDaysStr(today, 3), arrivalDate: null, driverName: 'Rafiq', driverPhone: '+974 5555 1234' };
  beforeAll(async () => { c = await cand('Visa Printed'); });

  it('refuses candidates before Visa Printed with the Next.js wording', async () => {
    const early = await cand(null);
    const r = await team.post(`/tickets/candidates/${early.id}/travel`, { ticketBy: 'Agency' });
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe(`${early.code} is at CV Submitted; travel records start once the visa is printed.`);
    expect(await prisma.travelRecord.count({ where: { candidateId: early.id } })).toBe(0);
  });

  it('validates input (allowed lists, dates, lengths)', async () => {
    const bad = await team.post(`/tickets/candidates/${c.id}/travel`, { ticketBy: 'Airline', step: 'Booked' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.ticketBy).toMatch(/not an allowed value/);
    expect(bad.body.error.details.step).toMatch(/not an allowed value/);
    expect((await team.post(`/tickets/candidates/${c.id}/travel`, { departureDate: '12/01/2026' })).body.error.details.departureDate).toBe('Use YYYY-MM-DD');
    expect((await team.post(`/tickets/candidates/${c.id}/travel`, { pnr: 'X'.repeat(21) })).status).toBe(400);
    expect((await team.post(`/tickets/candidates/${c.id}/travel`, { step: '' })).body.error.details.step).toBe('Ticket status is required.');
    expect((await team.post('/tickets/candidates/999999999/travel', {})).status).toBe(404);
  });

  it('creates (recruitment team allowed), defaults to Pending, saves the flight date on the candidate in the same write', async () => {
    const r = await team.post(`/tickets/candidates/${c.id}/travel`, full);
    expect(r.status).toBe(201);
    expect(r.body.travel).toMatchObject({ ticketBy: 'Client', airline: 'Qatar Airways', flightNo: 'QR 641', flight: 'QR641 KTM-DOH 09:40', pnr: 'ABC123', route: 'KTM → DOH', driverName: 'Rafiq', driverPhone: '+974 5555 1234', step: 'Pending', createdById: team.user.id });
    expect(r.body.travel.departureDate.slice(0, 10)).toBe(full.departureDate);
    const db = await prisma.candidate.findUniqueOrThrow({ where: { id: c.id } });
    expect(db.flightDate?.toISOString().slice(0, 10)).toBe(full.departureDate);
    const log = await prisma.activityLog.findFirst({ where: { entity: 'tickets', recordCode: c.code, action: 'TRAVEL_CREATED' } });
    expect(log?.text).toBe(`Travel record for ${c.code} added (Pending)`);
    expect(log?.client).toBe(company.name);
  });

  it('one travel record per candidate', async () => {
    const r = await team.post(`/tickets/candidates/${c.id}/travel`, { ticketBy: 'Agency' });
    expect(r.status).toBe(409); expect(r.body.error.message).toBe('This candidate already has a travel record.');
  });

  it('reads the record with candidate, tracker and alerts', async () => {
    const r = await travel(team, c.id);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ code: c.code, status: 'Visa Printed', eligible: true, nextStep: 'Request Booking', canDelete: false });
    expect(r.body.travel.pnr).toBe('ABC123');
    expect(r.body.alerts).toEqual(['ticket-request', 'no-arrival']); // client books, still Pending; departs in 3 days, no arrival yet
    expect((await travel(admin, c.id)).body.canDelete).toBe(true);
  });

  it('updates partially, keeps untouched fields and the candidate flight date, writes a change list to the audit', async () => {
    const r = await team.put(`/tickets/candidates/${c.id}/travel`, { pnr: 'XYZ789', airline: 'Qatar Airways' });
    expect(r.status).toBe(200);
    expect(r.body.travel).toMatchObject({ pnr: 'XYZ789', flightNo: 'QR 641', route: 'KTM → DOH' });
    expect((await prisma.candidate.findUniqueOrThrow({ where: { id: c.id } })).flightDate?.toISOString().slice(0, 10)).toBe(full.departureDate);
    const log = await prisma.activityLog.findFirst({ where: { entity: 'tickets', recordCode: c.code, action: 'TRAVEL_UPDATED' }, orderBy: { id: 'desc' } });
    expect(log?.text).toBe(`Travel record for ${c.code} updated (Pending) · changed: PNR`);
  });

  it('changing / clearing the flight date updates Candidate.flightDate too', async () => {
    const d = addDaysStr(today, 20);
    await team.put(`/tickets/candidates/${c.id}/travel`, { departureDate: d });
    expect((await prisma.candidate.findUniqueOrThrow({ where: { id: c.id } })).flightDate?.toISOString().slice(0, 10)).toBe(d);
    await team.put(`/tickets/candidates/${c.id}/travel`, { departureDate: null, flightNo: '' });
    const after = await prisma.candidate.findUniqueOrThrow({ where: { id: c.id }, include: { travel: true } });
    expect(after.flightDate).toBeNull(); expect(after.travel?.departureDate).toBeNull(); expect(after.travel?.flightNo).toBeNull();
    await team.put(`/tickets/candidates/${c.id}/travel`, { departureDate: full.departureDate, flightNo: 'QR 641' });
  });

  it('refuses an arrival date before the flight date, also when only one of the two is changed (release testing 2026-12-11)', async () => {
    const x = await cand('Visa Printed');
    const both = await team.post(`/tickets/candidates/${x.id}/travel`, { departureDate: addDaysStr(today, 9), arrivalDate: addDaysStr(today, 8) });
    expect(both.status).toBe(400);
    expect(both.body.error.details.arrivalDate).toBe('Arrival date cannot be before the flight / departure date.');
    expect((await team.post(`/tickets/candidates/${x.id}/travel`, { departureDate: addDaysStr(today, 9), arrivalDate: addDaysStr(today, 9) })).status).toBe(201);
    expect((await team.put(`/tickets/candidates/${x.id}/travel`, { arrivalDate: addDaysStr(today, 7) })).status).toBe(400);
    expect((await team.put(`/tickets/candidates/${x.id}/travel`, { departureDate: addDaysStr(today, 10) })).status).toBe(400);
    expect((await team.put(`/tickets/candidates/${x.id}/travel`, { arrivalDate: addDaysStr(today, 10) })).status).toBe(200);
    expect((await team.put(`/tickets/candidates/${x.id}/travel`, { arrivalDate: null })).status).toBe(200);
  });

  it('a ticket date saved in the nine-step tracker shows as the flight date (Express PUT /candidates/:id/process keeps them in step)', async () => {
    const d = addDaysStr(today, 5);
    expect((await team.put(`/candidates/${c.id}/process`, { ticketDate: d, ticketStatus: 'IN_PROGRESS' })).status).toBe(200);
    const r = (await travel(team, c.id)).body;
    expect(r.flightDate.slice(0, 10)).toBe(d);
    expect(r.process).toMatchObject({ ticketStatus: 'IN_PROGRESS' });
    expect(r.process.ticketDate.slice(0, 10)).toBe(d);
  });
});

describe('next step, delete, history', () => {
  let c: any;
  beforeAll(async () => { c = await cand('Deployment Ready'); expect((await team.put(`/tickets/candidates/${c.id}/travel`, { ticketBy: 'Agency' })).status).toBe(201); });

  it('advances one step at a time (C.ticketSteps) and stops at the last step', async () => {
    const a = await team.post(`/tickets/candidates/${c.id}/travel/advance`, { from: 'Pending' });
    expect(a.status).toBe(200); expect(a.body.travel.step).toBe('Request Booking'); expect(a.body.nextStep).toBe('Flight Details Shared');
    const stale = await team.post(`/tickets/candidates/${c.id}/travel/advance`, { from: 'Pending' }); // double click / other user
    expect(stale.status).toBe(409); expect(stale.body.error.message).toMatch(/already Request Booking/);
    expect((await team.post(`/tickets/candidates/${c.id}/travel/advance`)).body.travel.step).toBe('Flight Details Shared');
    expect((await team.post(`/tickets/candidates/${c.id}/travel/advance`)).body.travel.step).toBe('Arrival Notice');
    const last = await team.post(`/tickets/candidates/${c.id}/travel/advance`);
    expect(last.status).toBe(409); expect(last.body.error.message).toBe('Already at the last step.');
    const log = await prisma.activityLog.findFirst({ where: { entity: 'tickets', recordCode: c.code, action: 'TRAVEL_ADVANCED' }, orderBy: { id: 'desc' } });
    expect(log?.text).toBe(`${c.code}: Flight Details Shared → Arrival Notice`);
  });

  it('advance without a record is 404', async () => {
    const other = await cand('Visa Printed');
    expect((await team.post(`/tickets/candidates/${other.id}/travel/advance`)).status).toBe(404);
  });

  it('only administrators delete; candidate, flight date and documents are kept', async () => {
    await team.put(`/tickets/candidates/${c.id}/travel`, { departureDate: addDaysStr(today, 2) });
    const doc = await team.agent.post(`/api/erp/candidates/${c.id}/documents`).set('Authorization', `Bearer ${team.token}`).field('category', 'TICKET').attach('file', pdf(), 'ticket.pdf');
    expect(doc.status).toBe(201);
    const denied = await team.del(`/tickets/candidates/${c.id}/travel`);
    expect(denied.status).toBe(403);
    const ok = await admin.del(`/tickets/candidates/${c.id}/travel`, { reason: 'Booked twice' });
    expect(ok.status).toBe(200);
    const after = await prisma.candidate.findUniqueOrThrow({ where: { id: c.id }, include: { travel: true, documents: true } });
    expect(after.travel).toBeNull(); expect(after.flightDate?.toISOString().slice(0, 10)).toBe(addDaysStr(today, 2)); expect(after.documents.length).toBe(1);
    expect((await admin.del(`/tickets/candidates/${c.id}/travel`)).status).toBe(404);
    const log = await prisma.activityLog.findFirst({ where: { entity: 'tickets', recordCode: c.code, action: 'TRAVEL_DELETED' } });
    expect(log?.text).toBe(`Travel record for ${c.code} deleted (Arrival Notice) – Booked twice`);
  });

  it('history lists all ticket activity for the candidate, newest first (incl. Next.js-style "tickets #id" rows)', async () => {
    const c2 = await cand('Visa Printed');
    const t = (await team.put(`/tickets/candidates/${c2.id}/travel`, {})).body.travel;
    await prisma.activityLog.create({ data: { workspace: 'demo', entity: 'tickets', recordCode: '', text: `tickets #${t.id}: Pending → Request Booking` } }); // as Next.js advanceStatus logs it
    const h = await team.get(`/tickets/candidates/${c2.id}/travel/history`);
    expect(h.status).toBe(200);
    expect(h.body.map((x: any) => x.text)).toEqual([`tickets #${t.id}: Pending → Request Booking`, `Travel record for ${c2.code} added (Pending)`]);
    const h1 = (await team.get(`/tickets/candidates/${c.id}/travel/history`)).body.map((x: any) => x.action);
    expect(h1[0]).toBe('TRAVEL_DELETED'); expect(h1).toContain('TRAVEL_CREATED'); expect(h1.filter((a: string) => a === 'TRAVEL_ADVANCED').length).toBe(3);
  });
});

describe('alerts (Next.js domain/alerts.ts + V4 14-day departure alert)', () => {
  it('Flight Pending candidates: responsibility, booking request, flight date, driver', async () => {
    const none = await cand('Visa Printed');
    expect((await travel(team, none.id)).body.alerts).toEqual(['ticket-responsibility', 'driver']);
    const client = await cand('Deployment Ready');
    await team.put(`/tickets/candidates/${client.id}/travel`, { ticketBy: 'Client', driverName: 'D', driverPhone: '1' });
    expect((await travel(team, client.id)).body.alerts).toEqual(['ticket-request']);
    await team.post(`/tickets/candidates/${client.id}/travel/advance`);
    expect((await travel(team, client.id)).body.alerts).toEqual(['ticket-date']); // Request Booking but no flight date
    await team.put(`/tickets/candidates/${client.id}/travel`, { departureDate: addDaysStr(today, 30) });
    expect((await travel(team, client.id)).body.alerts).toEqual([]);
  });
  it('later stages get no Next.js alerts; V4 alert needs a departure within 14 days and no arrival (travel record or tracker)', async () => {
    const arrived = await cand('Arrived', { flightDate: new Date(addDaysStr(today, 1)) });
    expect((await travel(team, arrived.id)).body.alerts).toEqual(['no-arrival']);
    await team.put(`/tickets/candidates/${arrived.id}/travel`, { arrivalDate: addDaysStr(today, 1) });
    expect((await travel(team, arrived.id)).body.alerts).toEqual([]);
    const viaTracker = await cand('Joined', { flightDate: new Date(addDaysStr(today, 14)) });
    expect((await travel(team, viaTracker.id)).body.alerts).toEqual(['no-arrival']);
    await prisma.candidateProcess.update({ where: { candidateId: viaTracker.id }, data: { arrivalDate: new Date(addDaysStr(today, 14)) } });
    expect((await travel(team, viaTracker.id)).body.alerts).toEqual([]);
    const far = await cand('Joined', { flightDate: new Date(addDaysStr(today, 15)) });
    expect((await travel(team, far.id)).body.alerts).toEqual([]);
  });
});

describe('board, filters, export, summary', () => {
  let a: any, b: any, other: any, otherCompany: any;
  beforeAll(async () => {
    a = await cand('Visa Printed'); b = await cand('Arrived');
    await team.put(`/tickets/candidates/${a.id}/travel`, { ticketBy: 'Agency', pnr: `PNR${uid()}`.slice(0, 10), flightNo: 'QR 999', departureDate: addDaysStr(today, 4), driverName: 'X', driverPhone: '2' });
    await team.put(`/tickets/candidates/${b.id}/travel`, { ticketBy: 'Client', departureDate: addDaysStr(today, -10), arrivalDate: addDaysStr(today, -9), step: 'Arrival Notice' });
    otherCompany = (await admin.post('/companies', { name: `${T} Other Co`, city: 'Doha' })).body;
    const o2 = (await admin.post('/orders', { clientId: otherCompany.id, trade: 'Cook', qty: 1, country: 'Nepal' })).body;
    other = (await admin.post('/candidates', { orderId: o2.id, name: `${T} other`, passport: `P${uid()}`, country: 'Nepal' })).body;
    await prisma.candidate.update({ where: { id: other.id }, data: { status: 'Visa Printed' } });
  });

  it('lists candidates from Visa Printed onward with their records; company / order / step / search filters', async () => {
    const all = await board(`clientId=${company.id}`);
    const codes = all.items.map((x: any) => x.code);
    expect(codes).toEqual(expect.arrayContaining([a.code, b.code])); expect(codes).not.toContain(other.code);
    expect(all.counts.all).toBe(all.total);
    expect((await board(`orderId=${order.id}&q=QR 999`)).items.map((x: any) => x.code)).toEqual([a.code]);
    const pnr = (await prisma.travelRecord.findUniqueOrThrow({ where: { candidateId: a.id } })).pnr;
    expect((await board(`q=${pnr}`)).items.map((x: any) => x.code)).toEqual([a.code]);
    const step = await board(`clientId=${company.id}&step=Arrival Notice`);
    expect(step.items.map((x: any) => x.code)).toContain(b.code); expect(step.items.map((x: any) => x.code)).not.toContain(a.code);
    expect((await board(`clientId=${otherCompany.id}&step=NONE`)).items.map((x: any) => x.code)).toEqual([other.code]);
    expect((await team.get('/tickets?step=Booked')).status).toBe(400);
  });

  it('views: upcoming departures (14 days), arrivals, missing details, date range; paging', async () => {
    const dep = await board(`clientId=${company.id}&view=departures`);
    expect(dep.items.map((x: any) => x.code)).toContain(a.code); expect(dep.items.map((x: any) => x.code)).not.toContain(b.code);
    expect(dep.departureWindow).toEqual({ from: today, to: addDaysStr(today, 14) });
    const arr = await board(`clientId=${company.id}&view=arrivals`);
    expect(arr.items.map((x: any) => x.code)).toContain(b.code); expect(arr.items.map((x: any) => x.code)).not.toContain(a.code);
    const miss = await board(`clientId=${otherCompany.id}&view=missing`);
    expect(miss.items[0].alerts).toEqual(['ticket-responsibility', 'driver']);
    expect((await board(`clientId=${otherCompany.id}&view=missing&alert=ticket-request`)).total).toBe(0);
    const range = await board(`clientId=${company.id}&from=${addDaysStr(today, -11)}&to=${addDaysStr(today, -9)}`);
    expect(range.items.map((x: any) => x.code)).toEqual([b.code]);
    const p1 = await team.get(`/tickets?clientId=${company.id}&pageSize=1&page=2`);
    expect(p1.body.items.length).toBe(1); expect(p1.body.page).toBe(2); expect(p1.body.total).toBeGreaterThan(2);
  });

  it('CSV export with all V4 travel fields', async () => {
    const r = await team.get(`/tickets?clientId=${company.id}&view=departures&format=csv`);
    expect(r.status).toBe(200); expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.text).toContain('"Airline","Flight no","Flight details","PNR","Route","Flight / departure date","Arrival date"');
    expect(r.text).toContain(a.code); expect(r.text).toContain('QR 999'); expect(r.text).not.toContain(b.code);
  });

  it('eligible lookup lists travel-stage candidates without a record', async () => {
    const r = (await team.get(`/tickets/eligible?q=${encodeURIComponent(T)}`)).body.map((x: any) => x.code);
    expect(r).toContain(other.code); expect(r).not.toContain(a.code);
  });

  it('summary for the dashboard (no money fields)', async () => {
    const s = (await team.get('/tickets/summary')).body;
    expect(s.departuresNext14).toBeGreaterThanOrEqual(1); expect(s.missingDetails).toBeGreaterThanOrEqual(1); expect(s.records).toBeGreaterThanOrEqual(2);
    expect(s.alerts.map((x: any) => x.id)).toEqual(['ticket-responsibility', 'ticket-request', 'ticket-date', 'driver', 'no-arrival']);
    expect(Object.keys(s.byStep)).toEqual(['Pending', 'Request Booking', 'Flight Details Shared', 'Arrival Notice']);
    expect(JSON.stringify(s)).not.toMatch(/cost|amount|fee/i);
    const before = s.departuresNext14;
    const extra = await cand('Visa Printed');
    await team.put(`/tickets/candidates/${extra.id}/travel`, { departureDate: today });
    const s2 = (await team.get('/tickets/summary')).body;
    expect(s2.departuresNext14).toBeGreaterThanOrEqual(before + 1); expect(s2.departuresToday).toBeGreaterThanOrEqual(1);
  });

  it('meta lists the Next.js steps and ticket-by values', async () => {
    const m = (await team.get('/tickets/meta')).body;
    expect(m.steps).toEqual(['Pending', 'Request Booking', 'Flight Details Shared', 'Arrival Notice']);
    expect(m.ticketBy).toEqual(['Client', 'Agency']);
    expect(m.travelStages).toEqual(['Visa Printed', 'Deployment Ready', 'Arrived', 'Joined', 'Warranty']);
  });
});

describe('ticket copy (candidate document TICKET), workspace isolation, CRM refusal', () => {
  it('upload v1 → replace v2, visible on the travel panel; CRM cannot open the file', async () => {
    const c = await cand('Visa Printed');
    const up = () => team.agent.post(`/api/erp/candidates/${c.id}/documents`).set('Authorization', `Bearer ${team.token}`).field('category', 'TICKET').attach('file', pdf(), 'e-ticket.pdf');
    expect((await up()).body.version).toBe(1);
    expect((await up()).body.version).toBe(2);
    const docs = (await travel(team, c.id)).body.ticketDocuments;
    expect(docs.map((d: any) => [d.version, d.isCurrent])).toEqual([[2, true], [1, false]]);
    const fileId = docs[0].file.id;
    expect((await team.agent.get(`/api/erp/files/${fileId}`).set('Authorization', `Bearer ${team.token}`)).status).toBe(200);
    expect((await crm.agent.get(`/api/crm/files/${fileId}`).set('Authorization', `Bearer ${crm.token}`)).status).toBe(403);
  });
  it('another workspace cannot see or change the record', async () => {
    const c = await cand('Visa Printed');
    await team.put(`/tickets/candidates/${c.id}/travel`, { pnr: 'WS1' });
    const live = { 'X-Workspace': 'live' };
    expect((await md.get(`/tickets/candidates/${c.id}/travel`, live)).status).toBe(404);
    const r = await md.agent.put(`/api/erp/tickets/candidates/${c.id}/travel`).set('Authorization', `Bearer ${md.token}`).set('X-Workspace', 'live').send({ pnr: 'HACK' });
    expect(r.status).toBe(404);
    expect((await prisma.travelRecord.findUniqueOrThrow({ where: { candidateId: c.id } })).pnr).toBe('WS1');
    expect((await md.get(`/tickets?q=${encodeURIComponent(c.code)}`, live)).body.items.map((x: any) => x.id)).not.toContain(c.id);
  });
  it('CRM tokens cannot use the tickets API', async () => {
    expect((await crm.agent.get('/api/erp/tickets').set('Authorization', `Bearer ${crm.token}`)).status).toBe(401);
  });
});
