import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { makeUser, login, uid } from './helpers';

/** Demand letters module (/api/erp/demand-letters) – mirrors Next.js saveDemand / deleteSimple('demands'). */
let admin: any, team: any, md: any, crm: any;
const ws = 'demo';
const T = `T-demand-${uid()}`;
const pdf = (tag = uid()) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
const up = (s: any, id: number, buf: Buffer, name: string, fields: Record<string, string> = {}) => {
  let r = s.agent.post(`/api/erp/demand-letters/${id}/documents`).set('Authorization', `Bearer ${s.token}`);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', buf, name);
};
const file = (s: any, app: 'erp' | 'crm', id: number) => s.agent.get(`/api/${app}/files/${id}`).set('Authorization', `Bearer ${s.token}`);
const logs = (id: number) => prisma.activityLog.findMany({ where: { workspace: ws, entity: 'demands', entityId: String(id) }, orderBy: { id: 'asc' } });

let coA: any, coB: any, orderA: any, orderB: any;
beforeAll(async () => {
  const [ra, rt, m, ma] = await Promise.all([makeUser('rec_admin'), makeUser('rec_team'), makeUser('md'), makeUser('mkt_admin')]);
  admin = await login('erp', ra.username!); team = await login('erp', rt.username!); md = await login('erp', m.username!); crm = await login('crm', ma.username!);
  coA = (await admin.post('/companies', { name: `${T} Co A`, city: 'Doha' })).body;
  coB = (await admin.post('/companies', { name: `${T} Co B`, city: 'Doha' })).body;
  orderA = (await admin.post('/orders', { clientId: coA.id, trade: 'Mason', qty: 10, country: 'Nepal' })).body;
  orderB = (await admin.post('/orders', { clientId: coB.id, trade: 'Driver', qty: 5, country: 'India' })).body;
  expect(orderA.id && orderB.id).toBeTruthy();
});
afterAll(async () => { await prisma.$disconnect(); });

describe('create / read / update', () => {
  let dl: any;
  it('creates DL-n from the shared demand counter with Next.js defaults (Received, signed No) and writes an audit row', async () => {
    const before = await prisma.counter.findUnique({ where: { workspace_kind: { workspace: ws, kind: 'demand' } } });
    const r = await team.post('/demand-letters', { clientId: coA.id, orderId: orderA.id, letterDate: '2026-11-02', countries: 'Nepal, India', trades: 'Mason, Helper', quantities: 'Mason 6, Helper 4', nationality: 'Nepali', salaryBenefits: 'QAR 1200 + food', agencyAllocation: 'Agency X 6', notes: `${T} first` });
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^DL-\d{4,}$/);
    expect(r.body.status).toBe('Received'); expect(r.body.signed).toBe('No');
    expect(r.body.createdById).toBe(team.user.id);
    const after = await prisma.counter.findUniqueOrThrow({ where: { workspace_kind: { workspace: ws, kind: 'demand' } } });
    expect(after.next).toBeGreaterThan(before?.next ?? 1001);
    expect(Number(r.body.code.slice(3))).toBe(after.next - 1);
    dl = r.body;
    const l = await logs(dl.id);
    expect(l).toHaveLength(1); expect(l[0].action).toBe('DEMAND_CREATED'); expect(l[0].recordCode).toBe(dl.code); expect(l[0].client).toBe(coA.name); expect(l[0].text).toBe(`Demand letter ${dl.code} added`);
  });
  it('reads the detail with client, order, documents and creator', async () => {
    const r = await team.get(`/demand-letters/${dl.id}`);
    expect(r.status).toBe(200);
    expect(r.body.client.name).toBe(coA.name); expect(r.body.order.code).toBe(orderA.code);
    expect(r.body.documents).toEqual([]); expect(r.body.createdBy).toBe(team.user.name);
    expect(r.body.letterDate.slice(0, 10)).toBe('2026-11-02');
  });
  it('updates fields, keeps untouched ones, unlinks the order and logs the status change', async () => {
    const r = await team.put(`/demand-letters/${dl.id}`, { clientId: coA.id, orderId: null, trades: 'Mason', signed: 'yes', status: 'under review' });
    expect(r.status).toBe(200);
    expect(r.body.orderId).toBeNull(); expect(r.body.trades).toBe('Mason'); expect(r.body.countries).toBe('Nepal, India');
    expect(r.body.signed).toBe('Yes'); expect(r.body.status).toBe('Under Review'); expect(r.body.updatedAt).toBeTruthy();
    const l = await logs(dl.id);
    expect(l.at(-1)!.text).toBe(`Demand letter ${dl.code} updated (status Received → Under Review)`);
  });
  it('status change endpoint: allowed values only, same status refused, audit "A → B"', async () => {
    expect((await team.put(`/demand-letters/${dl.id}/status`, { status: 'Rejected' })).status).toBe(400);
    expect((await team.put(`/demand-letters/${dl.id}/status`, { status: 'Under Review' })).status).toBe(409);
    const r = await team.put(`/demand-letters/${dl.id}/status`, { status: 'Approved' });
    expect(r.status).toBe(200); expect(r.body.status).toBe('Approved');
    const l = await logs(dl.id);
    expect(l.at(-1)!.action).toBe('DEMAND_STATUS'); expect(l.at(-1)!.text).toBe(`${dl.code}: Under Review → Approved`);
  });
  it('history lists API rows and Next.js rows (record code only, no entityId)', async () => {
    await prisma.activityLog.create({ data: { workspace: ws, entity: 'demands', recordCode: dl.code, client: coA.name, text: `Demand letter ${dl.code} updated` } });
    const h = await team.get(`/demand-letters/${dl.id}/history`);
    expect(h.status).toBe(200);
    expect(h.body.length).toBe(4);
    expect(h.body.map((x: any) => x.action)).toEqual(expect.arrayContaining(['DEMAND_CREATED', 'DEMAND_UPDATED', 'DEMAND_STATUS', '']));
  });
});

describe('validation and link rules', () => {
  it('requires a client; rejects unknown status / signed values and over-long text', async () => {
    const r = await team.post('/demand-letters', { trades: 'x' });
    expect(r.status).toBe(400); expect(r.body.error.details.clientId).toBeTruthy();
    expect((await team.post('/demand-letters', { clientId: coA.id, status: 'Expired' })).status).toBe(400);
    expect((await team.post('/demand-letters', { clientId: coA.id, signed: 'Maybe' })).status).toBe(400);
    expect((await team.post('/demand-letters', { clientId: coA.id, trades: 'x'.repeat(201) })).status).toBe(400);
    expect((await team.post('/demand-letters', { clientId: coA.id, letterDate: '02/11/2026' })).status).toBe(400);
  });
  it('client must exist; order must exist and belong to the same client (server-side)', async () => {
    expect((await team.post('/demand-letters', { clientId: 999999999 })).status).toBe(400);
    expect((await team.post('/demand-letters', { clientId: coA.id, orderId: 999999999 })).body.error.details.orderId).toBe('Order not found');
    const cross = await team.post('/demand-letters', { clientId: coA.id, orderId: orderB.id });
    expect(cross.status).toBe(400); expect(cross.body.error.details.orderId).toMatch(/another client/);
    const ok = await team.post('/demand-letters', { clientId: coA.id, orderId: orderA.id });
    expect(ok.status).toBe(201);
    // edit: linking another client's order, or moving to a client without moving the order, is refused
    expect((await team.put(`/demand-letters/${ok.body.id}`, { orderId: orderB.id })).status).toBe(400);
    expect((await team.put(`/demand-letters/${ok.body.id}`, { clientId: coB.id })).status).toBe(400);
    const moved = await team.put(`/demand-letters/${ok.body.id}`, { clientId: coB.id, orderId: orderB.id });
    expect(moved.status).toBe(200); expect(moved.body.clientId).toBe(coB.id); expect(moved.body.orderId).toBe(orderB.id);
  });
  it('an archived client cannot get new demand letters', async () => {
    const c = (await admin.post('/companies', { name: `${T} Archived Co`, city: 'Doha' })).body;
    const keep = await team.post('/demand-letters', { clientId: c.id });
    expect(keep.status).toBe(201);
    expect((await admin.post(`/companies/${c.id}/archive`, { reason: 'test' })).status).toBe(200);
    const r = await team.post('/demand-letters', { clientId: c.id });
    expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/archived/);
    // moving an existing letter to the archived client is refused; correcting a letter of that client is still possible
    const other = (await team.post('/demand-letters', { clientId: coA.id })).body;
    expect((await team.put(`/demand-letters/${other.id}`, { clientId: c.id })).status).toBe(409);
    expect((await team.put(`/demand-letters/${keep.body.id}`, { notes: 'corrected' })).status).toBe(200);
  });
  it('404 for unknown ids', async () => {
    expect((await team.get('/demand-letters/999999999')).status).toBe(404);
    expect((await team.put('/demand-letters/999999999/status', { status: 'Approved' })).status).toBe(404);
  });
});

describe('list, filters, sorting, CSV, summary', () => {
  let c: any; const ids: number[] = [];
  beforeAll(async () => {
    c = (await admin.post('/companies', { name: `${T} List Co`, city: 'Doha' })).body;
    for (const [d, st, sg, tr] of [['2026-01-10', 'Received', 'No', 'Welder'], ['2026-03-10', 'Under Review', 'Yes', 'Plumber'], ['2026-02-10', 'Approved', 'Yes', 'Welder']]) {
      ids.push((await team.post('/demand-letters', { clientId: c.id, letterDate: d, status: st, signed: sg, trades: tr, countries: 'Kenya' })).body.id);
    }
  });
  it('filters by client, status, signed and searches trades / countries / client / code', async () => {
    const all = (await team.get(`/demand-letters?clientId=${c.id}`)).body;
    expect(all.total).toBe(3);
    expect((await team.get(`/demand-letters?clientId=${c.id}&status=Approved`)).body.items.map((x: any) => x.id)).toEqual([ids[2]]);
    expect((await team.get(`/demand-letters?clientId=${c.id}&signed=Yes`)).body.total).toBe(2);
    expect((await team.get(`/demand-letters?clientId=${c.id}&q=Plumber`)).body.items.map((x: any) => x.id)).toEqual([ids[1]]);
    expect((await team.get(`/demand-letters?q=${encodeURIComponent(`${T} List Co`)}`)).body.total).toBe(3);
    const code = all.items[0].code;
    expect((await team.get(`/demand-letters?q=${code}`)).body.items[0].code).toBe(code);
    expect((await team.get(`/demand-letters?orderId=${orderA.id}`)).body.items.every((x: any) => x.orderId === orderA.id)).toBe(true);
  });
  it('sorts by letter date and pages', async () => {
    expect((await team.get(`/demand-letters?clientId=${c.id}&sort=date_desc`)).body.items.map((x: any) => x.id)).toEqual([ids[1], ids[2], ids[0]]);
    expect((await team.get(`/demand-letters?clientId=${c.id}&sort=date_asc`)).body.items.map((x: any) => x.id)).toEqual([ids[0], ids[2], ids[1]]);
    const p = (await team.get(`/demand-letters?clientId=${c.id}&pageSize=2&page=2`)).body;
    expect(p.items).toHaveLength(1); expect(p.pages).toBe(2);
    expect((await team.get('/demand-letters?sort=bogus')).status).toBe(400);
  });
  it('exports CSV', async () => {
    const r = await team.get(`/demand-letters?clientId=${c.id}&format=csv`);
    expect(r.status).toBe(200); expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.text).toContain('Reference'); expect(r.text).toContain('Welder'); expect(r.text.split('\r\n')).toHaveLength(4);
  });
  it('summary counts Received / Under Review (archived letters excluded)', async () => {
    const s1 = (await team.get('/demand-letters/summary')).body;
    expect(s1).toEqual(expect.objectContaining({ received: expect.any(Number), underReview: expect.any(Number), approved: expect.any(Number), total: expect.any(Number) }));
    const extra = (await team.post('/demand-letters', { clientId: c.id, status: 'Under Review' })).body;
    const s2 = (await team.get('/demand-letters/summary')).body;
    expect(s2.underReview).toBe(s1.underReview + 1);
    await admin.post(`/demand-letters/${extra.id}/archive`, { reason: 'dup' });
    expect((await team.get('/demand-letters/summary')).body.underReview).toBe(s1.underReview);
  });
  it('meta returns the Next.js status list', async () => {
    expect((await team.get('/demand-letters/meta')).body.statuses).toEqual(['Received', 'Under Review', 'Approved']);
  });
});

describe('documents (scanned / signed letter, versioned)', () => {
  let dl: any, v1: any, v2: any;
  beforeAll(async () => { dl = (await team.post('/demand-letters', { clientId: coA.id, orderId: orderA.id })).body; });
  it('upload → v1, replace → v2 with history kept; audit rows written', async () => {
    const a = await up(team, dl.id, pdf(), 'letter.pdf');
    expect(a.status).toBe(201); expect(a.body.version).toBe(1); expect(a.body.category).toBe('DEMAND_LETTER'); v1 = a.body;
    const b = await up(team, dl.id, pdf(), 'letter-signed.pdf', { note: 'signed copy' });
    expect(b.status).toBe(201); expect(b.body.version).toBe(2); v2 = b.body;
    const d = (await team.get(`/demand-letters/${dl.id}`)).body;
    expect(d.documents.map((x: any) => [x.version, x.isCurrent])).toEqual([[2, true], [1, false]]);
    expect(d.documents[0].uploadedBy).toBe(team.user.name); expect(d.documents[0].file.originalName).toBe('letter-signed.pdf');
    expect(d._count.documents).toBe(1);
    const l = await logs(dl.id);
    expect(l.filter((x) => x.action === 'DOCUMENT_UPLOADED')).toHaveLength(2);
  });
  it('rejects missing files, unknown categories and non-document content', async () => {
    const none = await team.agent.post(`/api/erp/demand-letters/${dl.id}/documents`).set('Authorization', `Bearer ${team.token}`).field('note', 'x');
    expect(none.status).toBe(400);
    expect((await up(team, dl.id, pdf(), 'x.pdf', { category: 'PASSPORT' })).status).toBe(400);
    expect((await up(team, dl.id, Buffer.from('MZ\x90\x00 not a document'), 'x.exe')).status).toBe(400);
  });
  it('ERP users open every version; CRM users cannot', async () => {
    for (const s of [team, admin, md]) { expect((await file(s, 'erp', v1.fileId)).status).toBe(200); expect((await file(s, 'erp', v2.fileId)).status).toBe(200); }
    expect((await file(crm, 'crm', v2.fileId)).status).toBe(403);
  });
  it('a letter with documents cannot be deleted (archive instead)', async () => {
    const r = await admin.del(`/demand-letters/${dl.id}`);
    expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/archive it instead/);
    expect(await prisma.demandLetter.findUnique({ where: { id: dl.id } })).toBeTruthy();
  });
});

describe('archive / restore / delete permissions', () => {
  let dl: any;
  beforeAll(async () => { dl = (await team.post('/demand-letters', { clientId: coA.id })).body; });
  it('archive: admin only, reason required, hidden from list, read-only while archived', async () => {
    expect((await team.post(`/demand-letters/${dl.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await admin.post(`/demand-letters/${dl.id}/archive`, {})).status).toBe(400);
    const r = await admin.post(`/demand-letters/${dl.id}/archive`, { reason: 'Client withdrew' });
    expect(r.status).toBe(200); expect(r.body.archiveReason).toBe('Client withdrew'); expect(r.body.archivedById).toBe(admin.user.id);
    expect((await admin.post(`/demand-letters/${dl.id}/archive`, { reason: 'again' })).status).toBe(409);
    expect((await team.get(`/demand-letters?clientId=${coA.id}`)).body.items.map((x: any) => x.id)).not.toContain(dl.id);
    expect((await team.get(`/demand-letters?clientId=${coA.id}&archived=1`)).body.items.map((x: any) => x.id)).toContain(dl.id);
    const d = (await team.get(`/demand-letters/${dl.id}`)).body;
    expect(d.archivedBy).toBe(admin.user.name);
    expect((await team.put(`/demand-letters/${dl.id}`, { trades: 'x' })).status).toBe(409);
    expect((await team.put(`/demand-letters/${dl.id}/status`, { status: 'Approved' })).status).toBe(409);
    expect((await up(team, dl.id, pdf(), 'a.pdf')).status).toBe(409);
  });
  it('restore: admin only (md too), audit trail', async () => {
    expect((await team.post(`/demand-letters/${dl.id}/restore`)).status).toBe(403);
    const r = await md.post(`/demand-letters/${dl.id}/restore`);
    expect(r.status).toBe(200); expect(r.body.archivedAt).toBeNull(); expect(r.body.archiveReason).toBeNull();
    expect((await md.post(`/demand-letters/${dl.id}/restore`)).status).toBe(409);
    const acts = (await logs(dl.id)).map((x) => x.action);
    expect(acts).toEqual(expect.arrayContaining(['DEMAND_ARCHIVED', 'DEMAND_RESTORED']));
  });
  it('delete: admin only; letter without documents is removed and the delete is logged', async () => {
    expect((await team.del(`/demand-letters/${dl.id}`)).status).toBe(403);
    const r = await admin.del(`/demand-letters/${dl.id}`);
    expect(r.status).toBe(200);
    expect(await prisma.demandLetter.findUnique({ where: { id: dl.id } })).toBeNull();
    expect((await logs(dl.id)).at(-1)!.action).toBe('DEMAND_DELETED');
    expect((await admin.del(`/demand-letters/${dl.id}`)).status).toBe(404);
  });
});
