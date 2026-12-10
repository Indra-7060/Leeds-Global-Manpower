import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { addDaysStr, addMonthsStr, localDate } from '../src/lib/dates';
import { makeUser, login, uid } from './helpers';

/** Tasks module (V4 plan §8) — mirrors Next.js saveTask / setTaskStatus / deleteV8('tasks') / taskState / tasks page reminders. */
const ws = 'demo';
const P = `T-tasks-${uid()}`;
const today = localDate();
let md: any, nitija: any, recAdmin: any, team: any, team2: any, staff: any;
let mdU: any, teamU: any, team2U: any, adminU: any, inactiveU: any, crmU: any;

beforeAll(async () => {
  [mdU, adminU, teamU, team2U] = await Promise.all([makeUser('md'), makeUser('rec_admin'), makeUser('rec_team'), makeUser('rec_team')]);
  const [ni, st] = await Promise.all([makeUser('nitija'), makeUser('staff')]);
  inactiveU = await makeUser('rec_team', { active: false });
  crmU = await makeUser('mkt_exec');
  md = await login('erp', mdU.username); recAdmin = await login('erp', adminU.username); team = await login('erp', teamU.username); team2 = await login('erp', team2U.username);
  nitija = await login('erp', ni.username!); staff = await login('erp', st.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

const task = (extra: Record<string, unknown> = {}) => ({ title: `${P} ${uid()}`, kind: 'Manual', priority: 'Normal', ...extra });

describe('create, validation and numbering', () => {
  it('md assigns a task to a team member: TK code, audit row, in-app notification, notifiedAt set', async () => {
    const res = await md.post('/tasks', task({ assigneeId: teamU.id, dueDate: addDaysStr(today, 2), detail: 'Call the client', priority: 'High', kind: 'QVC' }));
    expect(res.status).toBe(201);
    expect(res.body.code).toMatch(/^TK-\d{4,}$/);
    expect(res.body).toMatchObject({ assigneeId: teamU.id, createdById: mdU.id, status: 'Open', state: 'Upcoming', priority: 'High', kind: 'QVC' });
    expect(res.body.createdBy.name).toBe(mdU.name);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.notifiedAt).not.toBeNull();
    const n = await prisma.notification.findMany({ where: { userId: teamU.id, type: 'TASK_ASSIGNED' } });
    expect(n.some((x) => x.title.includes(res.body.code) && x.link === `/tasks?id=${res.body.id}` && x.app === 'ERP')).toBe(true);
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'tasks', recordCode: res.body.code, action: 'TASK_CREATED' } });
    expect(log?.text).toContain(`assigned to ${teamU.name}`);
  });
  it('codes come from the shared task counter and increase', async () => {
    const a = await md.post('/tasks', task({ assigneeId: mdU.id })), b = await md.post('/tasks', task({ assigneeId: mdU.id }));
    expect(Number(b.body.code.slice(3))).toBeGreaterThan(Number(a.body.code.slice(3)));
    const counter = await prisma.counter.findUnique({ where: { workspace_kind: { workspace: ws, kind: 'task' } } });
    expect(counter!.next).toBeGreaterThan(Number(b.body.code.slice(3)));
  });
  it('rejects missing title, unknown kind/priority, bad dates and missing assignee', async () => {
    const r1 = await md.post('/tasks', { assigneeId: mdU.id });
    expect(r1.status).toBe(400); expect(r1.body.error.details.title).toBeTruthy();
    const r2 = await md.post('/tasks', task({ assigneeId: mdU.id, kind: 'Holiday', priority: 'Urgent', dueDate: '10/12/2026' }));
    expect(r2.status).toBe(400); expect(Object.keys(r2.body.error.details)).toEqual(expect.arrayContaining(['kind', 'priority', 'dueDate']));
    const r3 = await md.post('/tasks', task());
    expect(r3.status).toBe(400); expect(r3.body.error.details.assigneeId).toBeTruthy();
  });
  it('assignee must be an active ERP user', async () => {
    for (const id of [inactiveU.id, crmU.id, 99999999]) {
      const r = await md.post('/tasks', task({ assigneeId: id }));
      expect(r.status).toBe(400); expect(r.body.error.details.assigneeId).toBe('Choose an active user.');
    }
  });
  it('defaults kind Manual and priority Normal', async () => {
    const r = await md.post('/tasks', { title: `${P} defaults`, assigneeId: mdU.id });
    expect(r.status).toBe(201); expect(r.body).toMatchObject({ kind: 'Manual', priority: 'Normal', state: 'No due date' });
  });
});

describe('permissions (erp.tasks.assign = md, nitija, rec_admin)', () => {
  let own: any, fromMd: any;
  beforeAll(async () => {
    own = (await team.post('/tasks', task({ assigneeId: teamU.id, dueDate: today }))).body;
    fromMd = (await md.post('/tasks', task({ assigneeId: teamU.id }))).body;
  });
  it('a team member may assign only to themselves (no notification for self-assignment)', async () => {
    const r = await team.post('/tasks', task({ assigneeId: team2U.id }));
    expect(r.status).toBe(400); expect(r.body.error.details.assigneeId).toMatch(/Only the Managing Director or Admin Manager/);
    expect(own.code).toMatch(/^TK-/);
    const row = await prisma.task.findUniqueOrThrow({ where: { id: own.id } });
    expect(row.notifiedAt).toBeNull();
    expect(await prisma.notification.count({ where: { userId: teamU.id, title: { contains: own.code } } })).toBe(0);
    const staffR = await staff.post('/tasks', task({ assigneeId: team2U.id }));
    expect(staffR.status).toBe(400);
  });
  it('meta: assigners get the user list, others only themselves', async () => {
    const a = (await recAdmin.get('/tasks/meta')).body, t = (await team.get('/tasks/meta')).body;
    expect(a.canAssign).toBe(true); expect(a.users.map((u: any) => u.id)).toEqual(expect.arrayContaining([teamU.id, team2U.id, mdU.id]));
    expect(a.users.map((u: any) => u.id)).not.toContain(inactiveU.id); expect(a.users.map((u: any) => u.id)).not.toContain(crmU.id);
    expect(t.canAssign).toBe(false); expect(t.users).toEqual([{ id: teamU.id, name: teamU.name, role: 'rec_team' }]);
    expect(t.kinds).toContain('Visa / document expiry'); expect(t.priorities).toEqual(['Normal', 'High']); expect(t.escalateAfterDays).toBe(3);
    expect(t.entities.map((e: any) => e.key)).not.toContain('contracts');
    expect((await md.get('/tasks/meta')).body.entities.map((e: any) => e.key)).toContain('contracts');
  });
  it('team members see only tasks assigned to or created by them', async () => {
    const mine = (await team.get('/tasks?pageSize=200&q=' + encodeURIComponent(P))).body.items.map((x: any) => x.id);
    expect(mine).toEqual(expect.arrayContaining([own.id, fromMd.id]));
    const other = (await team2.get('/tasks?pageSize=200&q=' + encodeURIComponent(P))).body.items.map((x: any) => x.id);
    expect(other).not.toContain(own.id); expect(other).not.toContain(fromMd.id);
    expect((await team2.get(`/tasks/${own.id}`)).status).toBe(404);
    expect((await team2.get(`/tasks/${own.id}/history`)).status).toBe(404);
    const all = (await nitija.get('/tasks?scope=all&pageSize=200&q=' + encodeURIComponent(P))).body.items.map((x: any) => x.id);
    expect(all).toEqual(expect.arrayContaining([own.id, fromMd.id]));
  });
  it('scope=mine / created filters', async () => {
    const created = (await md.get('/tasks?scope=created&pageSize=200&q=' + encodeURIComponent(P))).body.items;
    expect(created.every((x: any) => x.createdById === mdU.id)).toBe(true);
    expect(created.map((x: any) => x.id)).toContain(fromMd.id);
    const mine = (await md.get('/tasks?scope=mine&pageSize=200&q=' + encodeURIComponent(P))).body.items;
    expect(mine.every((x: any) => x.assigneeId === mdU.id)).toBe(true);
  });
  it('the assignee may edit a task given to them but cannot hand it to someone else', async () => {
    const body = { title: fromMd.title + ' (edited)', assigneeId: teamU.id, kind: 'Interview', priority: 'High', dueDate: addDaysStr(today, 5) };
    const ok = await team.put(`/tasks/${fromMd.id}`, body);
    expect(ok.status).toBe(200); expect(ok.body).toMatchObject({ kind: 'Interview', priority: 'High', dueDate: addDaysStr(today, 5) });
    const bad = await team.put(`/tasks/${fromMd.id}`, { ...body, assigneeId: team2U.id });
    expect(bad.status).toBe(400);
    expect((await team2.put(`/tasks/${fromMd.id}`, { ...body, assigneeId: team2U.id })).status).toBe(404);
    expect(ok.body.can).toEqual({ edit: true, toggle: true, delete: false });
  });
  it('reassignment by an assigner notifies the new assignee and is audited', async () => {
    const before = await prisma.notification.count({ where: { userId: team2U.id, type: 'TASK_REASSIGNED' } });
    const r = await recAdmin.put(`/tasks/${fromMd.id}`, { title: fromMd.title, assigneeId: team2U.id });
    expect(r.status).toBe(200); expect(r.body.assignee.id).toBe(team2U.id);
    expect(await prisma.notification.count({ where: { userId: team2U.id, type: 'TASK_REASSIGNED' } })).toBe(before + 1);
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'tasks', recordCode: fromMd.code, action: 'TASK_UPDATED' }, orderBy: { id: 'desc' } });
    expect(log?.text).toContain(`reassigned from ${teamU.name} to ${team2U.name}`);
    // the original assignee no longer sees it (not assignee, not creator)
    expect((await team.get(`/tasks/${fromMd.id}`)).status).toBe(404);
    // saving without changing the assignee does not notify again
    await recAdmin.put(`/tasks/${fromMd.id}`, { title: fromMd.title + ' x', assigneeId: team2U.id });
    expect(await prisma.notification.count({ where: { userId: team2U.id, type: 'TASK_REASSIGNED' } })).toBe(before + 1);
  });
  it('done / reopen by assignee, creator or assigner; others cannot', async () => {
    const d = await team.post(`/tasks/${own.id}/done`);
    expect(d.status).toBe(200); expect(d.body).toMatchObject({ status: 'Done', state: 'Done' }); expect(d.body.doneAt).toBeTruthy();
    const o = await team.post(`/tasks/${own.id}/reopen`);
    expect(o.body).toMatchObject({ status: 'Open', doneAt: null, state: 'Due today' });
    expect((await team2.post(`/tasks/${own.id}/done`)).status).toBe(404);
    expect((await md.post(`/tasks/${own.id}/done`)).body.status).toBe('Done');
    expect((await md.post(`/tasks/${fromMd.id}/done`)).status).toBe(200); // creator
    const actions = (await prisma.activityLog.findMany({ where: { workspace: ws, entity: 'tasks', recordCode: own.code } })).map((x) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['TASK_CREATED', 'TASK_DONE', 'TASK_REOPENED']));
    const h = await team.get(`/tasks/${own.id}/history`);
    expect(h.status).toBe(200); expect(h.body.map((x: any) => x.text)).toEqual(expect.arrayContaining([`Task ${own.code} completed`, `Task ${own.code} reopened`]));
  });
  it('only assigners may delete; delete is audited', async () => {
    const r = await team.del(`/tasks/${own.id}`);
    expect(r.status).toBe(403); expect(r.body.error.message).toMatch(/Only the Managing Director or Admin Manager can delete tasks/);
    expect((await recAdmin.del(`/tasks/${own.id}`)).status).toBe(204);
    expect(await prisma.task.findUnique({ where: { id: own.id } })).toBeNull();
    expect(await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'tasks', recordCode: own.code, action: 'TASK_DELETED' } })).toBeTruthy();
    expect((await recAdmin.del(`/tasks/${own.id}`)).status).toBe(404);
  });
});

describe('task state (V.taskState, escalate after 3 days — V8-Q6) and summary', () => {
  let solo: any, soloU: any; const ids: Record<string, number> = {};
  beforeAll(async () => {
    soloU = await makeUser('rec_team'); solo = await login('erp', soloU.username);
    const mk = async (k: string, dueDate: string | null) => { ids[k] = (await solo.post('/tasks', task({ assigneeId: soloU.id, dueDate }))).body.id; };
    await mk('upcoming', addDaysStr(today, 1)); await mk('today', today); await mk('overdue1', addDaysStr(today, -1)); await mk('overdue2', addDaysStr(today, -2));
    await mk('escalate', addDaysStr(today, -3)); await mk('escalate10', addDaysStr(today, -10)); await mk('none', null); await mk('done', addDaysStr(today, -5));
    await solo.post(`/tasks/${ids.done}/done`);
  });
  it('computes each state', async () => {
    const st = async (k: string) => (await solo.get(`/tasks/${ids[k]}`)).body;
    expect((await st('upcoming')).state).toBe('Upcoming'); expect((await st('today')).state).toBe('Due today');
    expect((await st('overdue1')).state).toBe('Overdue'); expect((await st('overdue2')).state).toBe('Overdue');
    const e = await st('escalate'); expect(e.state).toBe('Escalate'); expect(e.daysLate).toBe(3);
    expect((await st('none')).state).toBe('No due date'); expect((await st('done')).state).toBe('Done');
  });
  it('state filter matches the computed state', async () => {
    for (const s of ['Upcoming', 'Due today', 'Overdue', 'Escalate', 'No due date', 'Done']) {
      const items = (await solo.get(`/tasks?state=${encodeURIComponent(s)}&pageSize=200`)).body.items;
      expect(items.length).toBeGreaterThan(0); expect(items.every((x: any) => x.state === s)).toBe(true);
    }
    expect((await solo.get('/tasks?state=Escalate')).body.total).toBe(2);
    expect((await solo.get('/tasks?state=Late')).body.total).toBe(4);
  });
  it('summary counts (open, overdue incl. escalate, escalate, due today) for the user’s own scope', async () => {
    const s = (await solo.get('/tasks/summary')).body;
    expect(s).toMatchObject({ open: 7, overdue: 4, escalate: 2, dueToday: 1, done: 1, scope: 'own', escalateAfterDays: 3 });
    expect(s.mine).toMatchObject({ open: 7, overdue: 4 });
    expect((await md.get('/tasks/summary')).body.scope).toBe('all');
  });
  it('sorting by due date', async () => {
    const asc = (await solo.get('/tasks?state=Open&pageSize=200')).body.items.filter((x: any) => x.dueDate).map((x: any) => x.dueDate);
    expect(asc).toEqual([...asc].sort());
    const desc = (await solo.get('/tasks?state=Open&sort=due_desc&pageSize=200')).body.items.filter((x: any) => x.dueDate).map((x: any) => x.dueDate);
    expect(desc).toEqual([...desc].sort().reverse());
  });
  it('filters by priority, kind and assignee; search', async () => {
    await solo.post('/tasks', task({ assigneeId: soloU.id, title: `${P} findme-${soloU.id}`, priority: 'High', kind: 'Warranty' }));
    expect((await solo.get('/tasks?priority=High')).body.items.every((x: any) => x.priority === 'High')).toBe(true);
    expect((await solo.get('/tasks?kind=Warranty')).body.total).toBe(1);
    expect((await solo.get(`/tasks?q=findme-${soloU.id}`)).body.total).toBe(1);
    expect((await md.get(`/tasks?assigneeId=${soloU.id}&pageSize=200`)).body.items.every((x: any) => x.assigneeId === soloU.id)).toBe(true);
    expect((await solo.get('/tasks?state=Bogus')).status).toBe(400);
  });
});

describe('linked records', () => {
  let order: any;
  beforeAll(async () => {
    const c = await md.post('/companies', { name: `${P} Co`, city: 'Doha' }); expect(c.status).toBe(201);
    order = (await md.post('/orders', { clientId: c.body.id, trade: 'Mason', qty: 2, country: 'Nepal' })).body;
  });
  it('links to an existing order by code (id and route stored) or by id', async () => {
    const r = await team.post('/tasks', task({ assigneeId: teamU.id, linkedEntity: 'orders', linkedCode: order.code }));
    expect(r.status).toBe(201); expect(r.body).toMatchObject({ linkedEntity: 'orders', linkedCode: order.code, linkedId: order.id, linkRoute: `/orders/${order.id}`, linkLabel: 'Order' });
    const r2 = await team.post('/tasks', task({ assigneeId: teamU.id, linkedEntity: 'orders', linkedId: order.id }));
    expect(r2.body.linkedCode).toBe(order.code);
  });
  it('refuses links to records that do not exist, unknown types, or contracts without permission', async () => {
    const r = await team.post('/tasks', task({ assigneeId: teamU.id, linkedEntity: 'orders', linkedCode: 'ORD-NOPE-999' }));
    expect(r.status).toBe(400); expect(r.body.error.details.linkedCode).toMatch(/not found/);
    expect((await team.post('/tasks', task({ assigneeId: teamU.id, linkedEntity: 'spaceships', linkedCode: 'X' }))).status).toBe(400);
    expect((await team.post('/tasks', task({ assigneeId: teamU.id, linkedEntity: 'orders' }))).status).toBe(400);
    const ct = await prisma.contract.create({ data: { workspace: ws, code: `CT-${P}`.slice(0, 20), division: 'labour', title: 'x' } });
    const c1 = await team.post('/tasks', task({ assigneeId: teamU.id, linkedEntity: 'contracts', linkedId: ct.id }));
    expect(c1.status).toBe(400); expect(c1.body.error.details.linkedEntity).toBeTruthy();
    const c2 = await md.post('/tasks', task({ assigneeId: mdU.id, linkedEntity: 'contracts', linkedId: ct.id }));
    expect(c2.status).toBe(201); expect(c2.body.linkRoute).toBe(`/contracts/${ct.id}`);
    await prisma.task.delete({ where: { id: c2.body.id } }); await prisma.contract.delete({ where: { id: ct.id } });
  });
  it('a record in another workspace is not found', async () => {
    // md may switch workspace; the demo order does not exist in "live"
    const live = await md.post('/tasks', task({ assigneeId: mdU.id, linkedEntity: 'orders', linkedId: order.id }), { 'X-Workspace': 'live' });
    expect(live.status).toBe(400); expect(live.body.error.details.linkedCode).toMatch(/not found/);
  });
  it('without a type the related record stays free text (Next.js behaviour)', async () => {
    const r = await team.post('/tasks', task({ assigneeId: teamU.id, linkedCode: 'ORD-1001' }));
    expect(r.status).toBe(201); expect(r.body).toMatchObject({ linkedEntity: '', linkedCode: 'ORD-1001', linkedId: null, linkRoute: '' });
  });
});

describe('reminders from the records', () => {
  let ct: any, dc: any, client: any, vac: any, pl: any, fee: any;
  beforeAll(async () => {
    client = await prisma.client.create({ data: { workspace: ws, name: `${P} Rem Co`, nameKey: `${P} rem co`.toLowerCase() } });
    ct = await prisma.contract.create({ data: { workspace: ws, code: `CR-${uid()}`, division: 'labour', title: 'Supply', clientId: client.id, expiryDate: new Date(`${addDaysStr(today, 5)}T00:00:00Z`) } });
    const handover = addDaysStr(addMonthsStr(today, -9), 10); // guarantee (9 months) ends in ~10 days
    dc = await prisma.domesticCase.create({ data: { workspace: ws, code: `DR-${uid()}`, origin: 'Kenya', customer: `${P} Sponsor`, handoverDate: new Date(`${handover}T00:00:00Z`) } });
    vac = await prisma.corporateVacancy.create({ data: { workspace: ws, code: `VR-${uid()}`, clientId: client.id, title: 'Accountant' } });
    pl = await prisma.corporatePlacement.create({ data: { workspace: ws, code: `PR-${uid()}`, vacancyId: vac.id, candidateName: 'A', joiningDate: new Date(`${addDaysStr(today, -60)}T00:00:00Z`) } });
    fee = await prisma.placementFee.create({ data: { workspace: ws, placementId: pl.id, basicSalary: 10000, basis: 'one', feeAmount: 10000, dueMonths: 1 } });
  });
  afterAll(async () => {
    await prisma.placementFee.delete({ where: { id: fee.id } }); await prisma.corporatePlacement.delete({ where: { id: pl.id } }); await prisma.corporateVacancy.delete({ where: { id: vac.id } });
    await prisma.contract.delete({ where: { id: ct.id } }); await prisma.domesticCase.delete({ where: { id: dc.id } });
  });
  const has = (items: any[], s: string) => items.some((x) => x.what.includes(s));
  it('md sees contract, domestic guarantee and overdue placement fee reminders', async () => {
    const r = await md.get('/tasks/reminders');
    expect(r.status).toBe(200);
    const items = r.body.items;
    const c = items.find((x: any) => x.what.includes(ct.code)); expect(c).toMatchObject({ level: 'Within 7 days', owner: 'Document controller', link: `/contracts/${ct.id}` });
    const d = items.find((x: any) => x.what.includes(dc.code)); expect(d).toMatchObject({ level: 'Within 30 days', owner: 'Domestic case manager', link: `/domestic/${dc.id}` });
    const f = items.find((x: any) => x.what.includes(pl.code)); expect(f).toMatchObject({ level: 'Overdue', owner: 'Management only' }); expect(f.what).toContain('QAR 10000 outstanding');
    expect(items.map((x: any) => x.when)).toEqual([...items.map((x: any) => x.when)].sort((a: string, b: string) => a.localeCompare(b)));
  });
  it('money reminders need erp.finance; contract reminders need erp.contracts.view', async () => {
    const a = (await recAdmin.get('/tasks/reminders')).body.items; // finance yes, contracts no
    expect(has(a, pl.code)).toBe(true); expect(has(a, ct.code)).toBe(false); expect(has(a, dc.code)).toBe(true);
    const t = (await team.get('/tasks/reminders')).body.items;
    expect(has(t, pl.code)).toBe(false); expect(has(t, ct.code)).toBe(false); expect(has(t, dc.code)).toBe(true);
    expect(t.some((x: any) => x.owner === 'Management only')).toBe(false);
  });
  it('computed alerts (computeAlerts) are included with their ERP page link', async () => {
    const items = (await md.get('/tasks/reminders')).body.items;
    for (const x of items.filter((i: any) => i.when === 'Now')) { expect(x.what).toMatch(/\(\d+\)$/); expect(x.level).toBe('Pending'); }
  });
  it('reminders are read-only: no tasks are created by reading them', async () => {
    const before = await prisma.task.count({ where: { workspace: ws } });
    await md.get('/tasks/reminders');
    expect(await prisma.task.count({ where: { workspace: ws } })).toBe(before);
  });
});

describe('authentication', () => {
  it('requires an ERP login', async () => {
    const { app } = await import('./helpers');
    const request = (await import('supertest')).default;
    expect((await request(app).get('/api/erp/tasks')).status).toBe(401);
  });
});
