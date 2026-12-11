import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { app, makeUser, login, PASSWORD, uid } from './helpers';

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

describe('ERP file downloads follow the matrix (md / nitija / staff)', () => {
  const doc = (o: Record<string, unknown>) => ({ category: 'OTHER', clientId: null, visitId: null, orderId: null, candidateId: null, cvIntakeId: null, ...o }) as any;
  it('maps each attached record to its module; contract categories win', async () => {
    const { documentModule } = await import('../src/services/fileAccess');
    expect(documentModule(doc({ candidateId: 1 }))).toBe('candidates');
    expect(documentModule(doc({ domesticCaseId: 1, category: 'DOMESTIC_CONTRACT' }))).toBe('contracts');
    expect(documentModule(doc({ warrantyCaseId: 1 }))).toBe('warranty');
    expect(documentModule(doc({ orderId: 1 }))).toBe('orders');
  });
  it('refuses a file only when every ERP record it belongs to is a closed module', async () => {
    const { matrixFileRefusal } = await import('../src/services/fileAccess');
    expect(matrixFileRefusal(null, [doc({ candidateId: 1 })])).toBeNull(); // MD / ERP-only roles: no matrix
    expect(matrixFileRefusal({ candidates: 'view' }, [doc({ candidateId: 1 })])).toBeNull(); // view-only may open files
    expect(matrixFileRefusal({ candidates: 'none' }, [doc({ candidateId: 1 })])).toMatch(/no access/);
    expect(matrixFileRefusal({ candidates: 'none', orders: 'edit' }, [doc({ candidateId: 1 }), doc({ orderId: 2 })])).toBeNull();
  });
});

describe('Marketing CRM: companies, visits and follow-ups follow the same matrix (md / nitija)', () => {
  let crmMd: any, crmNitija: any, crmAdmin: any;
  beforeAll(async () => {
    const [a, b, c] = await Promise.all([makeUser('md'), makeUser('nitija'), makeUser('mkt_admin')]);
    crmMd = await login('crm', a.username!); crmNitija = await login('crm', b.username!); crmAdmin = await login('crm', c.username!);
  });
  afterAll(reset);
  it('standard levels change nothing: MD and Admin Manager open all three, and carry the matrix', async () => {
    for (const s of [crmMd, crmNitija]) for (const u of ['/companies', '/visits', '/follow-ups']) expect((await s.get(u)).status, `${s.user.role} ${u}`).toBe(200);
    expect(crmNitija.user.access).toMatchObject({ clients: 'full', visits: 'full' });
    expect(crmAdmin.user.access).toBeUndefined();
  });
  it('a lowered level for the Admin Manager holds in the CRM too', async () => {
    await setLevel('nitija', 'clients', 'view');
    expect((await crmNitija.get('/companies')).status).toBe(200);
    const res = await crmNitija.post('/companies', {});
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/View only.*Client CRM/);
    await setLevel('nitija', 'visits', 'none');
    expect((await crmNitija.get('/visits')).status).toBe(403);
    expect((await crmNitija.get('/follow-ups')).status).toBe(403);
    expect((await crmNitija.post('/follow-ups', {})).status).toBe(403);
  });
  it('the MD and the CRM-only roles are never affected', async () => {
    await setLevel('nitija', 'clients', 'none');
    expect((await crmMd.post('/companies', {})).status).toBe(400); // past the matrix, stopped by validation
    expect((await crmAdmin.get('/companies')).status).toBe(200);
    expect((await crmAdmin.get('/visits')).status).toBe(200);
    await reset();
    expect((await crmNitija.get('/companies')).status).toBe(200);
  });
});

describe('a password change or reset in any app ends ERP / CRM sign-ins at once', () => {
  it('an access token issued before the password changed is refused; refresh sessions ended by a reset cannot be used', async () => {
    const u = await makeUser('staff');
    const s = await login('erp', u.username!);
    expect((await s.get('/auth/me')).status).toBe(200);
    // What the Next.js password reset does (src/lib/repo/mutations-3.ts): new hash + end every refresh session.
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: '$2b$10$' + 'x'.repeat(53) } });
    await prisma.refreshSession.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
    const res = await s.get('/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.message).toMatch(/password was changed/);
    expect((await s.agent.post('/api/erp/auth/refresh')).status).toBe(401);
  });
  it('the ERP / CRM own password change keeps only the device that changed it', async () => {
    const u = await makeUser('nitija');
    const a = await login('crm', u.username!); const b = await login('crm', u.username!);
    expect((await a.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Another-Password-456' })).status).toBe(200);
    expect((await a.get('/auth/me')).status).toBe(401); // old access token: password version changed …
    const fresh = await a.agent.post('/api/crm/auth/refresh'); // … the same device refreshes with its kept session
    expect(fresh.status).toBe(200);
    expect((await b.get('/auth/me')).status).toBe(401);
    expect((await b.agent.post('/api/crm/auth/refresh')).status).toBe(401); // other device ended
  });
});

describe('direct file-ID access (/files/:id) for the three roles', () => {
  const ws = 'demo'; // the test API's default workspace (separate _test database)
  let companyFile: number, contractFile: number, cardFile: number, loose: number, otherWs: number, s: any, n: any, crmN: any;
  const mkFile = async (workspace = ws) => (await prisma.fileObject.create({ data: { workspace, storageKey: `rm-test/${uid()}`, originalName: 'x.pdf', mime: 'application/pdf', size: 1, sha256: 'x'.repeat(64) } })).id;
  beforeAll(async () => {
    const name = `RM Files ${uid()}`;
    const c = await prisma.client.create({ data: { workspace: ws, name, nameKey: name.toLowerCase(), segment: 'Both' } });
    companyFile = await mkFile(); contractFile = await mkFile(); cardFile = await mkFile(); loose = await mkFile(); otherWs = await mkFile('live');
    await prisma.document.createMany({ data: [
      { workspace: ws, category: 'OTHER', fileId: companyFile, clientId: c.id },
      { workspace: ws, category: 'DOMESTIC_CONTRACT', fileId: contractFile, clientId: c.id },
      { workspace: ws, category: 'VISITING_CARD', fileId: cardFile, clientId: c.id },
      { workspace: 'live', category: 'OTHER', fileId: otherWs, clientId: c.id },
    ] });
    const [a, b] = await Promise.all([makeUser('staff'), makeUser('nitija')]);
    s = await login('erp', a.username!); n = await login('erp', b.username!); crmN = await login('crm', b.username!);
  });
  afterAll(reset);
  const opened = async (sess: any, id: number) => { const r = await sess.get(`/files/${id}`); return r.status === 404 && /stored file is missing/.test(r.body.error.message); };
  // 404 "stored file missing" = authorization passed (the test has no stored bytes); 403 = refused before reading the file.
  it('standard levels: company file opens, signed contract refused for staff, unattached file refused, other workspace not found', async () => {
    expect(await opened(s, companyFile)).toBe(true);
    expect((await s.get(`/files/${contractFile}`)).status).toBe(403);
    expect(await opened(n, contractFile)).toBe(true);
    expect((await s.get(`/files/${loose}`)).status).toBe(403);
    expect((await s.get(`/files/${otherWs}`)).body.error.message).toMatch(/File not found/);
    expect((await s.get(`/files/${cardFile}`)).status).toBe(403); // visiting card = CRM file
  });
  it('a module closed by the MD closes its files too, in the ERP and the CRM', async () => {
    await setLevel('staff', 'clients', 'none');
    expect((await s.get(`/files/${companyFile}`)).status).toBe(403);
    await setLevel('nitija', 'clients', 'view');
    expect(await opened(n, companyFile)).toBe(true); // view only may open files
    expect(await opened(crmN, cardFile)).toBe(true);
    await setLevel('nitija', 'clients', 'none');
    expect((await n.get(`/files/${companyFile}`)).status).toBe(403);
    expect((await crmN.get(`/files/${cardFile}`)).status).toBe(403);
  });
});

describe('ERP "Client visits" list follows the Visits module', () => {
  it('open at standard levels, closed when the MD closes Visits for the role', async () => {
    const u = await makeUser('staff'); const s = await login('erp', u.username!);
    expect((await s.get('/leads/client-visits')).status).toBe(200);
    await setLevel('staff', 'visits', 'none');
    expect((await s.get('/leads/client-visits')).status).toBe(403);
    await reset();
  });
});
