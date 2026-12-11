import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { app, makeUser, login, PASSWORD, uid } from './helpers';

/**
 * Permission gaps G5–G8 of the 2026-12-11 review: a level the Managing Director LOWERS in Roles & Access also applies to
 * money embedded in other screens, to the ERP dashboard's finance line, to lead conversion and to the CRM dashboard.
 * Restrict-only: at the standard levels (nothing stored in role_access) every response is unchanged.
 */
let md: any, nitija: any, staff: any, crmNitija: any, crmMd: any, crmAdmin: any, crmExec: any;
const setLevel = (role: string, module: string, level: string) => prisma.roleAccess.upsert({ where: { role_module: { role, module } }, create: { role, module, level }, update: { level } });
const reset = () => prisma.roleAccess.deleteMany({ where: { role: { in: ['staff', 'nitija'] } } });

beforeAll(async () => {
  await reset();
  const [a, b, c, d, e] = await Promise.all([makeUser('md'), makeUser('nitija'), makeUser('staff'), makeUser('mkt_admin'), makeUser('mkt_exec')]);
  md = await login('erp', a.username!); nitija = await login('erp', b.username!); staff = await login('erp', c.username!);
  crmMd = await login('crm', a.username!); crmNitija = await login('crm', b.username!); crmAdmin = await login('crm', d.username!); crmExec = await login('crm', e.username!);
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe('G5 · ERP dashboard finance line follows "Private Finance"', () => {
  it('shown at standard levels, left out when the MD closes Private Finance for the Admin Manager', async () => {
    expect((await nitija.get('/dashboard')).body.finance).toMatchObject({ month: expect.any(String) });
    await setLevel('nitija', 'finance', 'none');
    expect((await nitija.get('/dashboard')).body.finance).toBeUndefined();
    expect((await md.get('/dashboard')).body.finance).toBeDefined();
    await reset();
  });
});

describe('G6 · money embedded in operational screens follows its money module', () => {
  it('domestic fee totals and the balances export need "Sponsor Payments & Refunds"', async () => {
    expect((await nitija.get('/domestic/summary')).body.finance).toBeDefined();
    expect((await nitija.get('/domestic/balances')).status).toBe(200);
    await setLevel('nitija', 'domestic_payments', 'none');
    const s = await nitija.get('/domestic/summary');
    expect(s.status).toBe(200); // the operational counts stay
    expect(s.body.cases).toEqual(expect.any(Number));
    expect(s.body.finance).toBeUndefined();
    expect((await nitija.get('/domestic/balances')).status).toBe(403);
    expect((await nitija.get('/domestic/balances?format=csv')).status).toBe(403);
    expect((await md.get('/domestic/summary')).body.finance).toBeDefined();
    await reset();
  });
  it('placement-fee settings and fee data need "Placement Fees"', async () => {
    expect((await nitija.get('/corporate/meta')).body.feeBasis).toBeDefined();
    await setLevel('nitija', 'corporate_fees', 'none');
    const m = await nitija.get('/corporate/meta');
    expect(m.status).toBe(200);
    expect(m.body.feeBasis).toBeUndefined();
    expect((await nitija.get('/corporate/fees')).status).toBe(403);
    await reset();
  });
});

describe('G7 · converting a lead creates orders, so it needs edit on Manpower Orders and Client CRM', () => {
  async function pendingLead() {
    const ci = await crmExec.post('/visits/check-in', { company: { name: `G7 Co ${uid()}`, city: 'Doha' }, purpose: 'Introduction / First visit', lat: 25.28, lng: 51.52 });
    expect(ci.status).toBe(201);
    expect((await crmExec.post(`/visits/${ci.body.id}/check-out`, { personMet: 'Ms Buyer', outcome: 'Interested', lat: 25.29, lng: 51.53 })).status).toBe(200);
    const lead = (await crmExec.post('/leads', { clientId: ci.body.clientId, requirements: [{ trade: 'Cleaner', quantity: 2 }] })).body;
    expect((await crmExec.post(`/leads/${lead.id}/send`)).status).toBe(200);
    return lead;
  }
  const body = (lead: any) => ({ orders: [{ requirementId: lead.requirements[0].id, trade: 'Cleaner', qty: 2, country: 'Nepal' }] });

  it('Orders "View only" refuses the conversion before anything is written; the lead stays as it was', async () => {
    const lead = await pendingLead();
    const ordersBefore = await prisma.order.count({ where: { clientId: lead.clientId } });
    for (const [mod, lvl] of [['orders', 'view'], ['orders', 'none'], ['clients', 'view']]) {
      await setLevel('staff', mod, lvl);
      const r = await staff.post(`/leads/${lead.id}/convert`, body(lead));
      expect(r.status, `${mod}=${lvl}`).toBe(403);
      await reset();
    }
    const after = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id }, include: { conversion: true } });
    expect(after.transferStatus).toBe('PENDING');
    expect(after.conversion).toBeNull();
    expect(await prisma.order.count({ where: { clientId: lead.clientId } })).toBe(ordersBefore);
    // retry is the same write
    await setLevel('staff', 'orders', 'view');
    expect((await staff.post(`/leads/${lead.id}/retry`, body(lead))).status).toBe(403);
    await reset();
  });
  it('standard levels: Operations Staff convert as before', async () => {
    const lead = await pendingLead();
    const r = await staff.post(`/leads/${lead.id}/convert`, body(lead));
    expect(r.status).toBe(201);
    expect(r.body.orders).toHaveLength(1);
  });
});

describe('G8 · CRM dashboard and performance report: visit figures follow "Visits & Follow-ups"', () => {
  it('standard levels: the Admin Manager sees visit and follow-up figures', async () => {
    const d = (await crmNitija.get('/insights/dashboard')).body;
    expect(d.visitsHidden).toBeUndefined();
    expect(d.visitsToday).toEqual(expect.any(Number));
    expect(d.followUps).toMatchObject({ overdue: expect.any(Number) });
    expect((await crmNitija.get('/insights/performance')).body.rows[0]).toHaveProperty('visits');
  });
  it('closed: visit / follow-up figures and visit company names are left out; attendance and leads stay', async () => {
    await setLevel('nitija', 'visits', 'none');
    const d = (await crmNitija.get('/insights/dashboard')).body;
    expect(d).toMatchObject({ visitsHidden: true, visitsToday: null, inProgress: [], followUps: null, month: { visits: null } });
    expect(d.presentToday).toEqual(expect.any(Number));
    expect(d.month.leads).toEqual(expect.any(Number));
    for (const t of d.team) { expect(t).not.toHaveProperty('visitsToday'); expect(t).not.toHaveProperty('atCompany'); }
    const p = await crmNitija.get('/insights/performance');
    expect(p.body.visitsHidden).toBe(true);
    for (const row of p.body.rows) for (const k of ['visits', 'companies', 'interested', 'ordersConfirmed', 'followUpsDone', 'followUpsOverdue']) expect(row).not.toHaveProperty(k);
    const csv = await crmNitija.get('/insights/performance?format=csv');
    expect(csv.status).toBe(200);
    expect(csv.text.split('\n')[0]).not.toMatch(/Visits|Follow-up/);
    await reset();
  });
  it('the MD and the marketing roles are never affected', async () => {
    await setLevel('nitija', 'visits', 'none');
    for (const s of [crmMd, crmAdmin, crmExec]) {
      const d = (await s.get('/insights/dashboard')).body;
      expect(d.visitsHidden, s.user.role).toBeUndefined();
      expect(d.visitsToday, s.user.role).toEqual(expect.any(Number));
    }
    await reset();
  });
});

describe('Operations Staff stay refused by the CRM', () => {
  it('sign-in 403', async () => {
    const u = await makeUser('staff');
    expect((await request(app).post('/api/crm/auth/login').send({ identifier: u.username, password: PASSWORD })).status).toBe(403);
  });
});
