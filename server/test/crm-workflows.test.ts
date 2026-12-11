import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { runReminders } from '../src/services/reminders';
import { makeUser, login, uid } from './helpers';

/**
 * Marketing CRM workflows checked end to end against the database (2026-12-11 release-readiness review):
 * every follow-up option, complete / reschedule / cancel, persistent reminders without duplicates, office attendance guards.
 */
let exec: any, admin: any, execUser: any, companyId: number;

beforeAll(async () => {
  execUser = await makeUser('mkt_exec');
  const a = await makeUser('mkt_admin');
  exec = await login('crm', execUser.username!); admin = await login('crm', a.username!);
  const ci = await exec.post('/visits/check-in', { company: { name: `CRM WF Co ${uid()}`, city: 'Doha' }, purpose: 'Introduction / First visit', lat: 25.28, lng: 51.52 });
  expect(ci.status).toBe(201);
  expect((await exec.post(`/visits/${ci.body.id}/check-out`, { personMet: 'Ms Contact', outcome: 'Interested', lat: 25.29, lng: 51.53 })).status).toBe(200);
  companyId = ci.body.clientId;
});
afterAll(async () => { await prisma.$disconnect(); });

describe('follow-up options', () => {
  it('every standard option is offered and stored with a due date in the right order', async () => {
    const types = (await exec.get('/follow-ups/types')).body.map((t: any) => t.key);
    expect(types).toEqual(['DAYS_2', 'WEEK_1', 'MONTH_1', 'MONTH_2', 'MONTH_3', 'MONTH_4', 'NOT_AVAILABLE', 'CUSTOM']);
    const due: Record<string, number> = {};
    for (const type of types.filter((t: string) => t !== 'CUSTOM')) {
      const r = await exec.post('/follow-ups', { clientId: companyId, type, note: `wf ${type}` });
      expect(r.status, type).toBe(201);
      const row = await prisma.followUp.findUniqueOrThrow({ where: { id: r.body.id } });
      expect(row.scheduleType).toBe(type); expect(row.assignedToId).toBe(execUser.id); expect(row.status).toBe('PENDING');
      due[type] = +row.dueAt!;
    }
    expect(due.DAYS_2).toBeLessThan(due.NOT_AVAILABLE); expect(due.NOT_AVAILABLE).toBeLessThan(due.WEEK_1);
    expect(due.WEEK_1).toBeLessThan(due.MONTH_1); expect(due.MONTH_1).toBeLessThan(due.MONTH_2);
    expect(due.MONTH_2).toBeLessThan(due.MONTH_3); expect(due.MONTH_3).toBeLessThan(due.MONTH_4);
  });
  it('custom date and time is kept; a custom follow-up without a date is refused', async () => {
    const r = await exec.post('/follow-ups', { clientId: companyId, type: 'CUSTOM', dueAt: '2027-03-15T10:30', note: 'custom remark' });
    expect(r.status).toBe(201);
    expect(r.body.note).toBe('custom remark');
    expect(new Date(r.body.dueAt).getUTCFullYear()).toBe(2027);
    expect((await exec.post('/follow-ups', { clientId: companyId, type: 'CUSTOM' })).status).toBe(400);
  });
});

describe('complete, reschedule, cancel', () => {
  it('complete records the outcome and can schedule the next one in the same step; a closed follow-up cannot change again', async () => {
    const f = (await exec.post('/follow-ups', { clientId: companyId, type: 'DAYS_2' })).body;
    const c = await exec.post(`/follow-ups/${f.id}/complete`, { outcome: 'Spoke to buyer', next: { type: 'WEEK_1', note: 'send quote' } });
    expect(c.status).toBe(200);
    expect(c.body.done.status).toBe('COMPLETED');
    expect(c.body.next).toMatchObject({ scheduleType: 'WEEK_1', status: 'PENDING', assignedToId: execUser.id });
    expect((await exec.post(`/follow-ups/${f.id}/complete`, { outcome: 'again' })).status).toBe(409);
    expect((await exec.post(`/follow-ups/${f.id}/reschedule`, { type: 'DAYS_2' })).status).toBe(409);
  });
  it('reschedule moves the due date, marks it snoozed and re-arms the reminder; cancel keeps the reason', async () => {
    const f = (await exec.post('/follow-ups', { clientId: companyId, type: 'DAYS_2' })).body;
    await prisma.followUp.update({ where: { id: f.id }, data: { notifiedAt: new Date() } });
    const r = await exec.post(`/follow-ups/${f.id}/reschedule`, { type: 'MONTH_1', note: 'buyer travelling' });
    expect(r.status).toBe(200);
    const row = await prisma.followUp.findUniqueOrThrow({ where: { id: f.id } });
    expect(row).toMatchObject({ status: 'SNOOZED', scheduleType: 'MONTH_1', notifiedAt: null, note: 'buyer travelling' });
    expect(+row.dueAt!).toBeGreaterThan(+new Date(f.dueAt));
    const x = await exec.post(`/follow-ups/${f.id}/cancel`, { reason: 'Company closed' });
    expect(x.status).toBe(200);
    expect((await prisma.followUp.findUniqueOrThrow({ where: { id: f.id } })).outcome).toBe('Company closed');
  });
  it('another executive cannot act on someone else’s follow-up', async () => {
    const other = await login('crm', (await makeUser('mkt_exec')).username!);
    const f = (await exec.post('/follow-ups', { clientId: companyId, type: 'DAYS_2' })).body;
    expect([403, 404]).toContain((await other.post(`/follow-ups/${f.id}/complete`, { outcome: 'x' })).status);
    expect((await admin.post(`/follow-ups/${f.id}/cancel`, { reason: 'admin tidy-up' })).status).toBe(200);
  });
});

describe('persistent reminders', () => {
  it('a due follow-up raises exactly one notification for its executive, even when the job runs twice', async () => {
    const f = (await exec.post('/follow-ups', { clientId: companyId, type: 'DAYS_2', note: 'reminder check' })).body;
    await prisma.followUp.update({ where: { id: f.id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    const before = await prisma.notification.count({ where: { userId: execUser.id, type: 'FOLLOW_UP_DUE' } });
    await runReminders(); await runReminders();
    expect(await prisma.notification.count({ where: { userId: execUser.id, type: 'FOLLOW_UP_DUE' } })).toBe(before + 1);
    expect((await prisma.followUp.findUniqueOrThrow({ where: { id: f.id } })).notifiedAt).not.toBeNull();
  });
});

describe('office attendance', () => {
  it('check-in once, check-out once, in order; the admin list shows the day; corrections are admin-only and logged', async () => {
    const u = await login('crm', (await makeUser('mkt_exec')).username!);
    expect((await u.post('/attendance/check-out', {})).status).toBe(409); // not checked in yet
    expect((await u.post('/attendance/check-in', {})).status).toBe(201);
    expect((await u.post('/attendance/check-in', {})).status).toBe(409);
    expect((await u.get('/attendance/today')).body.checkInAt).toBeTruthy();
    expect((await u.post('/attendance/check-out', {})).status).toBe(200);
    expect((await u.post('/attendance/check-out', {})).status).toBe(409);
    expect((await u.get('/attendance/history')).status).toBe(403); // the correction history is for admins only
    const list = await admin.get(`/attendance?userId=${u.user.id}`);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).toContain(String(u.user.id));
    // admin correction (forgotten time, leave …) is written to the history with before → after
    const row = await prisma.attendance.findFirstOrThrow({ where: { userId: u.user.id } });
    const fix = await admin.put(`/attendance/${row.id}`, { checkInTime: '08:00', checkOutTime: '17:00', reason: 'Badge reader fault' });
    expect(fix.status).toBe(200);
    const hist = await admin.get(`/attendance/history?id=${row.id}`);
    expect(hist.status).toBe(200);
    expect(hist.body.length).toBeGreaterThan(0);
    expect((await u.put(`/attendance/${row.id}`, { checkInTime: '07:00' })).status).toBe(403);
  });
});

describe('lead title follows a corrected visit report (release testing 2026-12-11)', () => {
  it('the generated "qty × trade" title is updated when the report requirements are edited; a hand-typed title is kept', async () => {
    const ci = await exec.post('/visits/check-in', { company: { name: `CRM Title Co ${uid()}`, city: 'Doha' }, purpose: 'Introduction / First visit' });
    expect(ci.status).toBe(201);
    const report = { personMet: 'Ms Contact', outcome: 'Requirement Received', followUp: { type: 'NONE' }, createLead: true };
    const co = await exec.post(`/visits/${ci.body.id}/check-out`, { ...report, requirements: [{ trade: 'Mason', quantity: 110 }] });
    expect(co.status).toBe(200);
    const leadId = co.body.leads[0].id;
    expect((await exec.get(`/leads/${leadId}`)).body.title).toBe('110 × Mason');
    // typo corrected in the report → lead list must not keep showing 110
    expect((await exec.put(`/visits/${ci.body.id}`, { ...report, requirements: [{ trade: 'Mason', quantity: 10 }, { trade: 'Helper', quantity: 4 }] })).status).toBe(200);
    const fixed = (await exec.get(`/leads/${leadId}`)).body;
    expect(fixed.title).toBe('10 × Mason, 4 × Helper');
    expect(fixed.requirements.map((q: any) => q.quantity).sort()).toEqual([10, 4].sort());
    // a title typed by hand on the lead is not overwritten by later report edits
    expect((await exec.put(`/leads/${leadId}`, { title: 'Masons for the new tower' })).status).toBe(200);
    expect((await exec.put(`/visits/${ci.body.id}`, { ...report, requirements: [{ trade: 'Mason', quantity: 12 }] })).status).toBe(200);
    expect((await exec.get(`/leads/${leadId}`)).body.title).toBe('Masons for the new tower');
  });
});
