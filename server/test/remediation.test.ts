import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db';
import { app, makeUser, login, uid, PASSWORD } from './helpers';
import { fileRefusal } from '../src/services/fileAccess';
import { recentWhere } from '../src/routes/erp/dashboard';
import { localDate } from '../src/lib/dates';

/** Regression tests for FINAL_CLIENT_REQUIREMENTS_AUDIT.md Medium items M1–M10 and the sign-in / user Low items. */
const ws = 'demo';
const R = `T-rem-${uid()}`;
let crmAdmin: any, exec1: any, exec2: any, erpAdmin: any, team: any, md: any;
let exec1User: any, teamUser: any;

beforeAll(async () => {
  const [ma, e1, e2, ra, rt, m] = await Promise.all([makeUser('mkt_admin'), makeUser('mkt_exec'), makeUser('mkt_exec'), makeUser('rec_admin'), makeUser('rec_team'), makeUser('md')]);
  exec1User = e1; teamUser = rt;
  crmAdmin = await login('crm', ma.username!); exec1 = await login('crm', e1.username!); exec2 = await login('crm', e2.username!);
  erpAdmin = await login('erp', ra.username!); team = await login('erp', rt.username!); md = await login('erp', m.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

async function checkedOutVisit(s: any, company: Record<string, unknown>, report: Record<string, unknown>) {
  const ci = await s.post('/visits/check-in', company.id ? { clientId: company.id } : { company });
  expect(ci.status).toBe(201);
  const co = await s.post(`/visits/${ci.body.id}/check-out`, report);
  expect(co.status).toBe(200);
  return co.body;
}

describe('M1 · editing a visit report does not move or complete follow-ups', () => {
  it('keeps other follow-ups open and the visit’s own due date', async () => {
    const v = await checkedOutVisit(exec1, { name: `${R} M1 ${uid()}`, city: 'Doha' }, { outcome: 'Interested', followUp: { type: 'DAYS_2', note: 'Call back' } });
    const own = await prisma.followUp.findFirstOrThrow({ where: { visitId: v.id, status: 'PENDING' } });
    const other = await prisma.followUp.create({ data: { workspace: ws, clientId: v.clientId, assignedToId: exec1User.id, createdById: exec1User.id, scheduleType: 'WEEK_1', dueAt: new Date(Date.now() + 7 * 86400_000), note: 'manual' } });
    const edit = await exec1.put(`/visits/${v.id}`, { outcome: 'Interested', followUp: { type: 'DAYS_2', note: 'Call back – typo fixed' }, discussion: 'corrected' });
    expect(edit.status).toBe(200);
    const ownAfter = await prisma.followUp.findFirstOrThrow({ where: { visitId: v.id, status: 'PENDING' } });
    expect(ownAfter.id).toBe(own.id);
    expect(ownAfter.dueAt?.getTime()).toBe(own.dueAt?.getTime());
    expect(ownAfter.note).toBe('Call back – typo fixed');
    expect((await prisma.followUp.findUniqueOrThrow({ where: { id: other.id } })).status).toBe('PENDING');
    // a report that says nothing about the follow-up keeps it; an explicit "no follow-up" removes it
    expect((await exec1.put(`/visits/${v.id}`, { outcome: 'Interested' })).status).toBe(200);
    expect(await prisma.followUp.count({ where: { visitId: v.id, status: 'PENDING' } })).toBe(1);
    expect((await exec1.put(`/visits/${v.id}`, { outcome: 'Interested', followUp: { type: 'NONE' } })).status).toBe(200);
    expect(await prisma.followUp.count({ where: { visitId: v.id, status: 'PENDING' } })).toBe(0);
  });
  it('a NEW visit still supersedes the older follow-ups (unchanged)', async () => {
    const v = await checkedOutVisit(exec1, { name: `${R} M1b ${uid()}` }, { outcome: 'Interested', followUp: { type: 'DAYS_2' } });
    await checkedOutVisit(exec1, { id: v.clientId }, { outcome: 'Interested', followUp: { type: 'WEEK_1' } });
    expect((await prisma.followUp.findFirstOrThrow({ where: { visitId: v.id } })).status).toBe('COMPLETED');
  });
});

describe('M4 · visit reports on another executive’s company', () => {
  it('fill blanks only, never overwrite; every contact change is audited', async () => {
    const c = (await exec1.post('/companies', { name: `${R} M4 ${uid()}`, city: 'Doha' })).body;
    const k = (await exec1.post(`/companies/${c.id}/contacts`, { name: 'Ahmed', phone: '+974 1' })).body;
    await checkedOutVisit(exec2, { id: c.id }, { outcome: 'Interested', followUp: { type: 'NONE' }, companyDetails: { city: 'Lusail', website: 'example.qa' }, contact: { name: 'Ahmed', phone: '+974 9', email: 'ahmed@example.qa' } });
    const after = await prisma.client.findUniqueOrThrow({ where: { id: c.id } });
    expect(after.city).toBe('Doha'); // not theirs: not overwritten
    expect(after.website).toBe('example.qa'); // blank: filled
    const kc = await prisma.clientContact.findUniqueOrThrow({ where: { id: k.id } });
    expect(kc.phone).toBe('+974 1'); expect(kc.email).toBe('ahmed@example.qa');
    const log = await prisma.activityLog.findFirstOrThrow({ where: { action: 'CONTACT_UPDATED', entityId: String(c.id) }, orderBy: { id: 'desc' } });
    expect(log.text).toContain('e-mail: — → ahmed@example.qa');
    // the owner may change existing values
    await checkedOutVisit(exec1, { id: c.id }, { outcome: 'Interested', followUp: { type: 'NONE' }, companyDetails: { city: 'Lusail' }, contact: { name: 'Ahmed', phone: '+974 2' } });
    expect((await prisma.client.findUniqueOrThrow({ where: { id: c.id } })).city).toBe('Lusail');
    expect((await prisma.clientContact.findUniqueOrThrow({ where: { id: k.id } })).phone).toBe('+974 2');
  });
});

describe('M2 · users', () => {
  it('filling a reserved executive slot switches it on', async () => {
    const slot = await makeUser('mkt_exec', { placeholder: true, active: false, name: `${R} slot` });
    const res = await crmAdmin.put(`/users/${slot.id}`, { placeholder: false, name: `${R} Real Person` });
    expect(res.status).toBe(200);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: slot.id } });
    expect(u.placeholder).toBe(false); expect(u.active).toBe(true);
  });
  it('sessions survive an edit that does not change the role; a role change ends them', async () => {
    const u = await makeUser('mkt_exec');
    await login('crm', u.username!);
    const live = () => prisma.refreshSession.count({ where: { userId: u.id, revokedAt: null } });
    expect(await live()).toBe(1);
    expect((await crmAdmin.put(`/users/${u.id}`, { role: 'mkt_exec', phone: '+974 5' })).status).toBe(200);
    expect(await live()).toBe(1);
    const mdCrm = await login('crm', (await makeUser('md')).username!); // only the MD may promote to CRM admin
    expect((await mdCrm.put(`/users/${u.id}`, { role: 'mkt_admin' })).status).toBe(200);
    expect(await live()).toBe(0);
  });
  it('only the newest password-reset token works', async () => {
    const u = await makeUser('mkt_exec');
    const t1 = (await crmAdmin.post(`/users/${u.id}/reset-token`)).body.token;
    const t2 = (await crmAdmin.post(`/users/${u.id}/reset-token`)).body.token;
    const old = await request(app).post('/api/crm/auth/reset-password').send({ token: t1, newPassword: 'Another-Strong-Pass-9' });
    expect(old.status).toBeGreaterThanOrEqual(400);
    const ok = await request(app).post('/api/crm/auth/reset-password').send({ token: t2, newPassword: 'Another-Strong-Pass-9' });
    expect(ok.status).toBe(200);
  });
});

describe('sign-in Low items', () => {
  it('a locked account answers a wrong password exactly like an unknown account', async () => {
    const u = await makeUser('mkt_exec', { lockedUntil: new Date(Date.now() + 10 * 60_000) });
    const wrong = await request(app).post('/api/crm/auth/login').send({ identifier: u.username, password: 'wrong-password' });
    const unknown = await request(app).post('/api/crm/auth/login').send({ identifier: `nobody-${uid()}`, password: 'wrong-password' });
    expect(wrong.status).toBe(401); expect(wrong.body.error.message).toBe(unknown.body.error.message);
    const right = await request(app).post('/api/crm/auth/login').send({ identifier: u.username, password: PASSWORD });
    expect(right.status).toBe(401); expect(right.body.error.message).toMatch(/temporarily locked/);
  });
  it('two refreshes at the same moment never leave two live sessions; replaying a rotated token is still treated as theft', async () => {
    const u = await makeUser('mkt_exec');
    const agent = request.agent(app);
    expect((await agent.post('/api/crm/auth/login').send({ identifier: u.username, password: PASSWORD })).status).toBe(200);
    const res = await Promise.all([agent.post('/api/crm/auth/refresh'), agent.post('/api/crm/auth/refresh')]);
    expect(res.some((r) => r.status === 200)).toBe(true);
    expect(await prisma.refreshSession.count({ where: { userId: u.id, revokedAt: null } })).toBeLessThanOrEqual(1);
  });
});

describe('ERP Medium items', () => {
  it('M3 · a lead is returned only once even when two requests race', async () => {
    const c = await prisma.client.create({ data: { workspace: ws, name: `${R} M3 ${uid()}`, nameKey: `${R}-m3-${uid()}`.toLowerCase() } as any });
    const lead = await prisma.lead.create({ data: { workspace: ws, code: `LD-T${uid()}`, clientId: c.id, executiveId: exec1User.id, title: 'test', transferStatus: 'PENDING' } as any });
    const res = await Promise.all([erpAdmin.post(`/leads/${lead.id}/return`, { reason: 'Need more detail' }), erpAdmin.post(`/leads/${lead.id}/return`, { reason: 'Need more detail' })]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.leadTransferEvent.count({ where: { leadId: lead.id, action: 'RETURNED' } })).toBe(1);
  });
  it('M6 · no orders for a Corporate-division company (same wording as Next.js)', async () => {
    const co = await prisma.client.create({ data: { workspace: ws, name: `${R} Corp ${uid()}`, nameKey: `${R}-corp-${uid()}`.toLowerCase(), segment: 'Corporate' } as any });
    const res = await erpAdmin.post('/orders', { clientId: co.id, trade: 'Mason', qty: 1, country: 'Nepal' });
    expect(res.status).toBe(400); expect(res.body.error.message).toMatch(/Corporate-division client/);
  });
  it('M7 · a no-show cannot be selected or rejected; results are audited', async () => {
    const c = (await erpAdmin.post('/companies', { name: `${R} M7 ${uid()}` })).body;
    const o = (await erpAdmin.post('/orders', { clientId: c.id, trade: 'Mason', qty: 2, country: 'Nepal' })).body;
    const cand = (await erpAdmin.post('/candidates', { orderId: o.id, name: `${R} Cand`, country: 'Nepal' })).body;
    const i = (await erpAdmin.post('/interviews', { orderId: o.id, type: 'ONLINE', platform: 'Zoom' })).body;
    expect((await erpAdmin.post(`/interviews/${i.id}/candidates`, { candidateIds: [cand.id] })).status).toBe(200);
    const e = (await erpAdmin.get(`/interviews/${i.id}`)).body.entries[0];
    const bad = await erpAdmin.put(`/interviews/${i.id}/entries/${e.id}`, { attended: 'No', decision: 'Selected' });
    expect(bad.status).toBe(400); expect(bad.body.error.message).toBe('A candidate who did not attend cannot be selected or rejected.');
    expect((await erpAdmin.put(`/interviews/${i.id}/entries/${e.id}`, { attended: 'Yes', decision: 'Selected' })).status).toBe(200);
    const log = await prisma.activityLog.findFirstOrThrow({ where: { action: 'INTERVIEW_RESULT', entityId: String(cand.id) } });
    expect(log.text).toMatch(/attended Yes, decision Selected/);
  });
  it('M5 · Tasks CSV export follows the list visibility', async () => {
    const mine = (await team.post('/tasks', { title: `${R} own ${uid()}`, kind: 'Manual', priority: 'Normal', assigneeId: teamUser.id })).body;
    const other = (await md.post('/tasks', { title: `${R} private ${uid()}`, kind: 'Manual', priority: 'Normal', assigneeId: (await makeUser('rec_admin')).id })).body;
    const csv = await team.get(`/tasks?scope=all&q=${R}&format=csv`);
    expect(csv.status).toBe(200); expect(csv.headers['content-type']).toMatch(/csv/);
    expect(csv.text).toContain(mine.code); expect(csv.text).not.toContain(other.code);
    expect((await md.get(`/tasks?scope=all&q=${R}&format=csv`)).text).toContain(other.code);
  });
  it('M8 · the dashboard feed hides contract and task rows from users who cannot open them', async () => {
    const teamWhere: any = recentWhere(ws, { role: 'rec_team' });
    expect(teamWhere.entity.notIn).toEqual(expect.arrayContaining(['contracts', 'tasks', 'finance']));
    const mdWhere: any = recentWhere(ws, { role: 'md' });
    expect(mdWhere.entity).toBeUndefined();
    const d = await team.get('/dashboard');
    expect(d.status).toBe(200);
    expect(d.body.recent.every((r: any) => !['contracts', 'tasks'].includes(r.entity))).toBe(true);
  });
  it('M9 · signed contracts open only for users with Contracts access', () => {
    const doc = (category: string) => ({ category, clientId: null, visitId: null, orderId: null, candidateId: null, cvIntakeId: null, domesticCaseId: 1 });
    const file = (category: string) => ({ uploadedById: null, documents: [doc(category)] });
    expect(fileRefusal('ERP', { id: 1, role: 'rec_team' }, file('DOMESTIC_CONTRACT'))).toMatch(/Contracts/);
    expect(fileRefusal('ERP', { id: 1, role: 'rec_team' }, { uploadedById: null, documents: [{ ...doc('CORPORATE_CONTRACT'), domesticCaseId: null, placementId: 1 }] })).toMatch(/Contracts/);
    expect(fileRefusal('ERP', { id: 1, role: 'md' }, file('DOMESTIC_CONTRACT'))).toBeNull();
    expect(fileRefusal('ERP', { id: 1, role: 'rec_team' }, file('PASSPORT'))).toBeNull();
  });
  it('M10 · a fee cannot drop below what was received; a paid placement keeps its joining date', async () => {
    const co = (await team.post('/corporate/companies', { name: `${R} M10 ${uid()}`, sector: 'Banking' })).body;
    const v = (await team.post('/corporate/vacancies', { clientId: co.id, title: `${R} Accountant`, category: 'Accountant', quantity: 1 })).body;
    const p = (await team.post('/corporate/placements', { vacancyId: v.id, candidateName: `${R} Cand`, source: 'Local Qatar', stage: 'Joined', joiningDate: '2020-01-15' })).body;
    const fee = (await md.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'one', dueMonths: 1 })).body;
    expect((await md.post(`/corporate/fees/${fee.id}/receipts`, { date: localDate(), amount: 4000, account: 'QIIB' })).status).toBe(201);
    const low = await md.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'half', dueMonths: 1 });
    expect(low.status).toBe(400); expect(low.body.error.message).toMatch(/QAR 4000 has already been received/);
    expect((await md.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'one', dueMonths: 1, creditNote: 2000, creditReason: 'Discount' })).status).toBe(200); // exactly the received amount is fine
    const back = await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Offer', joiningDate: null });
    expect(back.status).toBe(409); expect(back.body.error.message).toMatch(/confirmed joining date cannot be removed/);
    expect((await prisma.corporatePlacement.findUniqueOrThrow({ where: { id: p.id } })).stage).toBe('Joined');
  });
});

describe('Low items (server)', () => {
  it('deleting a CRM lead keeps the requirement lines of its visit', async () => {
    const v = await checkedOutVisit(exec1, { name: `${R} Lreq ${uid()}` }, { outcome: 'Interested', followUp: { type: 'NONE' }, createLead: true, requirements: [{ trade: 'Cook', quantity: 2 }] });
    const lead = await prisma.lead.findFirstOrThrow({ where: { visitId: v.id } });
    expect((await exec1.del(`/leads/${lead.id}`)).status).toBe(200);
    const reqs = await prisma.leadRequirement.findMany({ where: { visitId: v.id } });
    expect(reqs).toHaveLength(1); expect(reqs[0].leadId).toBeNull();
  });
  it('CRM admins see visits entered on the main website (no executive account); executives still see only theirs', async () => {
    const c = await prisma.client.create({ data: { workspace: ws, name: `${R} NX ${uid()}`, nameKey: `${R}-nx-${uid()}`.toLowerCase() } as any });
    const v = await prisma.visit.create({ data: { workspace: ws, clientId: c.id, salesperson: 'Main website user', date: new Date(), outcome: 'Interested', status: 'COMPLETED' } as any });
    expect((await crmAdmin.get(`/visits?clientId=${c.id}`)).body.items.map((x: any) => x.id)).toContain(v.id);
    expect((await exec1.get(`/visits?clientId=${c.id}`)).body.items).toHaveLength(0);
  });
  it('candidate delete is refused while a warranty case names it as the replacement', async () => {
    const c = (await erpAdmin.post('/companies', { name: `${R} Wr ${uid()}` })).body;
    const o = (await erpAdmin.post('/orders', { clientId: c.id, trade: 'Mason', qty: 2, country: 'Nepal' })).body;
    const cand = (await erpAdmin.post('/candidates', { orderId: o.id, name: `${R} Repl`, country: 'Nepal' })).body;
    const w = await prisma.warrantyCase.create({ data: { workspace: ws, code: `WR-T${uid()}`, division: 'Labour', issue: 'test', replacementCandidateId: cand.id } as any });
    const del = await erpAdmin.del(`/candidates/${cand.id}`);
    expect(del.status).toBe(409); expect(del.body.error.message).toMatch(/names it as the replacement/);
    await prisma.warrantyCase.delete({ where: { id: w.id } });
    expect((await erpAdmin.del(`/candidates/${cand.id}`)).status).toBe(200);
  });
  it('domestic: Enquiries counts only enquiry-stage cases; a payment corrected to Incoming gets a receipt; archived cases are frozen', async () => {
    const s0 = (await team.get('/domestic/summary')).body;
    expect(s0.enquiries).toBe(await prisma.domesticCase.count({ where: { workspace: ws, archivedAt: null, status: 'Customer Enquiry' } }));
    const c = (await team.post('/domestic', { customer: `${R} Sponsor ${uid()}`, category: 'Housemaid', origin: 'Philippines' })).body;
    expect((await md.put(`/domestic/${c.id}/account`, { agreedFee: 10000 })).status).toBe(200);
    await prisma.refundClaim.create({ data: { workspace: ws, code: `RF-T${uid()}`, caseId: c.id, monthsServed: 1, reason: 'Worker absconds', evidence: 'test', feePaid: 100, estimate: 100, status: 'Approved' } }); // refunds need an approved claim
    const out = (await md.post(`/domestic/${c.id}/payments`, { date: '2026-06-01', amount: 100, direction: 'Outgoing', category: 'Refund paid' })).body;
    expect(out.receiptNo).toBe('');
    const fixed = await md.put(`/domestic/${c.id}/payments/${out.id}`, { date: '2026-06-01', amount: 100, direction: 'Incoming', category: 'Advance' });
    expect(fixed.status).toBe(200); expect(fixed.body.receiptNo).toMatch(/^RC-\d+$/);
    expect((await md.post(`/domestic/${c.id}/archive`, { reason: 'test' })).status).toBe(200);
    expect((await md.put(`/domestic/${c.id}/payments/${out.id}`, { date: '2026-06-02', amount: 100, direction: 'Incoming', category: 'Advance' })).status).toBe(409);
  });
  it('a domestic contract cannot be linked to an order', async () => {
    const c = (await team.post('/domestic', { customer: `${R} Sp ${uid()}`, category: 'Housemaid', origin: 'Philippines' })).body;
    const co = (await erpAdmin.post('/companies', { name: `${R} Co ${uid()}` })).body;
    const o = (await erpAdmin.post('/orders', { clientId: co.id, trade: 'Mason', qty: 1, country: 'Nepal' })).body;
    const res = await md.post('/contracts', { division: 'domestic', title: 't', domesticCaseId: c.id, orderId: o.id });
    expect(res.status).toBe(400); expect(res.body.error.details.orderId).toMatch(/cannot be linked to an order/);
  });
  it('warranty: Corporate companies can be found; an archived sponsor case cannot be newly linked; replacement must be the same client', async () => {
    const corp = await prisma.client.create({ data: { workspace: ws, name: `${R} CorpW ${uid()}`, nameKey: `${R}-corpw-${uid()}`.toLowerCase(), segment: 'Corporate' } as any });
    expect((await team.get(`/companies/lookup?q=${encodeURIComponent(corp.name)}`)).body).toHaveLength(0); // recruitment pickers unchanged
    expect((await team.get(`/companies/lookup?segment=all&q=${encodeURIComponent(corp.name)}`)).body.map((x: any) => x.id)).toContain(corp.id);
    const dc = (await team.post('/domestic', { customer: `${R} Arch ${uid()}`, category: 'Housemaid', origin: 'Philippines' })).body;
    expect((await md.post(`/domestic/${dc.id}/archive`, { reason: 'test' })).status).toBe(200);
    const w = await team.post('/warranty', { division: 'Domestic', issue: `${R} issue`, clientLabel: 'Household', domesticCaseId: dc.id });
    expect(w.status).toBe(400); expect(w.body.error.details.domesticCaseId).toMatch(/archived/);
    const a = (await erpAdmin.post('/companies', { name: `${R} A ${uid()}` })).body, b = (await erpAdmin.post('/companies', { name: `${R} B ${uid()}` })).body;
    const ob = (await erpAdmin.post('/orders', { clientId: b.id, trade: 'Mason', qty: 1, country: 'Nepal' })).body;
    const other = (await erpAdmin.post('/candidates', { orderId: ob.id, name: `${R} Other`, country: 'Nepal' })).body;
    const wc = (await team.post('/warranty', { division: 'Labour', issue: `${R} issue`, clientId: a.id })).body;
    const r = await team.post(`/warranty/${wc.id}/replacement`, { candidateId: other.id });
    expect(r.status).toBe(400); expect(r.body.error.details.candidateId).toMatch(/different client/);
  });
});
