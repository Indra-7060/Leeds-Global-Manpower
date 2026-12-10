import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/db';
import { app, makeUser, login, uid, PASSWORD } from './helpers';

let exec: any, exec2: any, mktAdmin: any, md: any, staff: any, recAdmin: any;
beforeAll(async () => {
  exec = await makeUser('mkt_exec'); exec2 = await makeUser('mkt_exec'); mktAdmin = await makeUser('mkt_admin');
  md = await makeUser('md'); staff = await makeUser('staff'); recAdmin = await makeUser('rec_admin');
});
afterAll(async () => { await prisma.$disconnect(); });

describe('authentication', () => {
  it('logs in with username or e-mail, rejects wrong passwords and locks after 5 failures', async () => {
    const u = await makeUser('mkt_exec');
    expect((await request(app).post('/api/crm/auth/login').send({ identifier: u.username, password: PASSWORD })).status).toBe(200);
    expect((await request(app).post('/api/crm/auth/login').send({ identifier: u.email, password: PASSWORD })).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await request(app).post('/api/crm/auth/login').send({ identifier: u.username, password: 'wrong' })).status).toBe(401);
    const locked = await request(app).post('/api/crm/auth/login').send({ identifier: u.username, password: PASSWORD });
    expect(locked.status).toBe(401);
    expect(locked.body.error.message).toMatch(/locked/);
  });
  it('keeps the websites apart', async () => {
    expect((await request(app).post('/api/erp/auth/login').send({ identifier: exec.username, password: PASSWORD })).status).toBe(403);
    expect((await request(app).post('/api/crm/auth/login').send({ identifier: staff.username, password: PASSWORD })).status).toBe(403);
    const s = await login('crm', exec.username);
    expect((await request(app).get('/api/erp/dashboard').set('Authorization', `Bearer ${s.token}`)).status).toBe(401);
    expect((await request(app).get('/api/crm/insights/dashboard')).status).toBe(401);
  });
  it('placeholder and inactive accounts cannot sign in', async () => {
    const p = await makeUser('mkt_exec', { placeholder: true, active: false });
    expect((await request(app).post('/api/crm/auth/login').send({ identifier: p.username, password: PASSWORD })).status).toBe(401);
  });
  it('rotates refresh tokens and detects reuse', async () => {
    const s = await login('crm', exec2.username);
    const cookie = (await s.agent.post('/api/crm/auth/refresh')).headers['set-cookie'];
    expect(cookie?.[0]).toMatch(/lg_rt_crm=.*HttpOnly.*SameSite=Strict/i);
    const fresh = await s.agent.post('/api/crm/auth/refresh');
    expect(fresh.status).toBe(200);
    // replay the first (already rotated) cookie
    const old = cookie![0].split(';')[0];
    const replay = await request(app).post('/api/crm/auth/refresh').set('Cookie', old);
    expect(replay.status).toBe(401);
    expect((await s.agent.post('/api/crm/auth/refresh')).status).toBe(401); // whole family revoked
  });
  it('refuses foreign origins', async () => {
    const r = await request(app).post('/api/crm/auth/login').set('Origin', 'https://evil.example').send({ identifier: exec.username, password: PASSWORD });
    expect(r.status).toBe(403);
  });
  it('requires strong passwords on change', async () => {
    const s = await login('crm', exec2.username);
    expect((await s.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'short' })).status).toBe(400);
  });
});

describe('marketing CRM → recruitment ERP', () => {
  let crm: any, admin: any, erp: any, leadId: number, visitId: number;
  const company = `Test Company ${uid()}`;
  beforeAll(async () => { crm = await login('crm', exec.username); admin = await login('crm', mktAdmin.username); erp = await login('erp', md.username); });

  it('office attendance is separate from visit check-in', async () => {
    expect((await crm.post('/attendance/check-in')).status).toBe(201);
    expect((await crm.post('/attendance/check-in')).status).toBe(409);
    expect((await crm.get('/attendance/today')).body.checkInAt).toBeTruthy();
  });
  it('visit check-in → check-out with report, follow-up, requirements and a lead', async () => {
    const ci = await crm.post('/visits/check-in', { company: { name: company, city: 'Doha' }, purpose: 'Introduction / First visit' });
    expect(ci.status).toBe(201);
    visitId = ci.body.id;
    expect((await crm.post('/visits/check-in', { clientId: ci.body.clientId })).status).toBe(409);
    const bad = await crm.post(`/visits/${visitId}/check-out`, { outcome: 'Maybe' });
    expect(bad.status).toBe(400);
    const co = await crm.post(`/visits/${visitId}/check-out`, {
      contact: { name: 'Mr Test', designation: 'HR', phone: '+974 5555 0000' }, personMet: 'Mr Test', discussion: 'Needs workers', outcome: 'Requirement Received',
      followUp: { type: 'DAYS_2', note: 'Call back' }, createLead: true,
      requirements: [{ trade: 'Cleaner', quantity: 10, nationality: 'Nepal' }, { trade: 'Driver', quantity: 3, nationality: 'India' }],
    });
    expect(co.status).toBe(200);
    expect(co.body.status).toBe('COMPLETED');
    expect(co.body.requirements).toHaveLength(2);
    expect(co.body.followUps[0]).toMatchObject({ scheduleType: 'DAYS_2', status: 'PENDING' });
    expect(co.body.leads).toHaveLength(1);
    leadId = co.body.leads[0].id;
    expect((await crm.post(`/visits/${visitId}/check-out`, { outcome: 'Interested' })).status).toBe(409);
  });
  it('visiting cards: images/PDFs are stored with the visit and company; disguised files are refused', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    const up = await crm.agent.post(`/api/crm/visits/${visitId}/cards`).set('Authorization', `Bearer ${crm.token}`).attach('files', png, 'card front.png');
    expect(up.status).toBe(201);
    expect(up.body[0]).toMatchObject({ category: 'VISITING_CARD', visitId });
    expect(up.body[0].file.mime).toBe('image/png');
    const dl = await crm.agent.get(`/api/crm/files/${up.body[0].fileId}`).set('Authorization', `Bearer ${crm.token}`);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toContain('image/png');
    const fake = await crm.agent.post(`/api/crm/visits/${visitId}/cards`).set('Authorization', `Bearer ${crm.token}`).attach('files', Buffer.from('MZ\x90\x00not an image'), 'card.png');
    expect(fake.status).toBe(400);
  });
  it('executives only see their own visits; admins see all', async () => {
    const other = await login('crm', exec2.username);
    expect((await other.get(`/visits/${visitId}`)).status).toBe(403);
    expect((await admin.get(`/visits/${visitId}`)).status).toBe(200);
    const list = await other.get('/visits');
    expect(list.body.items.every((v: any) => v.user.id === exec2.id)).toBe(true);
  });
  it('the reminder job raises a persistent notification once when a follow-up is due', async () => {
    const { runReminders } = await import('../src/services/reminders');
    const f = await prisma.followUp.findFirstOrThrow({ where: { visitId } });
    await prisma.followUp.update({ where: { id: f.id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    await runReminders(); await runReminders();
    const n = await prisma.notification.findMany({ where: { userId: exec.id, type: 'FOLLOW_UP_DUE' } });
    expect(n).toHaveLength(1);
    const comp = await crm.post(`/follow-ups/${f.id}/complete`, { outcome: 'Called, sending quotation', next: { type: 'CUSTOM', dueAt: '2099-05-01T11:00' } });
    expect(comp.status).toBe(200);
    expect(comp.body.next.dueAt).toBe('2099-05-01T08:00:00.000Z');
  });
  it('sends the lead once and recruitment sees it', async () => {
    expect((await crm.post(`/leads/${leadId}/send`)).body.transferStatus).toBe('PENDING');
    expect((await crm.post(`/leads/${leadId}/send`)).status).toBe(409);
    expect((await crm.put(`/leads/${leadId}`, { title: 'x' })).status).toBe(409);
    const inbox = await erp.get('/leads?status=PENDING');
    expect(inbox.body.items.some((l: any) => l.id === leadId)).toBe(true);
  });
  it('a failed conversion is rolled back, recorded and can be retried', async () => {
    const l = (await erp.get(`/leads/${leadId}`)).body;
    const orders = l.requirements.map((q: any) => ({ requirementId: q.id, trade: q.trade, qty: q.quantity, country: q.nationality }));
    // contractYears is DECIMAL(4,1): 100000 passes validation but the database rejects it inside the transaction (a genuine technical failure).
    const bad = await erp.post(`/leads/${leadId}/convert`, { orders: [orders[0], { ...orders[1], contractYears: 100000 }] });
    expect(bad.status).toBe(422);
    const after = (await erp.get(`/leads/${leadId}`)).body;
    expect(after.transferStatus).toBe('FAILED');
    expect(after.orders).toHaveLength(0); // the first order of the same transaction was rolled back too
    expect(after.requirements.every((q: any) => q.orderId === null)).toBe(true);
    expect(after.events.some((e: any) => e.action === 'FAILED')).toBe(true);
    const ok = await erp.post(`/leads/${leadId}/retry`, { orders });
    expect(ok.status).toBe(201);
    expect(ok.body.orders).toHaveLength(2);
    expect((await erp.post(`/leads/${leadId}/convert`, { orders })).status).toBe(409);
    const seen = (await crm.get(`/leads/${leadId}`)).body;
    expect(seen.transferStatus).toBe('TRANSFERRED');
    expect(seen.orders).toHaveLength(2);
  });
  it('parallel conversions of one lead create orders only once', async () => {
    const c = await login('crm', exec.username);
    const client = (await c.get(`/companies?q=${encodeURIComponent(company)}&scope=all`)).body.items[0];
    const lead = (await c.post('/leads', { clientId: client.id, requirements: [{ trade: 'Mason', quantity: 4 }] })).body;
    await c.post(`/leads/${lead.id}/send`);
    const reqId = lead.requirements[0].id;
    const body = { orders: [{ requirementId: reqId, trade: 'Mason', qty: 4, country: 'Nepal' }] };
    const res = await Promise.all([erp.post(`/leads/${lead.id}/convert`, body), erp.post(`/leads/${lead.id}/convert`, body), erp.post(`/leads/${lead.id}/convert`, body)]);
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await prisma.order.count({ where: { leadId: lead.id } })).toBe(1);
  });
  it('recruitment can return a lead to marketing', async () => {
    const c = await login('crm', exec.username);
    const client = (await c.get(`/companies?q=${encodeURIComponent(company)}&scope=all`)).body.items[0];
    const lead = (await c.post('/leads', { clientId: client.id, requirements: [{ trade: 'Helper', quantity: 2 }] })).body;
    await c.post(`/leads/${lead.id}/send`);
    expect((await erp.post(`/leads/${lead.id}/return`, { reason: 'Salary missing' })).status).toBe(200);
    const back = (await c.get(`/leads/${lead.id}`)).body;
    expect(back.transferStatus).toBe('RETURNED');
    expect((await c.put(`/leads/${lead.id}`, { requirements: [{ trade: 'Helper', quantity: 2, salary: 1100 }] })).status).toBe(200);
    expect((await c.post(`/leads/${lead.id}/send`)).body.transferStatus).toBe('PENDING');
  });
  it('performance report and CSV exports', async () => {
    const p = await admin.get('/insights/performance');
    expect(p.status).toBe(200);
    expect(p.body.rows.find((r: any) => r.userId === exec.id)).toMatchObject({ visits: 1, daysPresent: 1 });
    const csv = await admin.get('/visits?format=csv');
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text).toContain(company);
  });
});

describe('recruitment ERP', () => {
  let erp: any, team: any, orderId: number, candId: number;
  beforeAll(async () => {
    erp = await login('erp', md.username); team = await login('erp', staff.username);
    const c = (await erp.post('/companies', { name: `ERP Client ${uid()}` })).body;
    orderId = (await erp.post('/orders', { clientId: c.id, trade: 'Electrician', qty: 5, country: 'Nepal', ratePerHead: 2000, revenueTrigger: 'SELECTED', interviewMode: 'ONLINE' })).body.id;
  });
  it('requires a company before an order', async () => {
    expect((await erp.post('/orders', { trade: 'X', qty: 1, country: 'Nepal' })).status).toBe(400);
  });
  it('hides money fields from staff without finance access', async () => {
    expect((await team.get(`/orders/${orderId}`)).body.ratePerHead).toBeUndefined();
    expect((await erp.get(`/orders/${orderId}`)).body.ratePerHead).toBe(2000);
    expect((await team.get('/finance/monthly')).status).toBe(403);
  });
  it('candidates: codes, duplicates and the forward-only tracker', async () => {
    const c = await erp.post('/candidates', { orderId, name: 'Test Candidate', passport: `P${uid()}`, country: 'Nepal' });
    expect(c.status).toBe(201);
    expect(c.body.code).toMatch(/^NP-\d+$/);
    candId = c.body.id;
    expect((await erp.post('/candidates', { orderId, name: 'Other', passport: c.body.passport, country: 'Nepal' })).status).toBe(409);
    const p = await erp.put(`/candidates/${candId}/process`, { interviewStatus: 'DONE', offerStatus: 'DONE', qvcDate: '2026-12-15', qvcStatus: 'DONE' });
    expect(p.body.stage).toBe('QVC');
    expect(p.body.process.currentStep).toBe('MEDICAL');
    expect((await erp.put(`/candidates/${candId}/process`, { qvcStatus: 'PENDING' })).body.stage).toBe('QVC');
    const hist = (await erp.get(`/candidates/${candId}`)).body;
    expect(hist.history.map((h: any) => h.stage)).toEqual(['CV Submitted', 'QVC']);
    expect(hist.qvcDate.slice(0, 10)).toBe('2026-12-15');
  });
  it('documents are versioned and can be verified', async () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');
    const up = (v: string) => erp.agent.post(`/api/erp/candidates/${candId}/documents`).set('Authorization', `Bearer ${erp.token}`).field('category', 'PASSPORT').field('expiryDate', v).attach('file', pdf, 'passport.pdf');
    expect((await up('2027-01-01')).status).toBe(201);
    const second = await up('2030-01-01');
    expect(second.body.version).toBe(2);
    const exe = await erp.agent.post(`/api/erp/candidates/${candId}/documents`).set('Authorization', `Bearer ${erp.token}`).field('category', 'CV').attach('file', Buffer.from('MZ\x90\x00binary'), 'cv.pdf');
    expect(exe.status).toBe(400);
    const c = (await erp.get(`/candidates/${candId}`)).body;
    expect(c.documents.filter((d: any) => d.category === 'PASSPORT').map((d: any) => [d.version, d.isCurrent])).toEqual([[2, true], [1, false]]);
    expect((await erp.put(`/candidates/${candId}/documents/${second.body.id}`, { status: 'VERIFIED' })).body.verifiedById).toBe(md.id);
    const file = await erp.agent.get(`/api/erp/files/${second.body.fileId}`).set('Authorization', `Bearer ${erp.token}`);
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
  });
  it('imports CVs from an .eml file once', async () => {
    const pp = `PB${String(Date.now()).slice(-7)}`; // unique per run: the test database keeps earlier runs
    const eml = ['From: Agency <agency@example.com>', 'To: cv@leads.test', `Message-ID: <${uid()}@example.com>`, 'Subject: CV for cleaner', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="B"', '', '--B', 'Content-Type: text/plain', '', 'Please find CV attached', '--B',
      'Content-Type: text/plain; name="Sita_Gurung_CV.txt"', 'Content-Disposition: attachment; filename="Sita_Gurung_CV.txt"', '', `Name: Sita Gurung\nNationality: Nepali\nPassport No: ${pp}\nPosition: Housekeeper`, '--B--', ''].join('\r\n');
    const send = () => erp.agent.post('/api/erp/cv/intake/email').set('Authorization', `Bearer ${erp.token}`).attach('files', Buffer.from(eml), 'mail.eml');
    const r1 = await send();
    expect(r1.body).toMatchObject({ messages: 1, created: 1 });
    expect((await send()).body).toMatchObject({ created: 0, duplicates: 1 });
    const item = (await erp.get(`/cv/intake?q=${pp}`)).body.items[0];
    expect(item).toMatchObject({ fullName: 'Sita Gurung', passportNo: pp, emailFrom: 'agency@example.com', status: 'Needs review' });
    const cand = await erp.post(`/cv/intake/${item.id}/candidate`, { orderId, name: item.fullName, passport: item.passportNo, country: 'Nepal' });
    expect(cand.status).toBe(201);
    expect((await erp.post(`/cv/intake/${item.id}/candidate`, { orderId, name: 'x', country: 'Nepal' })).status).toBe(409);
  });
  it('mailbox sync reports that IMAP is not configured instead of pretending', async () => {
    expect((await erp.get('/cv/mailbox')).body.configured).toBe(false);
    expect((await erp.post('/cv/mailbox/sync')).status).toBe(400);
  });
  it('interviews: online needs a platform; selection moves the candidate forward', async () => {
    expect((await erp.post('/interviews', { orderId, type: 'ONLINE' })).status).toBe(400);
    const i = (await erp.post('/interviews', { orderId, type: 'ONLINE', platform: 'Zoom', date: '2026-12-20', time: '10:00' })).body;
    const c2 = (await erp.post('/candidates', { orderId, name: 'Interview Person', passport: `P${uid()}`, country: 'Nepal' })).body;
    const withC = (await erp.post(`/interviews/${i.id}/candidates`, { candidateIds: [c2.id] })).body;
    expect((await erp.get(`/candidates/${c2.id}`)).body.status).toBe('Interview');
    await erp.put(`/interviews/${i.id}/entries/${withC.entries[0].id}`, { attended: 'Yes', decision: 'Selected' });
    expect((await erp.get(`/candidates/${c2.id}`)).body.status).toBe('Selected');
  });
  it('agency orders, payments and the monthly tracker', async () => {
    const ag = (await erp.post('/agencies', { name: `Agency ${uid()}`, country: 'Nepal' })).body;
    const ao = (await erp.post('/finance/agency-orders', { agencyId: ag.id, orderId, quantity: 5, feePerHead: 400, otherCharges: 100, orderDate: '2026-12-01' })).body;
    expect(ao.code).toMatch(/^AO-/);
    const paid = (await erp.post(`/finance/agency-orders/${ao.id}/payments`, { date: '2026-12-05', amount: 1000, account: 'Cash' })).body;
    expect(paid).toMatchObject({ total: 2100, paid: 1000, balance: 1100, status: 'PARTLY_PAID' });
    expect((await erp.post(`/finance/agency-orders/${ao.id}/payments`, { date: '2026-12-05', amount: 5000, account: 'Cash' })).status).toBe(400);
    const pay = paid.payments[0];
    const cancelled = (await erp.post(`/finance/payments/${pay.id}/cancel`, { reason: 'Entered twice' })).body;
    expect(cancelled).toMatchObject({ paid: 0, status: 'OPEN' });
    await erp.post(`/finance/agency-orders/${ao.id}/payments`, { date: '2026-12-06', amount: 2100, account: 'QIIB' });
    const m = (await erp.get('/finance/monthly?year=2026')).body;
    expect(m.months[11].agencyPayments).toBeGreaterThanOrEqual(2100);
    expect(m.months[11].revenueEarned).toBeGreaterThanOrEqual(2000); // selected candidate × 2000 (trigger SELECTED)
  });
  it('workspace isolation: demo data is not visible in live', async () => {
    const live = await erp.get(`/orders/${orderId}`, { 'X-Workspace': 'live' });
    expect(live.status).toBe(404);
    const staffLive = await team.get(`/orders/${orderId}`, { 'X-Workspace': 'live' }); // staff cannot switch: stays in the default workspace
    expect(staffLive.status).toBe(200);
  });
  it('user administration respects manageable roles and never returns hashes', async () => {
    const ra = await login('erp', recAdmin.username);
    expect((await ra.post('/users', { name: 'New MD', email: `x${uid()}@t.local`, role: 'md' })).status).toBe(403);
    const created = await ra.post('/users', { name: 'Team Member', email: `t${uid()}@t.local`, role: 'rec_team' });
    expect(created.status).toBe(201);
    expect(created.body.temporaryPassword).toBeTruthy();
    expect(JSON.stringify(created.body.user)).not.toContain('passwordHash');
    const list = await ra.get('/users');
    expect(JSON.stringify(list.body)).not.toMatch(/\$2[aby]\$|\$argon2/);
  });
});
