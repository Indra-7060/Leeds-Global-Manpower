import path from 'node:path';
import crypto from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import JSZip from 'jszip';
import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { addDaysStr, localDate } from '../src/lib/dates';
import { storageRoot } from '../src/services/contractStore';
import { app, makeUser, login, uid } from './helpers';

/** Contracts module (V8 §3): permissions, saveContract rules, encrypted versioned storage compatible with Next.js, downloads / ZIP audit, archive, summary. */
const ws = 'demo';
const P = `T-contracts-${uid()}`;
let md: any, nitija: any, recAdmin: any, recTeam: any;
let company: any, company2: any, order: any, order2: any, sponsor: any;

const pdf = (tag = uid()) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
const up = (s: any, id: number, buf: Buffer, name: string, note?: string) => {
  let r = s.agent.post(`/api/erp/contracts/${id}/versions`).set('Authorization', `Bearer ${s.token}`).attach('file', buf, name);
  if (note) r = r.field('note', note);
  return r;
};
const bin = (s: any, url: string) => s.agent.get(`/api/erp${url}`).set('Authorization', `Bearer ${s.token}`).buffer(true).parse((res: any, cb: any) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
// Next.js src/lib/crypto.ts algorithm, re-implemented independently: AES-256-GCM, blob = iv(12) | tag(16) | ciphertext, key = DATA_KEY (base64)
const nextKey = () => Buffer.from(process.env.DATA_KEY!, 'base64');
const nextDecrypt = (blob: Buffer) => { const d = crypto.createDecipheriv('aes-256-gcm', nextKey(), blob.subarray(0, 12)); d.setAuthTag(blob.subarray(12, 28)); return Buffer.concat([d.update(blob.subarray(28)), d.final()]); };
const nextEncrypt = (plain: Buffer) => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', nextKey(), iv); const body = Buffer.concat([c.update(plain), c.final()]); return Buffer.concat([iv, c.getAuthTag(), body]); };
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const logs = (code: string) => prisma.activityLog.findMany({ where: { workspace: ws, entity: 'contracts', recordCode: code }, orderBy: { id: 'asc' } });

async function newContract(s: any, extra: Record<string, unknown> = {}) {
  const res = await s.post('/contracts', { division: 'labour', clientId: company.id, title: `${P} agreement ${uid()}`, agreementType: 'Manpower supply agreement', ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body;
}

beforeAll(async () => {
  const [a, b, c, d] = await Promise.all([makeUser('md'), makeUser('nitija'), makeUser('rec_admin'), makeUser('rec_team')]);
  md = await login('erp', a.username!); nitija = await login('erp', b.username!); recAdmin = await login('erp', c.username!); recTeam = await login('erp', d.username!);
  company = (await recAdmin.post('/companies', { name: `${P} Co A`, city: 'Doha' })).body;
  company2 = (await recAdmin.post('/companies', { name: `${P} Co B`, city: 'Doha' })).body;
  order = (await recAdmin.post('/orders', { clientId: company.id, trade: 'Mason', qty: 2, country: 'Nepal' })).body;
  order2 = (await recAdmin.post('/orders', { clientId: company2.id, trade: 'Driver', qty: 1, country: 'India' })).body;
  sponsor = await prisma.domesticCase.create({ data: { workspace: ws, code: `DW-T${uid().slice(0, 6)}`, customer: `${P} Sponsor`, origin: 'Philippines' } });
  expect(company.id && company2.id && order.id && order2.id).toBeTruthy();
});
afterAll(async () => { await prisma.$disconnect(); });

describe('permissions (erp.contracts.view / manage = md + nitija only)', () => {
  it('rec_admin and rec_team get 403 everywhere; md and nitija can list', async () => {
    for (const s of [recAdmin, recTeam]) {
      for (const u of ['/contracts', '/contracts/summary', '/contracts/meta', '/contracts/1', '/contracts/zip?division=labour', '/contracts/versions/1/download']) {
        const res = await s.get(u); expect(res.status, u).toBe(403);
      }
      expect((await s.post('/contracts', { division: 'labour', clientId: company.id, title: 'x' })).status).toBe(403);
    }
    expect((await recAdmin.get('/contracts')).body.error.message).toMatch(/Managing Director and Admin Manager/);
    for (const s of [md, nitija]) expect((await s.get('/contracts')).status).toBe(200);
    expect((await nitija.get('/contracts/meta')).body).toMatchObject({ canManage: true, uploadMaxMB: 15, uploadExtensions: ['pdf', 'docx', 'doc', 'jpg', 'jpeg', 'png', 'xlsx'] });
  });
  it('a rec_admin cannot upload to or archive a contract', async () => {
    const c = await newContract(md);
    expect((await up(recAdmin, c.id, pdf(), 'a.pdf')).status).toBe(403);
    expect((await recAdmin.post(`/contracts/${c.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await recAdmin.put(`/contracts/${c.id}`, { division: 'labour', clientId: company.id, title: 'x' })).status).toBe(403);
  });
});

describe('create / edit — saveContract rules', () => {
  it('validates required fields, allowed values and dates (Next.js messages)', async () => {
    const r1 = await md.post('/contracts', { division: 'labour', clientId: company.id, title: '' });
    expect(r1.status).toBe(400); expect(r1.body.error.details.title).toBe('Title is required.');
    const r2 = await md.post('/contracts', { division: 'labour', clientId: company.id, title: 't', agreementType: 'Nonsense' });
    expect(r2.status).toBe(400); expect(r2.body.error.details.agreementType).toMatch(/not an allowed value/);
    const r3 = await md.post('/contracts', { division: 'labour', clientId: company.id, title: 't', signedDate: '2026-02-30' });
    expect(r3.status).toBe(400); expect(r3.body.error.details.signedDate).toBe('Signed date is not a valid date.');
    const r4 = await md.post('/contracts', { division: 'labour', clientId: company.id, title: 't', signedDate: '2026-05-01', expiryDate: '2026-04-30' });
    expect(r4.status).toBe(400); expect(r4.body.error.details.expiryDate).toBe('Expiry cannot be before the signed date.');
    const r5 = await md.post('/contracts', { division: 'marketing', clientId: company.id, title: 't' });
    expect(r5.status).toBe(400); expect(r5.body.error.details.division).toMatch(/not an allowed value/);
  });
  it('domestic ⇒ sponsor required and no company; other divisions ⇒ company required and no sponsor', async () => {
    expect((await md.post('/contracts', { division: 'domestic', title: 't' })).body.error.details.domesticCaseId).toBe('Domestic contracts are filed under an individual sponsor.');
    expect((await md.post('/contracts', { division: 'domestic', title: 't', domesticCaseId: sponsor.id, clientId: company.id })).body.error.details.clientId).toMatch(/never filed under a company/);
    expect((await md.post('/contracts', { division: 'corporate', title: 't' })).body.error.details.clientId).toBe('Choose the company this contract belongs to.');
    expect((await md.post('/contracts', { division: 'labour', title: 't', clientId: company.id, domesticCaseId: sponsor.id })).body.error.details.domesticCaseId).toBe('Only Domestic contracts are filed under a sponsor.');
    expect((await md.post('/contracts', { division: 'labour', title: 't', clientId: 99999999 })).body.error.details.clientId).toBe('Company not found.');
    const dom = await newContract(md, { division: 'domestic', clientId: undefined, domesticCaseId: sponsor.id, agreementType: 'Sponsor agreement' });
    expect(dom).toMatchObject({ division: 'domestic', clientId: null, domesticCaseId: sponsor.id });
  });
  it('a linked order must exist and belong to the company', async () => {
    const bad = await md.post('/contracts', { division: 'labour', clientId: company.id, title: 't', orderId: order2.id });
    expect(bad.status).toBe(400); expect(bad.body.error.details.orderId).toMatch(/belongs to a different company/);
    expect((await md.post('/contracts', { division: 'labour', clientId: company.id, title: 't', orderId: 99999999 })).body.error.details.orderId).toBe('Order not found.');
    const ok = await newContract(md, { orderId: order.id });
    expect(ok.orderId).toBe(order.id);
  });
  it('an archived company cannot receive a new contract', async () => {
    const co = (await recAdmin.post('/companies', { name: `${P} Archived Co`, city: 'Doha' })).body;
    expect((await recAdmin.post(`/companies/${co.id}/archive`, { reason: 'test' })).status).toBe(200);
    const res = await md.post('/contracts', { division: 'labour', clientId: co.id, title: 't' });
    expect(res.status).toBe(409);
  });
  it('creates with the CT-#### counter, edits, and writes audit rows like Next.js', async () => {
    const c = await newContract(nitija, { title: `${P} Supply 2026`, signedDate: '2026-01-10', effectiveDate: '2026-01-15', expiryDate: '2027-01-14', billingTerms: 'Monthly' });
    expect(c.code).toMatch(/^CT-\d{4,}$/);
    expect(c.createdById).toBe(nitija.user.id);
    const counter = await prisma.counter.findUnique({ where: { workspace_kind: { workspace: ws, kind: 'contract' } } });
    expect(counter!.next).toBeGreaterThan(Number(c.code.slice(3)));
    const e = await md.put(`/contracts/${c.id}`, { division: 'labour', clientId: company.id, title: `${P} Supply 2026`, agreementType: 'Manpower supply agreement', signedDate: '2026-01-10', expiryDate: '2027-06-30', billingTerms: 'Monthly' });
    expect(e.status).toBe(200); expect(e.body.expiryDate.slice(0, 10)).toBe('2027-06-30'); expect(e.body.effectiveDate).toBeNull(); expect(e.body.updatedAt).toBeTruthy();
    const l = await logs(c.code);
    expect(l[0]).toMatchObject({ action: 'CONTRACT_CREATED', app: 'ERP', client: company.name, text: `Contract ${c.code} “${P} Supply 2026” created` });
    expect(l[1].action).toBe('CONTRACT_UPDATED'); expect(l[1].text).toMatch(new RegExp(`^Contract ${c.code} details updated \\(.*effective date.*expiry date`));
    const d = await md.get(`/contracts/${c.id}`);
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ code: c.code, owner: company.name, ownerKind: 'Company', divisionLabel: 'Blue-Collar', canManage: true });
    expect(d.body.history.map((h: any) => h.action)).toEqual(['CONTRACT_UPDATED', 'CONTRACT_CREATED']);
  });
});

describe('files — encrypted, versioned, never overwritten, byte-compatible with Next.js', () => {
  let c: any; const v1 = pdf('one'), v2 = pdf('two');
  beforeAll(async () => { c = await newContract(md); });
  it('rejects disallowed types, empty files and fake content', async () => {
    const r1 = await up(md, c.id, Buffer.from('MZ...'), 'virus.exe');
    expect(r1.status).toBe(400); expect(r1.body.error.message).toBe('File type .exe is not allowed. Allowed: pdf, docx, doc, jpg, jpeg, png, xlsx.');
    const r2 = await up(md, c.id, Buffer.from('hello world'), 'fake.pdf');
    expect(r2.status).toBe(400); expect(r2.body.error.message).toMatch(/does not look like a real \.pdf file/);
    const r3 = await up(md, c.id, Buffer.from('%PDF'), 'x.png');
    expect(r3.status).toBe(400);
    expect((await md.agent.post(`/api/erp/contracts/${c.id}/versions`).set('Authorization', `Bearer ${md.token}`).field('note', 'n')).status).toBe(400);
    expect(await prisma.contractVersion.count({ where: { contractId: c.id } })).toBe(0);
  });
  it('rejects a file over the 15 MB limit', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(15 * 1024 * 1024 + 10, 32)]);
    const r = await up(md, c.id, big, 'big.pdf');
    expect(r.status).toBe(400); expect(r.body.error.message).toBe('File is larger than 15 MB.');
  });
  it('upload → v1, upload again → v2; both files kept, encrypted, same key format and checksum as Next.js', async () => {
    const a = await up(md, c.id, v1, 'Signed agreement.pdf', 'original');
    expect(a.status, JSON.stringify(a.body)).toBe(201); expect(a.body).toMatchObject({ version: 1, filename: 'Signed agreement.pdf', mime: 'application/pdf', size: v1.length, sha256: sha(v1), note: 'original', label: `${c.code} v1` });
    expect(a.body.storageKey).toBeUndefined();
    const b = await up(nitija, c.id, v2, 'Signed agreement.pdf');
    expect(b.status).toBe(201); expect(b.body.version).toBe(2);
    const rows = await prisma.contractVersion.findMany({ where: { contractId: c.id }, orderBy: { version: 'asc' } });
    expect(rows.map((x) => x.version)).toEqual([1, 2]);
    for (const [i, x] of rows.entries()) {
      expect(x.storageKey).toMatch(new RegExp(`^${ws}/${c.code}/v${i + 1}-[0-9a-f-]{36}\\.bin$`));
      const raw = await readFile(path.join(process.env.STORAGE_DIR!, x.storageKey));
      expect(raw.includes(Buffer.from('%PDF'))).toBe(false); // encrypted at rest
      expect(nextDecrypt(raw).equals(i ? v2 : v1)).toBe(true); // readable by the Next.js algorithm
    }
    const l = await logs(c.code);
    expect(l.filter((x) => x.action === 'CONTRACT_VERSION_UPLOADED').map((x) => x.text)).toEqual([`Uploaded ${c.code} version 1: Signed agreement.pdf (${v1.length} bytes)`, `Uploaded ${c.code} version 2: Signed agreement.pdf (${v2.length} bytes)`]);
  });
  it('download returns the exact original bytes and is audited', async () => {
    const vs = (await md.get(`/contracts/${c.id}`)).body.versions;
    expect(vs.map((v: any) => v.version)).toEqual([2, 1]);
    expect(vs[0].uploadedBy).toBe(nitija.user.name);
    const res = await bin(nitija, `/contracts/versions/${vs[1].id}/download`);
    expect(res.status).toBe(200); expect(res.headers['content-type']).toBe('application/pdf'); expect(res.headers['content-disposition']).toMatch(/attachment; filename="Signed agreement.pdf"/);
    expect(Buffer.from(res.body).equals(v1)).toBe(true);
    const d = (await logs(c.code)).filter((x) => x.action === 'CONTRACT_DOWNLOADED');
    expect(d.at(-1)).toMatchObject({ userId: nitija.user.id, text: `Downloaded ${c.code} version 1 (Signed agreement.pdf)` });
  });
  it('reads a version written by the Next.js app (same folder, key format and encryption)', async () => {
    const plain = pdf('from-next'), key = `${ws}/${c.code}/v3-${crypto.randomUUID()}.bin`;
    const full = path.join(process.env.STORAGE_DIR!, key); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, nextEncrypt(plain));
    const v = await prisma.contractVersion.create({ data: { workspace: ws, contractId: c.id, version: 3, filename: 'next.pdf', mime: 'application/pdf', size: plain.length, sha256: sha(plain), storageKey: key, note: '' } });
    const res = await bin(md, `/contracts/versions/${v.id}/download`);
    expect(res.status).toBe(200); expect(Buffer.from(res.body).equals(plain)).toBe(true);
    // the next upload continues the numbering — nothing is overwritten
    const n = await up(md, c.id, pdf('four'), 'v4.pdf'); expect(n.body.version).toBe(4);
  });
  it('a tampered file fails the integrity check', async () => {
    const t = await newContract(md); const r = await up(md, t.id, pdf(), 'x.pdf');
    await prisma.contractVersion.update({ where: { id: r.body.id }, data: { sha256: '0'.repeat(64) } });
    const res = await md.get(`/contracts/versions/${r.body.id}/download`);
    expect(res.status).toBe(500); expect(res.body.error.message).toMatch(/Integrity check failed/);
  });
  it('a version of another workspace is not found', async () => {
    const res = await md.get('/contracts/versions/999999999/download'); expect(res.status).toBe(404);
  });
  it('STORAGE_DRIVER=db stores the encrypted bytes in stored_files', async () => {
    const t = await newContract(md); const plain = pdf('db');
    process.env.STORAGE_DRIVER = 'db';
    try {
      const r = await up(md, t.id, plain, 'db.pdf'); expect(r.status).toBe(201);
      const row = await prisma.contractVersion.findUniqueOrThrow({ where: { id: r.body.id } });
      const f = await prisma.storedFile.findUniqueOrThrow({ where: { key: row.storageKey } });
      expect(nextDecrypt(Buffer.from(f.data)).equals(plain)).toBe(true);
      expect(Buffer.from((await bin(md, `/contracts/versions/${r.body.id}/download`)).body).equals(plain)).toBe(true);
    } finally { process.env.STORAGE_DRIVER = 'disk'; }
  });
  it('without STORAGE_DIR the folder is <repo root>/storage (the Next.js default), not server/storage', () => {
    const keep = process.env.STORAGE_DIR; delete process.env.STORAGE_DIR;
    try { expect(storageRoot()).toBe(path.resolve(import.meta.dirname, '../../storage')); } finally { process.env.STORAGE_DIR = keep; }
    expect(storageRoot()).toBe(path.resolve(keep!));
  });
  it('ZIP per contract / company / division contains every version and is audited', async () => {
    const one = await bin(md, `/contracts/zip?contract=${c.id}`);
    expect(one.status).toBe(200); expect(one.headers['content-type']).toBe('application/zip'); expect(one.headers['x-row-count']).toBe('4');
    const z = await JSZip.loadAsync(one.body);
    const names = Object.keys(z.files).filter((n) => !z.files[n].dir).sort();
    expect(names).toHaveLength(4); expect(names[0]).toMatch(new RegExp(`^${c.code}_.*/v1_Signed agreement\\.pdf$`));
    expect((await z.file(names[0])!.async('nodebuffer')).equals(v1)).toBe(true);
    const l = (await logs(c.code)).filter((x) => x.action === 'CONTRACTS_ZIP_DOWNLOADED');
    expect(l.at(-1)!.text).toBe(`Bulk ZIP download of 4 contract file(s) — ${c.code}`);
    const byCo = await bin(md, `/contracts/zip?client=${company2.id}`); expect(byCo.status).toBe(404); // no files for that company
    expect((await md.get('/contracts/zip?division=marketing')).status).toBe(400);
    // sponsor folder (domestic)
    const dom = await newContract(md, { division: 'domestic', clientId: undefined, domesticCaseId: sponsor.id, agreementType: 'Sponsor agreement' });
    expect((await up(md, dom.id, pdf('dom'), 'sponsor.pdf')).status).toBe(201);
    const byCase = await bin(md, `/contracts/zip?case=${sponsor.id}`);
    expect(byCase.status).toBe(200); expect(byCase.headers['x-row-count']).toBe('1');
    expect(await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'contracts', action: 'CONTRACTS_ZIP_DOWNLOADED', userId: md.user.id, text: `Bulk ZIP download of 1 contract file(s) — ${sponsor.customer}` } })).toBeTruthy();
    // like Next.js, one unreadable / tampered file (e.g. the tampered labour contract above) stops the whole division ZIP
    const div = await md.get('/contracts/zip?division=labour');
    expect(div.status).toBe(500); expect(div.body.error.message).toMatch(/Integrity check failed for CT-|Could not read CT-/); // earlier test runs used another DATA_KEY
  });
  it('there is no delete: DELETE is not a route and the contract stays', async () => {
    const res = await md.del(`/contracts/${c.id}`);
    expect(res.status).toBe(404);
    expect(await prisma.contract.findUnique({ where: { id: c.id } })).toBeTruthy();
  });
});

describe('list, expiry bands, archive / restore, summary', () => {
  const t = localDate(); const ids: Record<string, number> = {};
  let before: any;
  beforeAll(async () => {
    before = (await md.get('/contracts/summary')).body;
    for (const [k, days] of [['Expired', -1], ['Within 7 days', 5], ['Within 30 days', 20], ['Within 90 days', 60], ['OK', 200]] as const) {
      ids[k] = (await newContract(md, { title: `${P} band ${k}`, expiryDate: addDaysStr(t, days) })).id;
    }
    ids.corp = (await newContract(md, { division: 'corporate', title: `${P} band corp`, agreementType: 'Placement agreement' })).id;
  });
  it('summary counts the active contracts per band', async () => {
    const s = (await md.get('/contracts/summary')).body;
    expect(s.expired - before.expired).toBe(1); expect(s.within7 - before.within7).toBe(1); expect(s.within30 - before.within30).toBe(1); expect(s.within90 - before.within90).toBe(1);
    expect(s.expiring - before.expiring).toBe(4); expect(s.active - before.active).toBe(6);
  });
  it('filters by band, division and search; rows carry band, owner and versions', async () => {
    for (const k of ['Expired', 'Within 7 days', 'Within 30 days', 'Within 90 days']) {
      const r = await md.get(`/contracts?q=${encodeURIComponent(`${P} band`)}&band=${encodeURIComponent(k)}`);
      expect(r.status).toBe(200); expect(r.body.items.map((x: any) => x.id)).toEqual([ids[k]]); expect(r.body.items[0].band).toBe(k);
    }
    const ok = await md.get(`/contracts?q=${encodeURIComponent(`${P} band`)}&band=OK`);
    expect(ok.body.items.map((x: any) => x.id).sort()).toEqual([ids.OK, ids.corp].sort());
    const corp = await md.get(`/contracts?q=${encodeURIComponent(P)}&division=corporate`);
    expect(corp.body.items.map((x: any) => x.id)).toEqual([ids.corp]);
    expect(corp.body.items[0]).toMatchObject({ divisionLabel: 'Corporate', owner: company.name, ownerKind: 'Company' });
    const all = await md.get(`/contracts?q=${encodeURIComponent(P)}&pageSize=200`);
    expect(all.body.metrics).toMatchObject({ active: expect.any(Number), files: expect.any(Number), expired: expect.any(Number) });
    expect(all.body.tabs.all.active).toBeGreaterThanOrEqual(all.body.total);
    expect(all.body.folders.find((f: any) => f.key === `client=${company.id}`)?.files).toBeGreaterThan(0);
    expect((await md.get('/contracts?band=Soon')).status).toBe(400);
  });
  it('CSV export (Next.js Contract Expiry columns) is audited', async () => {
    const r = await md.get(`/contracts?q=${encodeURIComponent(`${P} band`)}&format=csv`);
    expect(r.status).toBe(200); expect(r.text).toMatch(/"Contract","Division","Company \/ Sponsor"/); expect(r.text).toMatch(/"Expired"/);
  });
  it('archive needs a reason, hides it from the active list and the summary; restore brings it back', async () => {
    const id = ids.Expired;
    expect((await md.post(`/contracts/${id}/archive`, {})).status).toBe(400);
    const a = await nitija.post(`/contracts/${id}/archive`, { reason: 'Superseded by renewal' });
    expect(a.status).toBe(200); expect(a.body).toMatchObject({ archivedById: nitija.user.id, archiveReason: 'Superseded by renewal' });
    expect((await md.post(`/contracts/${id}/archive`, { reason: 'again' })).status).toBe(409);
    const act = await md.get(`/contracts?q=${encodeURIComponent(`${P} band`)}&band=Expired`); expect(act.body.items).toHaveLength(0);
    const arc = await md.get(`/contracts?q=${encodeURIComponent(`${P} band`)}&archived=1`); expect(arc.body.items.map((x: any) => x.id)).toEqual([id]);
    expect((await md.get('/contracts/summary')).body.expired).toBe(before.expired);
    const d = (await md.get(`/contracts/${id}`)).body; expect(d.archivedBy).toBe(nitija.user.name);
    const r = await md.post(`/contracts/${id}/restore`); expect(r.status).toBe(200); expect(r.body.archivedAt).toBeNull();
    expect((await md.post(`/contracts/${id}/restore`)).status).toBe(409);
    const code = d.code; const l = await logs(code);
    expect(l.map((x) => x.action)).toEqual(expect.arrayContaining(['CONTRACT_ARCHIVED', 'CONTRACT_RESTORED']));
    expect(l.find((x) => x.action === 'CONTRACT_ARCHIVED')!.text).toBe(`Contract ${code} archived (files kept): Superseded by renewal`);
  });
  it('lookups list companies of all segments, sponsor cases and the orders of a company', async () => {
    expect((await md.get(`/contracts/lookup/clients?q=${encodeURIComponent(P)}`)).body.map((x: any) => x.id)).toEqual(expect.arrayContaining([company.id, company2.id]));
    expect((await md.get(`/contracts/lookup/cases?q=${encodeURIComponent(sponsor.code)}`)).body.map((x: any) => x.id)).toEqual([sponsor.id]);
    expect((await md.get(`/contracts/lookup/orders?clientId=${company.id}`)).body.map((x: any) => x.id)).toEqual([order.id]);
    expect((await md.get('/contracts/lookup/nope')).status).toBe(404);
  });
});

it('the server is reachable without auth only for login (sanity: contracts need a token)', async () => {
  expect((await request(app).get('/api/erp/contracts')).status).toBe(401);
  await access(process.env.STORAGE_DIR!);
});
