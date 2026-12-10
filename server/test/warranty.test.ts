import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { localDate, addDaysStr } from '../src/lib/dates';
import { addMonths } from '../../src/lib/util';
import { makeUser, login, uid } from './helpers';

/** Warranty / replacement module (/api/erp/warranty) — mirrors the Next.js saveWarranty / advanceStatus / delete rules. */
const ws = 'demo';
const tag = `T-warranty-${uid()}`;
const pdf = (t = uid()) => Buffer.from(`%PDF-1.4\n% ${t}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
let admin: any, team: any, md: any, crm: any;
let company: any, otherCompany: any, order: any, otherOrder: any, cand: any, cand2: any, domestic: any;
const up = (s: any, id: number, category: string, buf: Buffer, name: string) =>
  s.agent.post(`/api/erp/warranty/${id}/documents`).set('Authorization', `Bearer ${s.token}`).field('category', category).attach('file', buf, name);
const t0 = localDate();
const day = (n: number) => addDaysStr(t0, n);
const iso = (d: unknown) => (d ? String(d).slice(0, 10) : null);
const create = async (s: any, b: Record<string, unknown>) => s.post('/warranty', { division: 'Labour', issue: `${tag} issue`, ...b });

beforeAll(async () => {
  const [ra, rt, m, ma] = await Promise.all([makeUser('rec_admin'), makeUser('rec_team'), makeUser('md'), makeUser('mkt_admin')]);
  admin = await login('erp', ra.username!); team = await login('erp', rt.username!); md = await login('erp', m.username!); crm = await login('crm', ma.username!);
  company = (await admin.post('/companies', { name: `${tag} Co A`, city: 'Doha' })).body;
  otherCompany = (await admin.post('/companies', { name: `${tag} Co B`, city: 'Doha' })).body;
  order = (await admin.post('/orders', { clientId: company.id, trade: 'Mason', qty: 2, country: 'Nepal' })).body;
  otherOrder = (await admin.post('/orders', { clientId: otherCompany.id, trade: 'Driver', qty: 1, country: 'Nepal' })).body;
  cand = (await admin.post('/candidates', { orderId: order.id, name: `${tag} Worker One`, country: 'Nepal' })).body;
  cand2 = (await admin.post('/candidates', { orderId: order.id, name: `${tag} Worker Two`, country: 'Nepal' })).body;
  expect([company.id, otherCompany.id, order.id, otherOrder.id, cand.id, cand2.id].every(Boolean)).toBe(true);
  domestic = await prisma.domesticCase.create({ data: { workspace: ws, code: `DW-T${uid()}`, customer: `${tag} Sponsor`, origin: 'Philippines' } });
});
afterAll(async () => { await prisma.$disconnect(); });

describe('create (Next.js saveWarranty rules)', () => {
  it('labour case with a registered company: WR- code from 101, status Pending, expiry = start + 3 months (illustrative), audited', async () => {
    const r = await create(team, { clientId: company.id, candidateId: cand.id, warrantyStart: '2031-01-31' });
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^WR-\d{3,}$/);
    expect(Number(r.body.code.slice(3))).toBeGreaterThanOrEqual(101);
    expect(r.body).toMatchObject({ division: 'Labour', clientId: company.id, clientLabel: '', candidateId: cand.id, status: 'Pending', createdById: team.user.id });
    expect(iso(r.body.warrantyExpiry)).toBe(addMonths('2031-01-31', 3)); // 2031-04-30 (day clamped like the Next.js helper)
    expect(iso(r.body.warrantyExpiry)).toBe('2031-04-30');
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'warranties', action: 'WARRANTY_CREATED', entityId: String(r.body.id) } });
    expect(log).toMatchObject({ recordCode: r.body.code, client: company.name, app: 'ERP', text: `Warranty case ${r.body.code} opened` });
  });
  it('a typed expiry is kept (overwrites the illustrative default)', async () => {
    const r = await create(team, { clientId: company.id, warrantyStart: '2031-01-01', warrantyExpiry: '2031-12-31' });
    expect(r.status).toBe(201); expect(iso(r.body.warrantyExpiry)).toBe('2031-12-31');
  });
  it('a typed client name that matches a registered company is linked; any other name stays a household label', async () => {
    const linked = await create(team, { clientLabel: company.name.toUpperCase() });
    expect(linked.status).toBe(201); expect(linked.body).toMatchObject({ clientId: company.id, clientLabel: '' });
    const house = await create(team, { division: 'Domestic', clientLabel: `${tag} Household Al-Test`, warrantyStart: '2031-02-01' });
    expect(house.status).toBe(201);
    expect(house.body).toMatchObject({ clientId: null, clientLabel: `${tag} Household Al-Test`, division: 'Domestic' });
    expect(house.body.warrantyExpiry).toBeNull(); // domestic: no automatic period (OQ-8)
  });
  it('validation: required fields, client, unknown candidate, expiry before start, claim type list, date order', async () => {
    const a = await team.post('/warranty', {});
    expect(a.status).toBe(400); expect(a.body.error.details).toHaveProperty('division'); expect(a.body.error.details).toHaveProperty('issue');
    expect((await create(team, { status: 'Done' })).status).toBe(400);
    const noClient = await create(team, {});
    expect(noClient.status).toBe(400); expect(noClient.body.error.details.clientLabel).toBeTruthy();
    const badCand = await create(team, { clientId: company.id, candidateId: 999999999 });
    expect(badCand.status).toBe(400); expect(badCand.body.error.details.candidateId).toMatch(/not found/);
    const exp = await create(team, { clientId: company.id, warrantyStart: '2031-05-10', warrantyExpiry: '2031-05-01' });
    expect(exp.status).toBe(400); expect(exp.body.error.details.warrantyExpiry).toBe('Expiry cannot be before start.');
    expect((await create(team, { clientId: company.id, claimType: 'Compensation' })).status).toBe(400);
    const res = await create(team, { clientId: company.id, complaintDate: '2031-03-10', resolvedAt: '2031-03-01' });
    expect(res.status).toBe(400); expect(res.body.error.details.resolvedAt).toBeTruthy();
    const cmp = await create(team, { clientId: company.id, warrantyStart: '2031-03-10', complaintDate: '2031-03-01' });
    expect(cmp.status).toBe(400); expect(cmp.body.error.details.complaintDate).toBeTruthy();
    expect((await create(team, { clientId: company.id, issue: 'x'.repeat(191) })).status).toBe(400);
    const ok = await create(team, { clientId: company.id, claimType: 'Replacement', complaintDate: '2031-03-01', resolvedAt: '2031-03-05', resolution: 'Worker replaced', notes: 'n' });
    expect(ok.status).toBe(201); expect(ok.body).toMatchObject({ claimType: 'Replacement', resolution: 'Worker replaced', notes: 'n' });
  });
  it('order link: must belong to the same registered client', async () => {
    const other = await create(team, { clientId: company.id, orderId: otherOrder.id });
    expect(other.status).toBe(400); expect(other.body.error.details.orderId).toMatch(/same client/);
    const house = await create(team, { clientLabel: `${tag} Someone`, orderId: order.id });
    expect(house.status).toBe(400); expect(house.body.error.details.orderId).toMatch(/registered company/);
    expect((await create(team, { clientId: company.id, orderId: 999999999 })).status).toBe(400);
    const ok = await create(team, { clientId: company.id, orderId: order.id });
    expect(ok.status).toBe(201); expect(ok.body.orderId).toBe(order.id);
  });
  it('domestic sponsor case link: only on a Domestic case, must exist', async () => {
    const lab = await create(team, { clientId: company.id, domesticCaseId: domestic.id });
    expect(lab.status).toBe(400); expect(lab.body.error.details.domesticCaseId).toMatch(/Domestic warranty/);
    expect((await create(team, { division: 'Domestic', clientLabel: 'House', domesticCaseId: 999999999 })).status).toBe(400);
    const ok = await create(team, { division: 'Domestic', clientLabel: `${tag} House 2`, domesticCaseId: domestic.id });
    expect(ok.status).toBe(201); expect(ok.body.domesticCaseId).toBe(domestic.id);
    const lookup = (await team.get(`/warranty/lookup/domestic?q=${encodeURIComponent(domestic.code)}`)).body;
    expect(lookup.map((d: any) => d.id)).toContain(domestic.id);
  });
  it('an archived company cannot get a new warranty case', async () => {
    const co = (await admin.post('/companies', { name: `${tag} Archived Co` })).body;
    expect((await admin.post(`/companies/${co.id}/archive`, { reason: 'test' })).status).toBe(200);
    expect((await create(team, { clientId: co.id })).status).toBe(409);
  });
});

describe('update, next step, replacement', () => {
  let w: any;
  beforeAll(async () => { w = (await create(team, { clientId: company.id, candidateId: cand.id, warrantyStart: '2031-06-15' })).body; });
  it('partial update keeps other fields; a cleared labour expiry is recalculated; status change is in the audit text', async () => {
    const r = await team.put(`/warranty/${w.id}`, { status: 'Under Review', warrantyExpiry: '', claimType: 'Refund' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: 'Under Review', claimType: 'Refund', candidateId: cand.id, clientId: company.id });
    expect(iso(r.body.warrantyExpiry)).toBe('2031-09-15');
    expect(r.body.updatedAt).toBeTruthy();
    const log = await prisma.activityLog.findFirst({ where: { action: 'WARRANTY_UPDATED', entityId: String(w.id) }, orderBy: { id: 'desc' } });
    expect(log!.text).toContain('status Pending → Under Review');
    expect(log!.text).toContain('claim type');
    expect((await team.put(`/warranty/${w.id}`, { warrantyExpiry: '2031-01-01' })).status).toBe(400);
    expect((await team.put('/warranty/999999999', { issue: 'x' })).status).toBe(404);
  });
  it('switching the client to a household label clears the company link (order link then refused)', async () => {
    const x = (await create(team, { clientId: company.id, orderId: order.id })).body;
    expect((await team.put(`/warranty/${x.id}`, { clientLabel: `${tag} Family` })).status).toBe(400); // order still linked
    const r = await team.put(`/warranty/${x.id}`, { clientLabel: `${tag} Family`, orderId: null });
    expect(r.status).toBe(200); expect(r.body).toMatchObject({ clientId: null, clientLabel: `${tag} Family`, orderId: null });
  });
  it('"next step" moves one status at a time, refuses a stale confirmation and stops at Closed', async () => {
    const stale = await team.post(`/warranty/${w.id}/advance`, { expected: 'Pending' });
    expect(stale.status).toBe(409);
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) { const r = await team.post(`/warranty/${w.id}/advance`); expect(r.status).toBe(200); seen.push(r.body.status); }
    expect(seen).toEqual(['Evidence Recorded', 'Decision Made', 'Agency Coordinated', 'Closed']);
    const last = await team.post(`/warranty/${w.id}/advance`);
    expect(last.status).toBe(409); expect(last.body.error.message).toBe('Already at the last step.');
    const logs = await prisma.activityLog.findMany({ where: { action: 'WARRANTY_STATUS', entityId: String(w.id) }, orderBy: { id: 'asc' } });
    expect(logs.map((l) => l.text)).toEqual([`${w.code}: Under Review → Evidence Recorded`, `${w.code}: Evidence Recorded → Decision Made`, `${w.code}: Decision Made → Agency Coordinated`, `${w.code}: Agency Coordinated → Closed`]);
    const d = (await team.get(`/warranty/${w.id}`)).body;
    expect(d.nextStatus).toBeNull(); expect(d.expiry.state).toBeNull(); // no expiry badge on a Closed case
  });
  it('replacement candidate: recorded link only – must exist and differ from the original; unlink', async () => {
    expect((await team.post(`/warranty/${w.id}/replacement`, { candidateId: 999999999 })).status).toBe(400);
    const same = await team.post(`/warranty/${w.id}/replacement`, { candidateId: cand.id });
    expect(same.status).toBe(400); expect(same.body.error.details.candidateId).toMatch(/different/);
    const r = await team.post(`/warranty/${w.id}/replacement`, { candidateId: cand2.id });
    expect(r.status).toBe(200); expect(r.body.replacementCandidateId).toBe(cand2.id);
    expect((await team.post(`/warranty/${w.id}/replacement`, { candidateId: cand2.id })).status).toBe(409);
    const d = (await team.get(`/warranty/${w.id}`)).body;
    expect(d.candidate).toMatchObject({ id: cand.id, code: cand.code });
    expect(d.replacementCandidate).toMatchObject({ id: cand2.id, code: cand2.code, client: { id: company.id } });
    expect(d.deleteBlockers.join(' ')).toMatch(/replacement/);
    const un = await team.del(`/warranty/${w.id}/replacement`);
    expect(un.status).toBe(200); expect(un.body.replacementCandidateId).toBeNull();
    expect((await team.del(`/warranty/${w.id}/replacement`)).status).toBe(409);
    const acts = (await prisma.activityLog.findMany({ where: { entityId: String(w.id), action: { startsWith: 'WARRANTY_REPLACEMENT' } } })).map((l) => l.action);
    expect(acts).toEqual(['WARRANTY_REPLACEMENT_LINKED', 'WARRANTY_REPLACEMENT_UNLINKED']);
  });
});

describe('list, filters, CSV, summary, alerts', () => {
  let soon: any, expired: any, later: any, closed: any, dom: any;
  const q = (extra = '') => team.get(`/warranty?q=${encodeURIComponent(tag + '-L')}${extra}`);
  beforeAll(async () => {
    const mk = (b: Record<string, unknown>) => create(team, { clientId: company.id, issue: `${tag}-L list`, ...b }).then((r: any) => { expect(r.status).toBe(201); return r.body; });
    soon = await mk({ warrantyStart: day(-60), warrantyExpiry: day(10) });
    expired = await mk({ warrantyStart: day(-100), warrantyExpiry: day(-5) });
    later = await mk({ warrantyStart: day(-1), warrantyExpiry: day(200) });
    closed = await mk({ warrantyStart: day(-60), warrantyExpiry: day(5), status: 'Closed' });
    dom = (await create(team, { division: 'Domestic', clientLabel: `${tag} Fam`, issue: `${tag}-L domestic` })).body;
  });
  it('search + division / status filters + paging', async () => {
    const all = (await q()).body;
    expect(all.total).toBe(5);
    expect((await q('&division=Domestic')).body.items.map((x: any) => x.id)).toEqual([dom.id]);
    expect((await q('&status=Closed')).body.items.map((x: any) => x.id)).toEqual([closed.id]);
    expect((await q('&open=1')).body.total).toBe(4);
    const p = (await q('&pageSize=2&page=2')).body;
    expect(p).toMatchObject({ page: 2, pageSize: 2, total: 5, pages: 3 }); expect(p.items).toHaveLength(2);
    expect((await team.get(`/warranty?q=${encodeURIComponent(soon.code)}`)).body.items.map((x: any) => x.id)).toContain(soon.id);
    expect((await team.get(`/warranty?clientId=${company.id}&q=${encodeURIComponent(tag + '-L')}`)).body.total).toBe(4);
  });
  it('expiry badge and "expiring" filters exclude Closed cases (≤ 30 alert days, or expired)', async () => {
    const items = (await q('&sort=expiry')).body.items;
    const by = Object.fromEntries(items.map((x: any) => [x.id, x.expiry]));
    expect(by[soon.id]).toEqual({ daysLeft: 10, state: 'soon' });
    expect(by[expired.id]).toEqual({ daysLeft: -5, state: 'expired' });
    expect(by[later.id]).toEqual({ daysLeft: 200, state: null });
    expect(by[closed.id]).toEqual({ daysLeft: null, state: null });
    expect(items[0].id).toBe(expired.id); // sorted by expiry
    const ids = async (f: string) => (await q(`&expiring=${f}`)).body.items.map((x: any) => x.id).sort();
    expect(await ids('alert')).toEqual([soon.id, expired.id].sort());
    expect(await ids('soon')).toEqual([soon.id]);
    expect(await ids('expired')).toEqual([expired.id]);
  });
  it('CSV export', async () => {
    const r = await q('&format=csv');
    expect(r.status).toBe(200); expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.text).toContain('"Case","Division","Client"'); expect(r.text).toContain(soon.code); expect(r.text).toContain(`${tag} Fam`);
  });
  it('summary and alerts count open, expiring and expired cases (archived not counted)', async () => {
    const s = (await team.get('/warranty/summary')).body;
    expect(s.alertDays).toBe(30);
    expect(s.open).toBeGreaterThanOrEqual(4); expect(s.expiringSoon).toBeGreaterThanOrEqual(1); expect(s.expired).toBeGreaterThanOrEqual(1);
    expect(s.alert).toBe(s.expiringSoon + s.expired);
    expect(Object.keys(s.byStatus)).toEqual(['Pending', 'Under Review', 'Evidence Recorded', 'Decision Made', 'Agency Coordinated', 'Closed']);
    expect(s).not.toHaveProperty('money');
    const a = (await team.get('/warranty/alerts')).body;
    const exp = a.expiring.items.map((x: any) => x.id);
    expect(exp).toEqual(expect.arrayContaining([soon.id, expired.id])); expect(exp).not.toContain(closed.id); expect(exp).not.toContain(later.id);
    const open = a.openComplaints.items.map((x: any) => x.id);
    expect(open).toEqual(expect.arrayContaining([later.id, dom.id])); expect(open).not.toContain(closed.id);
    expect(a.expiring.label).toBe('Warranty expiring within 30 days (or expired)');
    expect((await admin.post(`/warranty/${soon.id}/archive`, { reason: 'dup' })).status).toBe(200);
    const s2 = (await team.get('/warranty/summary')).body;
    expect(s2.expiringSoon).toBe(s.expiringSoon - 1); expect(s2.open).toBe(s.open - 1);
    expect((await team.get('/warranty/alerts')).body.expiring.items.map((x: any) => x.id)).not.toContain(soon.id);
  });
  it('meta exposes the Next.js lists and wording', async () => {
    const m = (await team.get('/warranty/meta')).body;
    expect(m.divisions).toEqual(['Labour', 'Domestic']);
    expect(m.months).toEqual({ Labour: 3, Domestic: null });
    expect(m.claimTypes).toEqual(['Replacement', 'Refund', 'Other']);
    expect(m.expiryHelp).toMatch(/illustrative, OQ-8/);
  });
});

describe('archive / restore, delete guards, documents, history', () => {
  let w: any;
  beforeAll(async () => { w = (await create(team, { clientId: company.id, warrantyStart: '2031-01-01' })).body; });
  it('archive needs erp.admin and a reason; archived cases are hidden, read-only, and restorable', async () => {
    expect((await team.post(`/warranty/${w.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await admin.post(`/warranty/${w.id}/archive`, {})).status).toBe(400);
    const a = await admin.post(`/warranty/${w.id}/archive`, { reason: 'Entered twice' });
    expect(a.status).toBe(200); expect(a.body).toMatchObject({ archiveReason: 'Entered twice', archivedById: admin.user.id });
    expect((await team.get(`/warranty?q=${w.code}`)).body.items.map((x: any) => x.id)).not.toContain(w.id);
    expect((await team.get(`/warranty?archived=1&q=${w.code}`)).body.items.map((x: any) => x.id)).toContain(w.id);
    const d = (await team.get(`/warranty/${w.id}`)).body;
    expect(d.archivedBy).toBe(admin.user.name);
    expect((await team.put(`/warranty/${w.id}`, { issue: 'changed' })).status).toBe(409);
    expect((await team.post(`/warranty/${w.id}/advance`)).status).toBe(409);
    expect((await up(team, w.id, 'WARRANTY_CLAIM', pdf(), 'x.pdf')).status).toBe(409);
    expect((await admin.post(`/warranty/${w.id}/archive`, { reason: 'again' })).status).toBe(409);
    expect((await team.post(`/warranty/${w.id}/restore`)).status).toBe(403);
    const r = await md.post(`/warranty/${w.id}/restore`);
    expect(r.status).toBe(200); expect(r.body.archivedAt).toBeNull();
    const acts = (await prisma.activityLog.findMany({ where: { entityId: String(w.id), entity: 'warranties' } })).map((l) => l.action);
    expect(acts).toEqual(expect.arrayContaining(['WARRANTY_ARCHIVED', 'WARRANTY_RESTORED']));
  });
  it('documents: upload v1, replace → v2 with history; ERP opens, CRM cannot; bad category refused', async () => {
    expect((await up(team, w.id, 'PASSPORT', pdf(), 'p.pdf')).status).toBe(400);
    const v1 = await up(team, w.id, 'WARRANTY_CLAIM', pdf('v1'), 'claim-v1.pdf');
    expect(v1.status).toBe(201); expect(v1.body).toMatchObject({ version: 1, isCurrent: true, warrantyCaseId: w.id });
    const v2 = await up(admin, w.id, 'WARRANTY_CLAIM', pdf('v2'), 'claim-v2.pdf');
    expect(v2.status).toBe(201); expect(v2.body.version).toBe(2);
    const docs = (await team.get(`/warranty/${w.id}/documents`)).body;
    expect(docs.map((d: any) => [d.version, d.isCurrent, d.file.originalName])).toEqual([[2, true, 'claim-v2.pdf'], [1, false, 'claim-v1.pdf']]);
    expect(docs[0].uploadedBy).toBe(admin.user.name);
    const fileOf = (s: any, app: string, id: number) => s.agent.get(`/api/${app}/files/${id}`).set('Authorization', `Bearer ${s.token}`);
    expect((await fileOf(team, 'erp', docs[1].file.id)).status).toBe(200);
    expect((await fileOf(crm, 'crm', docs[0].file.id)).status).toBe(403);
    const detail = (await team.get(`/warranty/${w.id}`)).body;
    expect(detail.documents).toHaveLength(2); expect(detail._count.documents).toBe(2);
    expect((await prisma.activityLog.findMany({ where: { entity: 'warranties', entityId: String(w.id), action: { in: ['DOCUMENT_UPLOADED', 'DOCUMENT_REPLACED'] } } })).map((l) => l.action).sort()).toEqual(['DOCUMENT_REPLACED', 'DOCUMENT_UPLOADED']);
  });
  it('delete: administrators only; refused while documents or links exist; otherwise removed and audited', async () => {
    const blocked = await admin.del(`/warranty/${w.id}`);
    expect(blocked.status).toBe(409); expect(blocked.body.error.details.blockers.join(' ')).toMatch(/document/);
    const linked = (await create(team, { clientId: company.id, orderId: order.id })).body;
    expect((await admin.del(`/warranty/${linked.id}`)).status).toBe(409);
    const plain = (await create(team, { clientId: company.id })).body;
    expect((await team.del(`/warranty/${plain.id}`)).status).toBe(403);
    const ok = await admin.del(`/warranty/${plain.id}`);
    expect(ok.status).toBe(200);
    expect(await prisma.warrantyCase.findUnique({ where: { id: plain.id } })).toBeNull();
    expect(await prisma.activityLog.findFirst({ where: { action: 'WARRANTY_DELETED', entityId: String(plain.id) } })).toMatchObject({ text: `Warranty case ${plain.code} deleted` });
    expect((await admin.del(`/warranty/${plain.id}`)).status).toBe(404);
  });
  it('history shows this case\'s rows from both apps (Next.js rows carry only the record code)', async () => {
    await prisma.activityLog.create({ data: { workspace: ws, entity: 'warranties', recordCode: w.code, text: `${w.code}: Pending → Under Review`, role: 'md' } }); // as written by the Next.js app
    const h = (await team.get(`/warranty/${w.id}/history`)).body;
    const texts = h.map((x: any) => x.text);
    expect(texts).toContain(`Warranty case ${w.code} opened`);
    expect(texts).toContain(`${w.code}: Pending → Under Review`);
    expect(h.every((x: any) => x.text.includes(w.code) || x.action.startsWith('DOCUMENT'))).toBe(true);
  });
  it('workspace isolation: a demo case is not visible from the live workspace', async () => {
    expect((await md.get(`/warranty/${w.id}`, { 'X-Workspace': 'live' })).status).toBe(404);
    expect((await md.get(`/warranty?q=${encodeURIComponent(tag)}`, { 'X-Workspace': 'live' })).body.total).toBe(0);
  });
});
