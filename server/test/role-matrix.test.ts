import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { app, makeUser, login, PASSWORD } from './helpers';

/**
 * The three original login roles (md / nitija / staff) in the Recruitment ERP and CRM APIs:
 * standard permissions, and the Managing Director's Roles & Access matrix (role_access) applied by the API itself.
 */
let md: any, nitija: any, staff: any, recTeam: any, staffUser: any;
const setLevel = (role: string, module: string, level: string) => prisma.roleAccess.upsert({ where: { role_module: { role, module } }, create: { role, module, level }, update: { level } });
const reset = () => prisma.roleAccess.deleteMany({ where: { role: { in: ['staff', 'nitija'] } } });

// summary endpoints = what each dashboard tile reads; money / contract endpoints = restricted modules
const OPERATIONAL = ['/candidates', '/orders', '/companies', '/interviews', '/demand-letters/summary', '/tickets/summary', '/warranty/summary', '/tasks/summary', '/domestic/summary', '/corporate/summary'];
const RESTRICTED = ['/contracts', '/contracts/summary', '/service-fees/summary', '/finance/agency-orders', '/finance/expenses', '/corporate/fees', '/domestic/refunds', '/domestic/payments'];

beforeAll(async () => {
  await reset();
  const [a, b, c, d] = await Promise.all([makeUser('md'), makeUser('nitija'), makeUser('staff'), makeUser('rec_team')]);
  staffUser = c;
  md = await login('erp', a.username!); nitija = await login('erp', b.username!); staff = await login('erp', c.username!); recTeam = await login('erp', d.username!);
});
afterAll(async () => { await reset(); await prisma.$disconnect(); });

describe('standard three-role permissions (nothing stored in role_access)', () => {
  it('all three roles sign in to the ERP; Operations Staff are refused by the CRM', async () => {
    expect((await request(app).post('/api/crm/auth/login').send({ identifier: staffUser.username, password: PASSWORD })).status).toBe(403);
    expect(md.user.role).toBe('md'); expect(nitija.user.role).toBe('nitija'); expect(staff.user.role).toBe('staff');
  });
  it('the signed-in user carries the module matrix (md / nitija / staff only)', async () => {
    expect(md.user.access).toMatchObject({ finance: 'full', contracts: 'full', service_fees: 'full' });
    expect(nitija.user.access).toMatchObject({ finance: 'full', contracts: 'full', corporate_fees: 'full' });
    expect(staff.user.access).toMatchObject({ finance: 'none', contracts: 'none', service_fees: 'none', domestic_payments: 'none', corporate_fees: 'none', warranty: 'edit', tickets: 'edit', tasks: 'edit', reports: 'view' });
    expect(recTeam.user.access).toBeUndefined();
    expect((await staff.get('/auth/me')).body.user.access.contracts).toBe('none');
  });
  it('every role opens the operational modules', async () => {
    for (const s of [md, nitija, staff]) for (const u of OPERATIONAL) expect((await s.get(u)).status, `${s.user.role} ${u}`).toBe(200);
  });
  it('money and contract modules: MD and Admin Manager yes, Operations Staff 403', async () => {
    for (const u of RESTRICTED) {
      expect((await staff.get(u)).status, `staff ${u}`).toBe(403);
      for (const s of [md, nitija]) expect((await s.get(u)).status, `${s.user.role} ${u}`).toBe(200);
    }
  });
  it('the ERP dashboard never sends finance figures to Operations Staff', async () => {
    expect((await staff.get('/dashboard')).body.finance).toBeUndefined();
    expect((await md.get('/dashboard')).body.finance).toBeDefined();
  });
});

describe('the Managing Director’s Roles & Access matrix is enforced by the API', () => {
  it('"View only" lets the role read but refuses every change', async () => {
    await setLevel('staff', 'warranty', 'view');
    expect((await staff.get('/warranty/summary')).status).toBe(200);
    const res = await staff.post('/warranty', {});
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/View only.*Warranty/);
    await setLevel('staff', 'warranty', 'edit');
    expect((await staff.post('/warranty', {})).status).toBe(400); // past the matrix, stopped by validation
  });
  it('"No access" closes the module for reading too, and the next sign-in reports it', async () => {
    await setLevel('staff', 'tickets', 'none');
    const res = await staff.get('/tickets/summary');
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/no access to “Tickets & Arrival”/);
    expect((await staff.get('/auth/me')).body.user.access.tickets).toBe('none');
    expect((await md.get('/tickets/summary')).status).toBe(200); // other roles unaffected
  });
  it('applies to the Admin Manager as well (e.g. service charges closed)', async () => {
    await setLevel('nitija', 'service_fees', 'none');
    expect((await nitija.get('/service-fees/summary')).status).toBe(403);
    expect((await md.get('/service-fees/summary')).status).toBe(200);
  });
  it('a stored level can never lift Operations Staff into money modules (hard ceiling)', async () => {
    await setLevel('staff', 'finance', 'full');
    await setLevel('staff', 'contracts', 'full');
    expect((await staff.get('/finance/agency-orders')).status).toBe(403);
    expect((await staff.get('/contracts')).status).toBe(403);
  });
  it('the Managing Director can never be restricted, and ERP-only roles are unaffected', async () => {
    await prisma.roleAccess.upsert({ where: { role_module: { role: 'md', module: 'tasks' } }, create: { role: 'md', module: 'tasks', level: 'none' }, update: { level: 'none' } });
    try { expect((await md.get('/tasks/summary')).status).toBe(200); } finally { await prisma.roleAccess.deleteMany({ where: { role: 'md' } }); }
    await setLevel('staff', 'demands', 'none');
    expect((await recTeam.get('/demand-letters/summary')).status).toBe(200);
  });
  it('resetting the matrix restores the standard levels', async () => {
    await reset();
    for (const u of ['/tickets/summary', '/warranty/summary', '/demand-letters/summary']) expect((await staff.get(u)).status, u).toBe(200);
    expect((await nitija.get('/service-fees/summary')).status).toBe(200);
  });
});
