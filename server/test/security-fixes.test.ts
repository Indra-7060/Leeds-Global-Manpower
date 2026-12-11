import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { prisma, Prisma } from '../src/db';
import { logUnexpected } from '../src/lib/errorHandler';
import { makeUser, login, uid, PASSWORD } from './helpers';

/** Security / integrity fixes: data exposure between executives, money hiding, race-safe money and conversion flows, input validation. */
const ws = 'demo';
let crmAdmin: any, crmExec: any, crmExec2: any, erpAdmin: any, erpTeam: any;
let execUser: any, exec2User: any, teamUser: any;

beforeAll(async () => {
  const [ma, me, me2, ra, rt] = await Promise.all([makeUser('mkt_admin'), makeUser('mkt_exec'), makeUser('mkt_exec'), makeUser('rec_admin'), makeUser('rec_team')]);
  execUser = me; exec2User = me2; teamUser = rt;
  crmAdmin = await login('crm', ma.username!); crmExec = await login('crm', me.username!); crmExec2 = await login('crm', me2.username!);
  erpAdmin = await login('erp', ra.username!); erpTeam = await login('erp', rt.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

async function newOrder(s: any, extra: Record<string, unknown> = {}) {
  const c = await s.post('/companies', { name: `SF Co ${uid()}`, city: 'Doha' }); expect(c.status).toBe(201);
  const o = await s.post('/orders', { clientId: c.body.id, trade: 'Mason', qty: 3, country: 'Nepal', ...extra }); expect(o.status).toBe(201);
  return { company: c.body, order: o.body };
}
async function newAgency(workspace = ws) {
  const n = `SF Agency ${uid()}`;
  return prisma.agency.create({ data: { workspace, name: n, nameKey: n.toLowerCase(), country: 'Nepal' } });
}
/** exec checks in at a new company and checks out with a full report; returns { visit, company }. */
async function visitWithReport(s: any, extra: Record<string, unknown> = {}) {
  const ci = await s.post('/visits/check-in', { company: { name: `SF Visit Co ${uid()}`, city: 'Doha' }, purpose: 'Introduction / First visit', lat: 25.28, lng: 51.52 });
  expect(ci.status).toBe(201);
  const co = await s.post(`/visits/${ci.body.id}/check-out`, {
    personMet: 'Mr Secret', personMetPhone: '+974 5000 1111', personMetEmail: 'secret@example.com', discussion: 'Confidential pricing talk', notes: 'Private note',
    outcome: 'Interested', followUp: { type: 'DAYS_2', note: 'Call about the private quote' }, lat: 25.29, lng: 51.53, ...extra,
  });
  expect(co.status).toBe(200);
  return { visit: co.body, companyId: ci.body.clientId };
}

describe('1 · CRM company detail hides other executives’ visit reports and follow-ups', () => {
  let companyId: number;
  beforeAll(async () => { ({ companyId } = await visitWithReport(crmExec)); });
  it('another executive sees only a summary of the visit and follow-up', async () => {
    const r = await crmExec2.get(`/companies/${companyId}`);
    expect(r.status).toBe(200);
    const v = r.body.visits[0];
    expect(v).toMatchObject({ outcome: 'Interested', personMet: 'Mr Secret', user: { id: execUser.id } });
    for (const k of ['discussion', 'personMetPhone', 'personMetEmail', 'checkInLat', 'checkInLng', 'checkOutLat', 'checkOutLng', 'notes', 'followUpRemarks']) expect(v).not.toHaveProperty(k);
    const f = r.body.followUps[0];
    expect(f).toMatchObject({ status: 'PENDING', scheduleType: 'DAYS_2', assignedTo: { name: execUser.name } });
    expect(f).not.toHaveProperty('note'); expect(f).not.toHaveProperty('outcome');
    expect(JSON.stringify(r.body)).not.toMatch(/Confidential pricing|5000 1111|private quote/);
  });
  it('the executive who visited and CRM admins still see everything', async () => {
    for (const s of [crmExec, crmAdmin]) {
      const r = await s.get(`/companies/${companyId}`);
      expect(r.body.visits[0]).toMatchObject({ discussion: 'Confidential pricing talk', personMetPhone: '+974 5000 1111' });
      expect(r.body.followUps[0].note).toBe('Call about the private quote');
    }
  });
});

describe('2/3 · agency orders: race-safe payments and safe edits', () => {
  let ao: any;
  beforeAll(async () => {
    const ag = await newAgency();
    ao = (await erpAdmin.post('/finance/agency-orders', { agencyId: ag.id, quantity: 2, feePerHead: 500 })).body; // total 1000
  });
  it('two payments of the full balance at the same moment: only one is accepted', async () => {
    const pay = () => erpAdmin.post(`/finance/agency-orders/${ao.id}/payments`, { date: '2033-01-05', amount: 1000, account: 'Cash' });
    const res = await Promise.all([pay(), pay(), pay()]);
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status === 400).every((r) => /more than the balance/.test(r.body.error.message))).toBe(true);
    const a = (await erpAdmin.get(`/finance/agency-orders/${ao.id}`)).body;
    expect(a.paid).toBe(1000); expect(a.status).toBe('PAID');
  });
  it('edits cannot bring the total below what was paid, nor cancel an order with payments', async () => {
    const low = await erpAdmin.put(`/finance/agency-orders/${ao.id}`, { quantity: 1 });
    expect(low.status).toBe(400); expect(low.body.error.message).toMatch(/less than the amount already paid/);
    const cancel = await erpAdmin.put(`/finance/agency-orders/${ao.id}`, { status: 'CANCELLED' });
    expect(cancel.status).toBe(409);
    expect((await prisma.agencyOrder.findUniqueOrThrow({ where: { id: ao.id } })).quantity).toBe(2);
  });
  it('an edit is audited with before → after values', async () => {
    expect((await erpAdmin.put(`/finance/agency-orders/${ao.id}`, { quantity: 3, notes: 'extra worker' })).status).toBe(200);
    const log = await prisma.activityLog.findFirstOrThrow({ where: { action: 'AGENCY_ORDER_UPDATED', entityId: String(ao.id) }, orderBy: { id: 'desc' } });
    expect(log.text).toContain('quantity: 2 → 3');
    expect(log.text).toContain('notes: — → extra worker');
  });
  it('cancelling the same payment twice at once: one succeeds, status recomputed from live payments', async () => {
    const pay = (await prisma.financeEntry.findFirstOrThrow({ where: { agencyOrderId: ao.id, status: { not: 'CANCELLED' } } }));
    const res = await Promise.all([erpAdmin.post(`/finance/payments/${pay.id}/cancel`, { reason: 'dup' }), erpAdmin.post(`/finance/payments/${pay.id}/cancel`, { reason: 'dup' })]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const a = (await erpAdmin.get(`/finance/agency-orders/${ao.id}`)).body;
    expect(a.paid).toBe(0); expect(a.status).toBe('OPEN');
    expect((await erpAdmin.put(`/finance/agency-orders/${ao.id}`, { status: 'CANCELLED' })).status).toBe(200); // no live payments now
  });
});

describe('4 · interview money stays with finance users', () => {
  it('order detail and interview update do not return travel cost / other expenses to the recruitment team', async () => {
    const { order } = await newOrder(erpAdmin);
    const i = (await erpAdmin.post('/interviews', { orderId: order.id, type: 'DIRECT', city: 'Kathmandu', travelCost: 1500, otherExpenses: 200 })).body;
    expect(i.travelCost).toBe(1500);
    const o = (await erpTeam.get(`/orders/${order.id}`)).body;
    expect(o.interviewsV2[0]).not.toHaveProperty('travelCost'); expect(o.interviewsV2[0]).not.toHaveProperty('otherExpenses');
    expect((await erpAdmin.get(`/orders/${order.id}`)).body.interviewsV2[0].travelCost).toBe(1500);
    const u = await erpTeam.put(`/interviews/${i.id}`, { venue: 'Hotel', travelCost: 1 });
    expect(u.status).toBe(200);
    expect(u.body).not.toHaveProperty('travelCost'); expect(u.body).not.toHaveProperty('otherExpenses');
    expect(Number((await prisma.interview.findUniqueOrThrow({ where: { id: i.id } })).travelCost)).toBe(1500);
  });
});

describe('5 · lead conversion: money fields and retry race', () => {
  async function pendingLead(trade = 'Cleaner') {
    const { companyId } = await visitWithReport(crmExec);
    const lead = (await crmExec.post('/leads', { clientId: companyId, requirements: [{ trade, quantity: 2 }] })).body;
    expect((await crmExec.post(`/leads/${lead.id}/send`)).status).toBe(200);
    return lead;
  }
  it('the recruitment team cannot set the rate per head and gets no money fields or client contact details back', async () => {
    const lead = await pendingLead();
    const r = await erpTeam.post(`/leads/${lead.id}/convert`, { orders: [{ requirementId: lead.requirements[0].id, trade: 'Cleaner', qty: 2, country: 'Nepal', ratePerHead: 999 }] });
    expect(r.status).toBe(201);
    expect(r.body.orders[0]).not.toHaveProperty('ratePerHead');
    expect(Object.keys(r.body.client).sort()).toEqual(['id', 'isRecruitmentClient', 'name', 'stage']);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: r.body.orders[0].id } })).ratePerHead).toBeNull();
  });
  it('finance users can still set the rate per head', async () => {
    const lead = await pendingLead();
    const r = await erpAdmin.post(`/leads/${lead.id}/convert`, { orders: [{ requirementId: lead.requirements[0].id, trade: 'Cleaner', qty: 2, country: 'Nepal', ratePerHead: 750 }] });
    expect(r.status).toBe(201); expect(r.body.orders[0].ratePerHead).toBe(750);
  });
  it('parallel retries after a failed attempt create the orders only once', async () => {
    const lead = await pendingLead('Driver');
    await prisma.lead.update({ where: { id: lead.id }, data: { transferStatus: 'FAILED', lastError: 'simulated' } });
    await prisma.leadConversion.create({ data: { leadId: lead.id, clientId: lead.clientId, status: 'FAILED', error: 'simulated' } });
    const body = { orders: [{ trade: 'Driver', qty: 2, country: 'India' }] }; // no requirement link: only the claim can stop duplicates
    const res = await Promise.all([1, 2, 3].map(() => erpAdmin.post(`/leads/${lead.id}/retry`, body)));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status === 409)).toHaveLength(2);
    expect(await prisma.order.count({ where: { leadId: lead.id } })).toBe(1);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).transferStatus).toBe('TRANSFERRED');
  });
});

describe('6 · dashboard recent activity', () => {
  it('shows only ERP rows and keeps finance rows from users without finance access', async () => {
    const ag = await newAgency();
    const ao = (await erpAdmin.post('/finance/agency-orders', { agencyId: ag.id, quantity: 1, feePerHead: 10 })).body;
    const team = (await erpTeam.get('/dashboard')).body.recent;
    expect(team.every((l: any) => l.app === 'ERP')).toBe(true);
    expect(team.some((l: any) => l.text.includes(ao.code))).toBe(false);
    expect((await erpAdmin.get('/dashboard')).body.recent.some((l: any) => l.text.includes(ao.code))).toBe(true);
  });
});

describe('7 · visa quotas', () => {
  it('the order must belong to the quota’s company and used cannot exceed quantity', async () => {
    const a = await newOrder(erpAdmin); const b = await newOrder(erpAdmin);
    expect((await erpAdmin.post(`/companies/${a.company.id}/visa-quotas`, { orderId: b.order.id, quantity: 5 })).status).toBe(400);
    expect((await erpAdmin.post(`/companies/${a.company.id}/visa-quotas`, { quantity: 5, used: 6 })).status).toBe(400);
    const q = await erpAdmin.post(`/companies/${a.company.id}/visa-quotas`, { orderId: a.order.id, quantity: 5, used: 2 });
    expect(q.status).toBe(201);
    expect((await erpAdmin.put(`/companies/visa-quotas/${q.body.id}`, { orderId: b.order.id })).status).toBe(400);
    expect((await erpAdmin.put(`/companies/visa-quotas/${q.body.id}`, { used: 6 })).status).toBe(400);
    expect((await erpAdmin.put(`/companies/visa-quotas/${q.body.id}`, { quantity: 1 })).status).toBe(400);
    expect((await erpAdmin.put(`/companies/visa-quotas/${q.body.id}`, { used: 5 })).status).toBe(200);
  });
});

describe('8 · order agency must be in the workspace', () => {
  it('unknown or foreign agencies are refused (404) and never written', async () => {
    const foreign = await newAgency('live');
    const c = (await erpAdmin.post('/companies', { name: `SF Ag Co ${uid()}` })).body;
    for (const agencyId of [foreign.id, 999999999]) expect((await erpAdmin.post('/orders', { clientId: c.id, trade: 'Cook', qty: 1, country: 'Nepal', agencyId })).status).toBe(404);
    const { order } = await newOrder(erpAdmin);
    expect((await erpAdmin.put(`/orders/${order.id}`, { agencyId: foreign.id })).status).toBe(404);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: order.id } })).agencyId).toBeNull();
  });
});

describe('9 · order delete guards', () => {
  it('refuses an order with linked records and says what is linked; clean orders are still deleted', async () => {
    const { order } = await newOrder(erpAdmin);
    await erpAdmin.post('/interviews', { orderId: order.id, type: 'ONLINE', platform: 'Zoom' });
    const r = await erpAdmin.del(`/orders/${order.id}`);
    expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/1 interviews/);
    const clean = await newOrder(erpAdmin);
    expect((await erpAdmin.del(`/orders/${clean.order.id}`)).status).toBe(200);
  });
});

describe('10 · CRM contacts and company details from a visit', () => {
  it('only the assigned / creating executive or an admin can change contacts; changes are audited', async () => {
    const c = (await crmExec.post('/companies', { name: `SF Contacts ${uid()}` })).body;
    expect((await crmExec2.post(`/companies/${c.id}/contacts`, { name: 'Intruder' })).status).toBe(403);
    const ct = await crmExec.post(`/companies/${c.id}/contacts`, { name: 'Ahmed', phone: '+974 1' });
    expect(ct.status).toBe(201);
    expect((await crmExec2.put(`/companies/${c.id}/contacts/${ct.body.id}`, { phone: '+974 2' })).status).toBe(403);
    expect((await crmAdmin.put(`/companies/${c.id}/contacts/${ct.body.id}`, { phone: '+974 2' })).status).toBe(200);
    const logs = await prisma.activityLog.findMany({ where: { entity: 'clients', entityId: String(c.id), action: { in: ['CONTACT_ADDED', 'CONTACT_UPDATED'] } }, orderBy: { id: 'asc' } });
    expect(logs.map((l) => l.action)).toEqual(['CONTACT_ADDED', 'CONTACT_UPDATED']);
    expect(logs[1].text).toContain('phone: +974 1 → +974 2');
  });
  it('company details changed by a visit report are audited (behaviour unchanged)', async () => {
    const { companyId } = await visitWithReport(crmExec, { companyDetails: { city: 'Lusail', phone: '+974 4444' } });
    expect((await prisma.client.findUniqueOrThrow({ where: { id: companyId } })).city).toBe('Lusail');
    const log = await prisma.activityLog.findFirstOrThrow({ where: { action: 'COMPANY_UPDATED', entityId: String(companyId) } });
    expect(log.text).toContain('city: Doha → Lusail');
  });
});

describe('11 · visits: double submission', () => {
  it('two check-outs at once create one lead and one follow-up set', async () => {
    const s = await login('crm', (await makeUser('mkt_exec')).username!);
    const ci = (await s.post('/visits/check-in', { company: { name: `SF Double ${uid()}` } })).body;
    const body = { outcome: 'Interested', followUp: { type: 'DAYS_2' }, createLead: true, requirements: [{ trade: 'Cook', quantity: 2 }] };
    const res = await Promise.all([s.post(`/visits/${ci.id}/check-out`, body), s.post(`/visits/${ci.id}/check-out`, body)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.lead.count({ where: { visitId: ci.id } })).toBe(1);
    expect(await prisma.followUp.count({ where: { visitId: ci.id } })).toBe(1);
  });
  it('two report updates at once never create two leads', async () => {
    const s = await login('crm', (await makeUser('mkt_exec')).username!);
    const ci = (await s.post('/visits/check-in', { company: { name: `SF Upd ${uid()}` } })).body;
    expect((await s.post(`/visits/${ci.id}/check-out`, { outcome: 'Interested' })).status).toBe(200);
    const body = { outcome: 'Interested', createLead: true, requirements: [{ trade: 'Cook', quantity: 2 }] };
    const res = await Promise.all([s.put(`/visits/${ci.id}`, body), s.put(`/visits/${ci.id}`, body), s.put(`/visits/${ci.id}`, body)]);
    expect(res.every((r) => r.status === 200)).toBe(true);
    expect(await prisma.lead.count({ where: { visitId: ci.id } })).toBe(1);
  });
  it('two check-ins at once open only one visit', async () => {
    const u = await makeUser('mkt_exec'); const s = await login('crm', u.username!);
    const c = (await s.post('/companies', { name: `SF CheckIn ${uid()}` })).body;
    const res = await Promise.all([1, 2, 3].map(() => s.post('/visits/check-in', { clientId: c.id })));
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await prisma.visit.count({ where: { userId: u.id, status: 'IN_PROGRESS' } })).toBe(1);
  });
});

describe('12 · CV intake → candidate', () => {
  it('parallel requests create one candidate; the intake status cannot be re-opened afterwards; edits are audited', async () => {
    const { order } = await newOrder(erpAdmin);
    const pp = `SF${uid().toUpperCase()}`;
    const it0 = (await erpTeam.post('/cv/intake/manual', { fullName: 'Ram SF', passportNo: pp })).body;
    expect((await erpTeam.put(`/cv/intake/${it0.id}`, { position: 'Mason' })).status).toBe(200);
    const log = await prisma.activityLog.findFirstOrThrow({ where: { action: 'CV_UPDATED', entityId: String(it0.id) } });
    expect(log.text).toContain('position: — → Mason');
    const body = { orderId: order.id, name: 'Ram SF', passport: pp, country: 'Nepal' };
    const res = await Promise.all([erpTeam.post(`/cv/intake/${it0.id}/candidate`, body), erpTeam.post(`/cv/intake/${it0.id}/candidate`, body)]);
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await prisma.candidate.count({ where: { cvIntakeId: it0.id } })).toBe(1);
    expect((await erpTeam.put(`/cv/intake/${it0.id}`, { status: 'Reviewed' })).status).toBe(409);
    expect((await prisma.cvIntakeItem.findUniqueOrThrow({ where: { id: it0.id } })).status).toBe('Candidate created');
  });
});

describe('13 · interview candidates are limited to the interview’s company', () => {
  it('an interview without an order still refuses candidates of another company', async () => {
    const a = await newOrder(erpAdmin); const b = await newOrder(erpAdmin);
    const mk = async (o: any) => {
      const it0 = (await erpAdmin.post('/cv/intake/manual', { fullName: `Cand ${uid()}`, passportNo: `SF${uid().toUpperCase()}` })).body;
      return (await erpAdmin.post(`/cv/intake/${it0.id}/candidate`, { orderId: o.id, name: it0.fullName, passport: it0.passportNo, country: 'Nepal' })).body;
    };
    const ca = await mk(a.order); const cb = await mk(b.order);
    const i = await prisma.interview.create({ data: { workspace: ws, clientId: a.company.id, method: 'Zoom', country: 'Nepal', type: 'ONLINE' } });
    expect((await erpAdmin.post(`/interviews/${i.id}/candidates`, { candidateIds: [cb.id] })).status).toBe(400);
    expect((await erpAdmin.post(`/interviews/${i.id}/candidates`, { candidateIds: [ca.id] })).status).toBe(200);
  });
});

describe('14 · assignees must be active users of the website', () => {
  it('follow-ups, companies, recorded visits and interviews refuse other-website or inactive users', async () => {
    const inactive = await makeUser('mkt_exec', { active: false });
    const c = (await crmAdmin.post('/companies', { name: `SF Assign ${uid()}` })).body;
    for (const id of [teamUser.id, inactive.id]) {
      expect((await crmAdmin.post('/follow-ups', { clientId: c.id, type: 'DAYS_2', assignedToId: id })).status).toBe(400);
      expect((await crmAdmin.put(`/companies/${c.id}`, { assignedToId: id })).status).toBe(400);
      expect((await crmAdmin.post('/companies', { name: `SF Assign ${uid()}`, assignedToId: id })).status).toBe(400);
      expect((await crmAdmin.post('/visits', { clientId: c.id, visitDate: '2026-01-05', checkInTime: '09:00', checkOutTime: '10:00', userId: id, outcome: 'Interested' })).status).toBe(400);
    }
    expect((await crmAdmin.post('/follow-ups', { clientId: c.id, type: 'DAYS_2', assignedToId: exec2User.id })).status).toBe(201);
    expect((await crmAdmin.put(`/companies/${c.id}`, { assignedToId: exec2User.id })).status).toBe(200);
    const { order } = await newOrder(erpAdmin);
    expect((await erpAdmin.post('/interviews', { orderId: order.id, type: 'ONLINE', platform: 'Zoom', assignedToId: execUser.id })).status).toBe(400);
    const ok = await erpAdmin.post('/interviews', { orderId: order.id, type: 'ONLINE', platform: 'Zoom', assignedToId: teamUser.id });
    expect(ok.status).toBe(201);
    expect((await erpAdmin.put(`/interviews/${ok.body.id}`, { assignedToId: execUser.id })).status).toBe(400);
  });
});

describe('15 · error logging never prints Prisma query arguments', () => {
  it('logs name / code / reason only', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const err = new Prisma.PrismaClientValidationError('\nInvalid `prisma.user.update()` invocation:\n\n{\n  data: {\n    passwordHash: "$argon2id$v=19$secret"\n  }\n}\n\nUnknown argument `foo`.', { clientVersion: 'test' });
      logUnexpected(err, { method: 'PUT', originalUrl: '/api/erp/users/1?token=abc' });
      const known = new Prisma.PrismaClientKnownRequestError('Invalid call {"email":"a@b.c"}\nForeign key constraint violated', { code: 'P2003', clientVersion: 'test' });
      logUnexpected(known, { method: 'POST', originalUrl: '/api/crm/x' });
      const out = spy.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
      expect(out).not.toMatch(/argon2|a@b\.c|token=abc/);
      expect(out).toContain('PUT /api/erp/users/1');
      expect(out).toContain('Unknown argument `foo`.');
      expect(out).toContain('P2003');
    } finally { spy.mockRestore(); }
  });
});

describe('16 · ERP client visits', () => {
  it('do not include GPS coordinates or person-met phone / e-mail', async () => {
    const { companyId } = await visitWithReport(crmExec);
    const r = await erpTeam.get(`/leads/client-visits?clientId=${companyId}`);
    expect(r.status).toBe(200);
    const v = r.body.items[0];
    expect(v.client.id).toBe(companyId);
    for (const k of ['checkInLat', 'checkInLng', 'checkOutLat', 'checkOutLng', 'personMetPhone', 'personMetEmail', 'location']) expect(v).not.toHaveProperty(k);
  });
});

describe('17 · user list', () => {
  it('non-administrators get picker fields only; administrators get the full rows', async () => {
    const team = (await erpTeam.get('/users')).body;
    expect(team.length).toBeGreaterThan(0);
    for (const u of team) for (const k of ['email', 'username', 'phone', 'notes', 'lastLoginAt', 'mustChangePassword', 'territory']) expect(u).not.toHaveProperty(k);
    expect(team[0]).toHaveProperty('name'); expect(team[0]).toHaveProperty('role');
    const admin = (await erpAdmin.get('/users')).body;
    expect(admin[0]).toHaveProperty('email');
  });
});

describe('18 · first sign-in password change is enforced by the server', () => {
  it('only the change-password screen’s endpoints work until the password is changed', async () => {
    const u = await makeUser('rec_team', { mustChangePassword: true });
    const s = await login('erp', u.username!);
    const blocked = await s.get('/orders');
    expect(blocked.status).toBe(403); expect(blocked.body.error.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await s.get('/auth/me')).status).toBe(200);
    expect((await s.get('/notifications')).status).toBe(200);
    expect((await s.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Brand-New-Pass-2026' })).status).toBe(200);
    // The old access token carries the old password version; the website refreshes once (this device's session is kept) and retries.
    expect((await s.get('/orders')).status).toBe(401);
    const fresh = await s.agent.post('/api/erp/auth/refresh');
    expect(fresh.status).toBe(200);
    expect((await s.agent.get('/api/erp/orders').set('Authorization', `Bearer ${fresh.body.accessToken}`)).status).toBe(200);
  });
});
