import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { makeUser, login, uid } from './helpers';

/** Regressions found in the final functional audit (2026-12-15) of the Marketing CRM. */
let exec: any, admin: any, md: any;

beforeAll(async () => {
  exec = await login('crm', (await makeUser('mkt_exec')).username!);
  admin = await login('crm', (await makeUser('mkt_admin')).username!);
  md = await login('crm', (await makeUser('md')).username!);
});
afterAll(async () => { await prisma.$disconnect(); });

describe('final audit fixes', () => {
  it('check-out with a blank mobile keeps the saved phone of the person met', async () => {
    const ci = await exec.post('/visits/check-in', { company: { name: `Audit Keep Phone ${uid()}`, city: 'Doha' }, purpose: 'Introduction / First visit', lat: 25.28, lng: 51.52 });
    expect(ci.status).toBe(201);
    const add = await exec.post(`/companies/${ci.body.clientId}/contacts`, { name: 'Mr Keep', phone: '+974 5000 2222' });
    expect(add.status).toBe(201);
    expect(add.body.isPrimary).toBe(true); // first contact of the company
    const co = await exec.post(`/visits/${ci.body.id}/check-out`, { personMet: 'Mr Keep', contact: { name: 'Mr Keep', designation: '', phone: '', email: '' }, outcome: 'Interested', lat: 25.29, lng: 51.53 });
    expect(co.status).toBe(200);
    expect((await prisma.clientContact.findUnique({ where: { id: add.body.id } }))!.phone).toBe('+974 5000 2222');
  });

  it('an attendance correction needs a reason', async () => {
    const u = await makeUser('mkt_exec');
    const add = await admin.post('/attendance', { userId: u.id, workDate: '2026-12-01', status: 'PRESENT', checkInTime: '08:00', checkOutTime: '17:00' });
    expect(add.status).toBe(201);
    const no = await admin.put(`/attendance/${add.body.id}`, { checkOutTime: '18:00' });
    expect(no.status).toBe(400);
    expect((await admin.put(`/attendance/${add.body.id}`, { checkOutTime: '18:00', reason: 'Stayed late' })).status).toBe(200);
  });

  it('editing the trades of a lead updates its title; a returned lead of an archived company cannot be sent', async () => {
    const c = await exec.post('/companies', { name: `Audit Lead Co ${uid()}`, city: 'Doha' });
    const l = await exec.post('/leads', { clientId: c.body.id, requirements: [{ trade: 'Plumber', quantity: 6 }] });
    expect(l.body.title).toBe('6 × Plumber');
    const e = await exec.put(`/leads/${l.body.id}`, { requirements: [{ trade: 'Plumber', quantity: 8 }, { trade: 'Carpenter', quantity: 4 }] });
    expect(e.status).toBe(200);
    expect(e.body.title).toBe('8 × Plumber, 4 × Carpenter');
    await prisma.lead.update({ where: { id: l.body.id }, data: { transferStatus: 'RETURNED' } });
    expect((await md.post(`/companies/${c.body.id}/archive`, { reason: 'audit' })).status).toBe(200);
    expect((await exec.post(`/leads/${l.body.id}/send`)).status).toBe(409);
  });

  it('a duplicate user e-mail is reported on the e-mail field', async () => {
    const email = `dup${uid()}@t.local`;
    expect((await md.post('/users', { name: 'Audit Dup One', email, role: 'mkt_exec' })).status).toBe(201);
    const r = await md.post('/users', { name: 'Audit Dup Two', email, role: 'mkt_exec' });
    expect(r.status).toBe(409);
    expect(r.body.error.details?.email).toMatch(/e-mail is already used/);
  });
});
