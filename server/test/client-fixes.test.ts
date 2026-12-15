import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { localDate, addDaysStr } from '../src/lib/dates';
import { makeUser, login, uid, PASSWORD } from './helpers';

/**
 * Fixes from the requirement audit of 14 Dec 2026:
 *  1. back-dated CRM visits do not overwrite the company status · 2. visits CSV follow-up time in Qatar time
 *  3. tickets move the nine-step tracker and stage · 4. agency balances + reports · 5. search / sort / paging on more lists
 * (the refund-approval rule is covered in domestic.test.ts)
 */
const T = `T-fix-${uid()}`;
const today = localDate();
let exec1: any, exec2: any, crmAdmin: any, admin: any, team: any, md: any;
let company: any, order: any;

beforeAll(async () => {
  const [e1, e2, ca, ra, rt, m] = await Promise.all([makeUser('mkt_exec'), makeUser('mkt_exec'), makeUser('mkt_admin'), makeUser('rec_admin'), makeUser('rec_team'), makeUser('md')]);
  [exec1, exec2, crmAdmin, admin, team, md] = await Promise.all([login('crm', e1.username!), login('crm', e2.username!), login('crm', ca.username!), login('erp', ra.username!), login('erp', rt.username!), login('erp', m.username!)]);
  company = (await admin.post('/companies', { name: `${T} Co`, city: 'Doha' })).body;
  order = (await admin.post('/orders', { clientId: company.id, trade: 'Mason', qty: 5, country: 'Nepal', ratePerHead: 1000, revenueTrigger: 'ARRIVED' })).body;
  expect(order.id).toBeTruthy();
});
afterAll(async () => { await prisma.$disconnect(); });

describe('CRM: company status follows the latest visit', () => {
  it('a back-dated visit does not overwrite a newer outcome; a newer one does', async () => {
    const ci = await exec1.post('/visits/check-in', { company: { name: `${T} Status ${uid()}`, city: 'Doha' } });
    expect(ci.status).toBe(201);
    const co = await exec1.post(`/visits/${ci.body.id}/check-out`, { outcome: 'Requirement Received', followUp: { type: 'WEEK_1', note: 'Send CVs' } });
    expect(co.status).toBe(200);
    const clientId = ci.body.clientId ?? co.body.clientId;
    const status = async () => (await prisma.client.findUniqueOrThrow({ where: { id: clientId } })).crmStatus;
    expect(await status()).toBe('Requirement Received');
    const old = await exec2.post('/visits', { clientId, visitDate: addDaysStr(today, -1), checkInTime: '09:00', checkOutTime: '10:00', outcome: 'Interested' });
    expect(old.status).toBe(201);
    expect(await status()).toBe('Requirement Received'); // older visit: status kept
    // visits CSV: the "Next follow-up" column is in Qatar time (10:00), like every other time column
    const csv = (await crmAdmin.get(`/visits?format=csv&q=${encodeURIComponent(`${T} Status`)}`)).text;
    const row = csv.split('\n').find((l: string) => l.replace(/^\uFEFF?"?/, '').startsWith(`${ci.body.id},`) || l.replace(/^\uFEFF?"?/, '').startsWith(`${ci.body.id}"`));
    expect(row, csv.slice(0, 400)).toBeTruthy();
    expect(row).toContain(`${addDaysStr(today, 7)} 10:00`);
    expect(row).not.toContain(`${addDaysStr(today, 7)} 07:00`);
    const edit = await exec1.put(`/visits/${ci.body.id}`, { outcome: 'Not Interested' });
    expect(edit.status).toBe(200);
    expect(await status()).toBe('Not Interested'); // correcting the latest visit still updates it
  });
});

describe('tickets move the nine-step tracker and the candidate stage forward', () => {
  const cand = async () => {
    const c = await admin.post('/candidates', { orderId: order.id, name: `${T} ${uid()}`, passport: `P${uid()}`, country: 'Nepal' });
    expect(c.status).toBe(201);
    await prisma.candidate.update({ where: { id: c.body.id }, data: { status: 'Visa Printed' } });
    return c.body;
  };
  const state = (id: number) => prisma.candidate.findUniqueOrThrow({ where: { id }, include: { process: true } });

  it('flight details shared → ticket done + Deployment Ready; arrival recorded → arrival done + Arrived', async () => {
    const c = await cand();
    const dep = addDaysStr(today, -2);
    const s = await team.put(`/tickets/candidates/${c.id}/travel`, { ticketBy: 'Agency', step: 'Flight Details Shared', departureDate: dep, flight: 'QR 641' });
    expect([200, 201]).toContain(s.status);
    expect(s.body.tracker.stage).toBe('Deployment Ready');
    let x = await state(c.id);
    expect(x.process?.ticketStatus).toBe('DONE');
    expect(x.process?.ticketDate?.toISOString().slice(0, 10)).toBe(dep);
    expect(x.status).toBe('Deployment Ready');
    const a = await team.put(`/tickets/candidates/${c.id}/travel`, { arrivalDate: today });
    expect(a.status).toBe(200);
    x = await state(c.id);
    expect(x.process?.arrivalStatus).toBe('DONE');
    expect(x.process?.arrivalDate?.toISOString().slice(0, 10)).toBe(today);
    expect(x.status).toBe('Arrived');
    const hist = await prisma.candidateStage.findMany({ where: { candidateId: c.id }, orderBy: { id: 'asc' } });
    expect(hist.map((h) => h.stage)).toEqual(expect.arrayContaining(['Deployment Ready', 'Arrived']));
  });

  it('"Next step" moves the ticket step in progress, then done; it never reopens a DONE step or moves a stage back', async () => {
    const c = await cand();
    expect((await team.post(`/tickets/candidates/${c.id}/travel`, { ticketBy: 'Client' })).status).toBe(201);
    const n1 = await team.post(`/tickets/candidates/${c.id}/travel/advance`, {});
    expect(n1.status).toBe(200);
    expect((await state(c.id)).process?.ticketStatus).toBe('IN_PROGRESS');
    expect((await state(c.id)).status).toBe('Visa Printed');
    await team.post(`/tickets/candidates/${c.id}/travel/advance`, {}); // Flight Details Shared
    await team.post(`/tickets/candidates/${c.id}/travel/advance`, {}); // Arrival Notice
    const x = await state(c.id);
    expect(x.process?.ticketStatus).toBe('DONE');
    expect(x.process?.arrivalStatus).toBe('IN_PROGRESS');
    expect(x.status).toBe('Deployment Ready');
    // a later edit back to an earlier ticket step does not undo the tracker
    await team.put(`/tickets/candidates/${c.id}/travel`, { step: 'Pending' });
    expect((await state(c.id)).process?.ticketStatus).toBe('DONE');
    expect((await state(c.id)).status).toBe('Deployment Ready');
  });
});

describe('agency balances (Agencies screen + report)', () => {
  let agency: any;
  beforeAll(async () => {
    agency = (await admin.post('/agencies', { name: `${T} Agency ${uid()}`, country: 'Nepal' })).body;
    const ao = (await admin.post('/finance/agency-orders', { agencyId: agency.id, orderId: order.id, quantity: 2, feePerHead: 500, otherCharges: 100 })).body;
    expect((await admin.post(`/finance/agency-orders/${ao.id}/payments`, { date: today, amount: 300, account: 'Cash' })).status).toBe(201);
    const ao2 = (await admin.post('/finance/agency-orders', { agencyId: agency.id, quantity: 1, feePerHead: 999, currency: 'USD' })).body;
    expect((await admin.put(`/finance/agency-orders/${ao2.id}`, { agencyId: agency.id, quantity: 1, feePerHead: 999, currency: 'USD', status: 'CANCELLED' })).status).toBeLessThan(500);
  });

  it('the agencies list carries billed / paid / balance per currency, with search, sort and paging', async () => {
    const r = await admin.get(`/agencies?q=${encodeURIComponent(agency.name)}&page=1`);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    const a = r.body.items[0];
    const qar = a.balance.byCurrency.find((c: any) => c.currency === 'QAR');
    expect(qar).toEqual({ currency: 'QAR', total: 1100, paid: 300, balance: 800 });
    // without ?page= the list stays a plain array (dropdowns use it)
    expect(Array.isArray((await admin.get('/agencies')).body)).toBe(true);
    const sorted = (await admin.get('/agencies?sort=-balance')).body;
    expect(sorted.length).toBeGreaterThan(0);
    for (let i = 1; i < sorted.length; i++) {
      const b = (x: any) => x.balance.byCurrency.reduce((s: number, c: any) => s + c.balance, 0);
      expect(b(sorted[i - 1])).toBeGreaterThanOrEqual(b(sorted[i]));
    }
  });

  it('agency balance report: totals per currency, CSV, finance only', async () => {
    const r = await admin.get('/reports/agency-balances');
    expect(r.status).toBe(200);
    const row = r.body.items.find((x: any) => x.id === agency.id);
    expect(row.byCurrency.find((c: any) => c.currency === 'QAR').balance).toBe(800);
    expect(r.body.totals.find((t: any) => t.currency === 'QAR').balance).toBeGreaterThanOrEqual(800);
    const csv = await admin.get('/reports/agency-balances?format=csv');
    expect(csv.text).toContain('Balance due');
    expect(csv.text).toContain(agency.name);
    expect((await team.get('/reports/agency-balances')).status).toBe(403);
    expect((await team.get('/reports/revenue-cost')).status).toBe(403);
  });
});

describe('reports: candidate pipeline and revenue versus cost', () => {
  it('pipeline counts every candidate by stage, step, country and order', async () => {
    const r = await team.get(`/reports/pipeline?orderId=${order.id}`);
    expect(r.status).toBe(200);
    const total = await prisma.candidate.count({ where: { orderId: order.id } });
    expect(r.body.total).toBe(total);
    expect(r.body.byStage.reduce((s: number, x: any) => s + x.count, 0)).toBe(total);
    expect(r.body.byOrder[0].code).toBe(order.code);
    expect((await team.get('/reports/pipeline?format=csv')).text).toContain('Stage');
  });

  it('revenue vs cost: margin per month, per order and per company; totals match the monthly tracker', async () => {
    const year = Number(today.slice(0, 4));
    const r = await md.get(`/reports/revenue-cost?year=${year}`);
    expect(r.status).toBe(200);
    const monthly = (await md.get(`/finance/monthly?year=${year}`)).body;
    expect(r.body.total.revenue).toBe(monthly.totals.revenueEarned);
    expect(r.body.total.cost).toBe(monthly.totals.totalCost);
    expect(r.body.total.margin).toBeCloseTo(monthly.totals.revenueEarned - monthly.totals.totalCost, 2);
    const o = r.body.byOrder.find((x: any) => x.orderId === order.id);
    expect(o).toBeTruthy();
    expect(o.revenue).toBe(1000); // one candidate arrived above (ARRIVED trigger × 1000)
    expect(o.cost).toBe(300);     // the agency payment linked to the order
    expect(o.margin).toBe(700);
    expect(o.marginPct).toBe(70);
    expect(r.body.byCompany.find((c: any) => c.clientId === company.id).margin).toBe(700);
    // every cost is either on an order or on the "not linked" line
    const orderCost = r.body.byOrder.reduce((s: number, x: any) => s + x.cost, 0);
    expect(orderCost + r.body.unlinked.cost).toBeCloseTo(r.body.total.cost, 2);
    expect((await md.get(`/reports/revenue-cost?year=${year}&format=csv`)).text).toContain('Margin %');
  });
});

describe('search, sort and paging on the remaining lists', () => {
  it('interviews: ?q= filters and ?page= pages', async () => {
    const mine = await admin.post('/interviews', { orderId: order.id, type: 'ONLINE', date: today, platform: 'Zoom', interviewer: `${T} Interviewer` });
    expect(mine.status).toBe(201);
    const r = await team.get(`/interviews?q=${encodeURIComponent(`${T} Interviewer`)}&page=1`);
    expect(r.status).toBe(200);
    expect(r.body.total).toBe(1);
    expect(r.body.items[0].id).toBe(mine.body.id);
    expect((await team.get('/interviews?q=zzzz-no-match-zzzz&page=1')).body.total).toBe(0);
    expect(Array.isArray((await team.get('/interviews')).body)).toBe(true); // unchanged without ?page=
  });

  it('CV submissions, agency orders and expenses accept ?q= and ?page=', async () => {
    const s = await team.get(`/cv/submissions?q=${encodeURIComponent(order.code)}&page=1`);
    expect(s.status).toBe(200); expect(s.body).toHaveProperty('total');
    const ao = await admin.get(`/finance/agency-orders?q=${encodeURIComponent(T)}&page=1&pageSize=1`);
    expect(ao.status).toBe(200); expect(ao.body.items).toHaveLength(1); expect(ao.body.total).toBeGreaterThanOrEqual(2);
    const e = await admin.post('/finance/expenses', { date: today, amount: 75, account: 'Cash', category: 'Partner commission', party: `${T} Party` });
    expect(e.status).toBe(201);
    const ex = await admin.get(`/finance/expenses?month=${today.slice(0, 7)}&q=${encodeURIComponent(`${T} Party`)}&page=1`);
    expect(ex.body.total).toBe(1); expect(ex.body.totalAmount).toBe(75);
    expect(Array.isArray((await admin.get(`/finance/expenses?month=${today.slice(0, 7)}`)).body)).toBe(true);
  });

  it('?sort= orders companies, orders and candidates (asc and desc)', async () => {
    const asc = (await admin.get('/orders?sort=qty&pageSize=200')).body.items.map((o: any) => o.qty);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    const desc = (await admin.get('/orders?sort=-qty&pageSize=200')).body.items.map((o: any) => o.qty);
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
    const names = (await admin.get('/candidates?sort=name&pageSize=200')).body.items.map((c: any) => c.name);
    expect(names.length).toBeGreaterThan(0);
    const cos = (await admin.get('/companies?sort=-name&all=1&pageSize=50')).body.items.map((c: any) => c.name);
    expect(cos.length).toBeGreaterThan(0);
    expect((await admin.get('/companies?sort=nonsense')).status).toBe(200); // unknown field: default order
  });
});

describe('Client review 2: visits record the person met; due follow-ups for the pop-up; dashboard shows results', () => {
  it('check-in saves the person met, the dashboard shows the latest visit, and due follow-ups are listed', async () => {
    const ci = await exec1.post('/visits/check-in', { company: { name: `${T} Met ${uid()}`, city: 'Doha' }, personMet: 'Mr Ahmed', personMetDesignation: 'HR Manager', personMetPhone: '+974 5000 0000' });
    expect(ci.status).toBe(201);
    expect(ci.body).toMatchObject({ personMet: 'Mr Ahmed', personMetDesignation: 'HR Manager', personMetPhone: '+974 5000 0000' });
    const list = await exec1.get(`/visits?q=${encodeURIComponent('Mr Ahmed')}`);
    expect(list.body.items.some((v: any) => v.id === ci.body.id)).toBe(true);
    const co = await exec1.post(`/visits/${ci.body.id}/check-out`, { personMet: 'Mr Ahmed', outcome: 'Interested', followUp: { type: 'DAYS_2', note: 'Call back' } });
    expect(co.status).toBe(200);
    const dash = await crmAdmin.get('/insights/dashboard');
    const mine = dash.body.team.find((e: any) => e.id === exec1.user.id);
    expect(mine.lastVisit).toMatchObject({ id: ci.body.id, personMet: 'Mr Ahmed', outcome: 'Interested' });
    expect(dash.body.latestVisits.some((v: any) => v.id === ci.body.id)).toBe(true);
    // the follow-up is not due yet; make it due and it shows in the pop-up list of its executive only
    const fu = await prisma.followUp.findFirstOrThrow({ where: { visitId: ci.body.id, status: 'PENDING' } });
    expect((await exec1.get('/follow-ups?bucket=due&mine=1')).body.some((f: any) => f.id === fu.id)).toBe(false);
    await prisma.followUp.update({ where: { id: fu.id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    expect((await exec1.get('/follow-ups?bucket=due&mine=1')).body.some((f: any) => f.id === fu.id)).toBe(true);
    expect((await exec2.get('/follow-ups?bucket=due&mine=1')).body.some((f: any) => f.id === fu.id)).toBe(false);
    expect((await crmAdmin.get('/follow-ups?bucket=due&mine=1')).body.some((f: any) => f.id === fu.id)).toBe(false);
  });
  it('company detail lists salary and interview type of each order', async () => {
    const o = await admin.post('/orders', { clientId: company.id, trade: 'Welder', qty: 3, country: 'Nepal', salary: 1800, interviewMode: 'DIRECT' });
    expect(o.status).toBe(201);
    const d = await admin.get(`/companies/${company.id}`);
    expect(d.body.orders.find((x: any) => x.id === o.body.id)).toMatchObject({ interviewMode: 'DIRECT' });
    expect(Number(d.body.orders.find((x: any) => x.id === o.body.id).salary)).toBe(1800);
  });
});

describe('Client review 3: recruitment dashboard and order page', () => {
  it('the dashboard lists the waiting leads from marketing; the order page gives agency billed / paid / balance', async () => {
    const ci = await exec1.post('/visits/check-in', { company: { name: `${T} Lead ${uid()}`, city: 'Doha' }, personMet: 'Mr Lead' });
    const co = await exec1.post(`/visits/${ci.body.id}/check-out`, { outcome: 'Requirement Received', followUp: { type: 'WEEK_1' }, requirements: [{ trade: 'Mason', quantity: 20 }], createLead: true });
    expect(co.status).toBe(200);
    const lead = co.body.leads[0];
    const sent = await exec1.post(`/leads/${lead.id}/send`, {});
    expect([200, 201]).toContain(sent.status);
    const d = await admin.get('/dashboard');
    const item = d.body.leads.items.find((l: any) => l.id === lead.id);
    expect(item).toMatchObject({ code: lead.code, transferStatus: 'PENDING' });
    expect(item.requirements[0]).toMatchObject({ trade: 'Mason', quantity: 20 });
    const ag = (await admin.post('/agencies', { name: `${T} Agency ${uid()}`, country: 'Nepal' })).body;
    const ao = await admin.post('/finance/agency-orders', { agencyId: ag.id, orderId: order.id, quantity: 2, feePerHead: 500, currency: 'QAR', date: today });
    expect(ao.status).toBe(201);
    const pay = await admin.post(`/finance/agency-orders/${ao.body.id}/payments`, { amount: 300, date: today, account: 'Cash' });
    expect([200, 201]).toContain(pay.status);
    const o = await admin.get(`/orders/${order.id}`);
    expect(o.body.agencyOrders.find((a: any) => a.id === ao.body.id)).toMatchObject({ total: 1000, paid: 300, balance: 700 });
    expect(o.body.agencyOrders[0].payments).toBeUndefined();
    expect((await team.get(`/orders/${order.id}`)).body.agencyOrders).toBeUndefined();
  });
});

describe('Client review 4: interview completes when every candidate has a result', () => {
  it('stays Scheduled while a result is pending, then becomes Completed', async () => {
    const a = (await admin.post('/candidates', { orderId: order.id, name: `${T} ${uid()}`, passport: `P${uid()}`, country: 'Nepal' })).body;
    const b = (await admin.post('/candidates', { orderId: order.id, name: `${T} ${uid()}`, passport: `P${uid()}`, country: 'Nepal' })).body;
    const iv = (await admin.post('/interviews', { orderId: order.id, type: 'ONLINE', platform: 'Zoom', date: today })).body;
    const added = (await admin.post(`/interviews/${iv.id}/candidates`, { candidateIds: [a.id, b.id] })).body;
    const ea = added.entries.find((e: any) => e.candidateId === a.id), eb = added.entries.find((e: any) => e.candidateId === b.id);
    const r1 = await admin.put(`/interviews/${iv.id}/entries/${ea.id}`, { attended: 'Yes', decision: 'Selected' });
    expect(r1.body.status).toBe('Scheduled');
    const r2 = await admin.put(`/interviews/${iv.id}/entries/${eb.id}`, { attended: 'Yes', decision: 'Rejected' });
    expect(r2.body.status).toBe('Completed');
  });
});

describe('Client review 5: pasted login details', () => {
  it('signs in when the username or password was pasted with spaces or invisible marks around it', async () => {
    const u = await makeUser('mkt_exec');
    await expect(login('crm', ` ${u.username} `, ` ${PASSWORD}\u200e `)).resolves.toBeTruthy();
    await expect(login('crm', u.username!, `\u202a${PASSWORD}\u202c`)).resolves.toBeTruthy();
    await expect(login('crm', u.username!, `${PASSWORD}x`)).rejects.toThrow(/401/);
    await expect(login('crm', u.username!, '   ')).rejects.toThrow(/401/);
  });
});

describe('Client review 6: one new order with several trades', () => {
  it('creates one order per trade in one go, with the same terms; bad lines create nothing', async () => {
    const before = await prisma.order.count({ where: { clientId: company.id } });
    const r = await admin.post('/orders', { clientId: company.id, country: 'Bangladesh', salary: 1000, interviewMode: 'CV_ONLY', lines: [{ trade: 'Mason', qty: 25 }, { trade: 'Steel Fixer', qty: 25 }, { trade: 'Labour', qty: 100 }] });
    expect(r.status).toBe(201);
    expect(r.body.orders.map((o: any) => `${o.qty} ${o.trade}`)).toEqual(['25 Mason', '25 Steel Fixer', '100 Labour']);
    expect(r.body.orders.every((o: any) => o.country === 'Bangladesh' && Number(o.salary) === 1000 && o.interviewMode === 'CV_ONLY')).toBe(true);
    expect(await prisma.order.count({ where: { clientId: company.id } })).toBe(before + 3);
    const bad = await admin.post('/orders', { clientId: company.id, country: 'Nepal', lines: [{ trade: 'Mason', qty: 5 }, { trade: '', qty: 0 }] });
    expect(bad.status).toBe(400);
    expect(await prisma.order.count({ where: { clientId: company.id } })).toBe(before + 3);
    const single = await admin.post('/orders', { clientId: company.id, trade: 'Helper', qty: 4, country: 'Nepal' });
    expect(single.status).toBe(201); expect(single.body.orders).toBeUndefined();
  });
});
