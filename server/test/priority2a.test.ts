import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { saveUpload } from '../src/services/files';
import { fileRefusal } from '../src/services/fileAccess';
import { makeUser, login, uid } from './helpers';

/** Priority 2a: client-receipt scope, record-level file access, order finance fields, manual CV attachment. */
let erpAdmin: any, erpTeam: any, erpMd: any, crmAdmin: any, crmExec: any, crmExec2: any;
const ws = 'demo';
const pdf = (tag = uid()) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const file = (s: any, id: number) => s.agent.get(`/api/${s === crmAdmin || s === crmExec || s === crmExec2 ? 'crm' : 'erp'}/files/${id}`).set('Authorization', `Bearer ${s.token}`);
const up = (s: any, url: string, field: string, buf: Buffer, name: string) => s.agent.post(`/api/erp${url}`).set('Authorization', `Bearer ${s.token}`).attach(field, buf, name);

beforeAll(async () => {
  const [ra, rt, md, ma, me, me2] = await Promise.all([makeUser('rec_admin'), makeUser('rec_team'), makeUser('md'), makeUser('mkt_admin'), makeUser('mkt_exec'), makeUser('mkt_exec')]);
  erpAdmin = await login('erp', ra.username!); erpTeam = await login('erp', rt.username!); erpMd = await login('erp', md.username!);
  crmAdmin = await login('crm', ma.username!); crmExec = await login('crm', me.username!); crmExec2 = await login('crm', me2.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

async function newOrder(s: any, extra: Record<string, unknown> = {}) {
  const c = await s.post('/companies', { name: `P2a Co ${uid()}`, city: 'Doha' }); expect(c.status).toBe(201);
  const o = await s.post('/orders', { clientId: c.body.id, trade: 'Mason', qty: 3, country: 'Nepal', ...extra }); expect(o.status).toBe(201);
  return { company: c.body, order: o.body };
}

describe('1 · "Received from clients" covers genuine client receipts only', () => {
  const MONTH = '2032-04';
  let receipt: any, advance: any, commission: any, agencyLinked: any, before: any;
  const monthly = async () => (await erpAdmin.get('/finance/monthly?year=2032')).body.months[3];
  beforeAll(async () => {
    before = await monthly();
    const an = `P2a Agency ${uid()}`; const agency = await prisma.agency.create({ data: { workspace: ws, name: an, nameKey: an.toLowerCase(), country: 'Nepal' } });
    const ao = await prisma.agencyOrder.create({ data: { workspace: ws, code: `AO-P2A-${uid()}`, agencyId: agency.id, quantity: 1, feePerHead: 100 } });
    const row = { workspace: ws, division: 'labour', direction: 'Incoming', account: 'QIIB', party: 'Some agency', date: new Date(`${MONTH}-08`) };
    advance = await prisma.financeEntry.create({ data: { ...row, category: 'Agency advance', amount: 7000 } }); // agency deposit recorded in the Next.js app
    commission = await prisma.financeEntry.create({ data: { ...row, category: 'Partner commission', amount: 300 } });
    agencyLinked = await prisma.financeEntry.create({ data: { ...row, category: 'Refund', amount: 90, agencyOrderId: ao.id } }); // refund from an agency order
    receipt = (await erpAdmin.post('/finance/receipts', { date: `${MONTH}-12`, amount: 1200, account: 'Cash', category: 'Other', party: 'Client X' })).body;
  });
  it('the list shows only client receipts', async () => {
    const ids = (await erpAdmin.get(`/finance/receipts?month=${MONTH}`)).body.map((e: any) => e.id);
    expect(ids).toContain(receipt.id);
    for (const e of [advance, commission, agencyLinked]) expect(ids).not.toContain(e.id);
  });
  it('the monthly "received" total counts only client receipts (deposits are not money from clients)', async () => {
    const after = await monthly();
    expect(after.received).toBeCloseTo(before.received + 1200, 2);
    expect(after.totalCost).toBeCloseTo(before.totalCost, 2); // incoming money is never a cost
  });
  it('agency deposits and agency-linked rows cannot be edited or cancelled through the receipts flow', async () => {
    const edit = await erpAdmin.put(`/finance/receipts/${advance.id}`, { amount: 1 });
    expect(edit.status).toBe(409); expect(edit.body.error.message).toMatch(/Agency advance/);
    expect((await erpAdmin.post(`/finance/receipts/${advance.id}/cancel`, { reason: 'test' })).status).toBe(409);
    expect((await erpAdmin.put(`/finance/receipts/${commission.id}`, { note: 'x' })).status).toBe(409);
    expect((await erpAdmin.put(`/finance/receipts/${agencyLinked.id}`, { amount: 1 })).status).toBe(404);
    expect((await erpAdmin.post(`/finance/receipts/${agencyLinked.id}/cancel`, { reason: 'test' })).status).toBe(404);
    for (const e of [advance, commission, agencyLinked]) {
      const row = await prisma.financeEntry.findUniqueOrThrow({ where: { id: e.id } });
      expect(row.status).toBe('COMPLETED'); expect(Number(row.amount)).toBe(Number(e.amount)); expect(row.updatedAt).toBeNull();
    }
  });
  it('genuine receipts can still be edited', async () => {
    expect((await erpAdmin.put(`/finance/receipts/${receipt.id}`, { note: 'checked' })).status).toBe(200);
  });
});

describe('2 · record-level file access', () => {
  let cardFile: number, candFile: number, intakeFile: number, orphan: number, clientId: number, otherExecCard: number;
  beforeAll(async () => {
    const ci = await crmExec.post('/visits/check-in', { company: { name: `P2a Visit Co ${uid()}`, city: 'Doha' }, purpose: 'Introduction / First visit' });
    expect(ci.status).toBe(201); clientId = ci.body.clientId;
    const card = await crmExec.agent.post(`/api/crm/visits/${ci.body.id}/cards`).set('Authorization', `Bearer ${crmExec.token}`).attach('files', png, 'card.png');
    expect(card.status).toBe(201); cardFile = card.body[0].fileId;
    const ci2 = await crmExec2.post('/visits/check-in', { company: { name: `P2a Visit Co2 ${uid()}`, city: 'Doha' }, purpose: 'Introduction / First visit' });
    otherExecCard = (await crmExec2.agent.post(`/api/crm/visits/${ci2.body.id}/cards`).set('Authorization', `Bearer ${crmExec2.token}`).attach('files', png, 'card2.png')).body[0].fileId;

    const { order } = await newOrder(erpAdmin);
    const cand = await erpAdmin.post('/candidates', { orderId: order.id, name: `P2a Cand ${uid()}`, country: 'Nepal' });
    expect(cand.status).toBe(201);
    const doc = await erpAdmin.agent.post(`/api/erp/candidates/${cand.body.id}/documents`).set('Authorization', `Bearer ${erpAdmin.token}`).field('category', 'PASSPORT').attach('file', pdf(), 'passport.pdf');
    expect(doc.status).toBe(201); candFile = doc.body.fileId;
    const cv = await up(erpTeam, '/cv/intake/files', 'files', pdf(), 'cv.pdf');
    expect(cv.status).toBe(201);
    intakeFile = (await prisma.document.findFirstOrThrow({ where: { cvIntakeId: cv.body[0].id } })).fileId;
    orphan = (await saveUpload({ buffer: pdf(), originalname: 'orphan.pdf' }, ws, null)).id;
  });
  it('ERP users open recruitment files (candidate documents and CV intake)', async () => {
    for (const s of [erpTeam, erpAdmin, erpMd]) { expect((await file(s, candFile)).status).toBe(200); expect((await file(s, intakeFile)).status).toBe(200); }
  });
  it('ERP users cannot open CRM visiting cards, even administrators and the MD', async () => {
    for (const s of [erpTeam, erpAdmin, erpMd]) {
      const r = await file(s, cardFile); expect(r.status).toBe(403); expect(r.body.error.message).toMatch(/Marketing CRM/);
    }
  });
  it('the CRM opens visiting cards for the uploader and admins; never recruitment files', async () => {
    expect((await file(crmExec, cardFile)).status).toBe(200);
    expect((await file(crmAdmin, cardFile)).status).toBe(200);
    for (const s of [crmAdmin, crmExec]) { expect((await file(s, candFile)).status).toBe(403); expect((await file(s, intakeFile)).status).toBe(403); }
  });
  it('files not attached to any record are refused in both websites; unknown ids are 404', async () => {
    for (const s of [erpAdmin, erpMd, crmAdmin]) expect((await file(s, orphan)).status).toBe(403);
    expect((await file(erpAdmin, 999999999)).status).toBe(404);
  });
  it('the ERP company page no longer lists marketing visiting cards', async () => {
    const c = await erpAdmin.get(`/companies/${clientId}`);
    expect(c.status).toBe(200);
    expect(c.body.documents.some((d: any) => d.category === 'VISITING_CARD')).toBe(false);
  });
  it('rule table: every document owner and category', () => {
    const d = (x: any) => ({ category: 'OTHER', clientId: null, visitId: null, orderId: null, candidateId: null, cvIntakeId: null, ...x });
    const u = (role: string, id = 1) => ({ id, role });
    const f = (docs: any[], uploadedById: number | null = null) => ({ uploadedById, documents: docs });
    // ERP
    expect(fileRefusal('ERP', u('rec_team'), f([d({ candidateId: 1, category: 'PASSPORT' })]))).toBeNull();
    expect(fileRefusal('ERP', u('rec_team'), f([d({ cvIntakeId: 1, category: 'CV' })]))).toBeNull();
    expect(fileRefusal('ERP', u('rec_team'), f([d({ orderId: 1, category: 'DEMAND_LETTER' })]))).toBeNull();
    expect(fileRefusal('ERP', u('rec_team'), f([d({ clientId: 1, category: 'CR_COPY' })]))).toBeNull();
    expect(fileRefusal('ERP', u('md'), f([d({ clientId: 1, visitId: 1, category: 'VISITING_CARD' })]))).toMatch(/Marketing CRM/);
    expect(fileRefusal('ERP', u('md'), f([d({ clientId: 1, category: 'VISITING_CARD' })]))).toMatch(/Marketing CRM/);
    expect(fileRefusal('ERP', u('md'), f([]))).toMatch(/not attached/);
    // CRM
    expect(fileRefusal('CRM', u('mkt_admin'), f([d({ clientId: 1, visitId: 1, category: 'VISITING_CARD' })]))).toBeNull();
    expect(fileRefusal('CRM', u('mkt_admin'), f([d({ candidateId: 1 })]))).toMatch(/Recruitment ERP/);
    expect(fileRefusal('CRM', u('mkt_admin'), f([d({ cvIntakeId: 1 })]))).toMatch(/Recruitment ERP/);
    expect(fileRefusal('CRM', u('mkt_admin'), f([d({ orderId: 1, clientId: 1 })]))).toMatch(/Recruitment ERP/);
    expect(fileRefusal('CRM', u('mkt_exec', 5), f([d({ visitId: 2, visit: { userId: 5 } })]))).toBeNull(); // own visit
    expect(fileRefusal('CRM', u('mkt_exec', 5), f([d({ visitId: 2, visit: { userId: 6 } })]))).toMatch(/cannot open/); // someone else's visit, no company
    expect(fileRefusal('CRM', u('mkt_exec', 5), f([d({ visitId: 2, visit: { userId: 6 } })], 5))).toBeNull(); // but they uploaded it
    expect(fileRefusal('CRM', u('mkt_exec', 5), f([]))).toMatch(/not attached/);
  });
  it('company visiting cards stay visible to other executives in the CRM (unchanged rule)', async () => {
    expect((await file(crmExec, otherExecCard)).status).toBe(200);
  });
});

describe('3 · order finance fields are finance-only on the server', () => {
  const MONEY = { ratePerHead: 900, revenueTrigger: 'ARRIVED', qvcFee: 500, visaFee: 360, qvcPayer: 'CLIENT', visaPayer: 'CLIENT' };
  const KEYS = Object.keys(MONEY);
  let teamOrder: any, finOrder: any;
  it('a user without finance permission cannot set them on create (direct API request)', async () => {
    const c = await erpTeam.post('/companies', { name: `P2a Team Co ${uid()}`, city: 'Doha' });
    const r = await erpTeam.post('/orders', { clientId: c.body.id, trade: 'Cleaner', qty: 2, country: 'Nepal', salary: 1200, ...MONEY });
    expect(r.status).toBe(201); teamOrder = r.body;
    for (const k of KEYS) expect(r.body).not.toHaveProperty(k);
    expect(Number(r.body.salary)).toBe(1200); // job-offer details stay with recruiters
    const row = await prisma.order.findUniqueOrThrow({ where: { id: teamOrder.id } });
    expect(Number(row.ratePerHead ?? 0)).not.toBe(900); expect(row.revenueTrigger).not.toBe('ARRIVED');
    expect(Number(row.qvcFee ?? 0)).not.toBe(500); expect(Number(row.visaFee ?? 0)).not.toBe(360);
    expect(row.qvcPayer).not.toBe('CLIENT'); expect(row.visaPayer).not.toBe('CLIENT');
  });
  it('a finance user sets them; a non-finance user can neither see nor change them', async () => {
    finOrder = (await newOrder(erpAdmin, MONEY)).order;
    expect(finOrder).toMatchObject({ revenueTrigger: 'ARRIVED', qvcPayer: 'CLIENT', visaPayer: 'CLIENT' });
    expect(Number(finOrder.ratePerHead)).toBe(900);
    const detail = await erpTeam.get(`/orders/${finOrder.id}`);
    for (const k of KEYS) expect(detail.body).not.toHaveProperty(k);
    expect(detail.body.summary.revenueEarned).toBeUndefined();
    const list = (await erpTeam.get(`/orders?q=${encodeURIComponent(finOrder.code)}`)).body.items;
    expect(list).toHaveLength(1);
    for (const k of KEYS) expect(list[0]).not.toHaveProperty(k);
    const put = await erpTeam.put(`/orders/${finOrder.id}`, { ...MONEY, ratePerHead: 1, revenueTrigger: 'SELECTED', qvcPayer: 'LEADS_GLOBAL', notes: 'team edit' });
    expect(put.status).toBe(200);
    for (const k of KEYS) expect(put.body).not.toHaveProperty(k);
    const row = await prisma.order.findUniqueOrThrow({ where: { id: finOrder.id } });
    expect(row).toMatchObject({ revenueTrigger: 'ARRIVED', qvcPayer: 'CLIENT', notes: 'team edit' });
    expect(Number(row.ratePerHead)).toBe(900);
    const fin = await erpAdmin.get(`/orders/${finOrder.id}`);
    expect(fin.body).toMatchObject({ revenueTrigger: 'ARRIVED', qvcPayer: 'CLIENT' });
  });
  it('the candidate page does not reveal the order revenue trigger to non-finance users', async () => {
    const cand = await erpAdmin.post('/candidates', { orderId: finOrder.id, name: `P2a Trig ${uid()}`, country: 'Nepal' });
    expect((await erpTeam.get(`/candidates/${cand.body.id}`)).body.order).not.toHaveProperty('revenueTrigger');
    expect((await erpAdmin.get(`/candidates/${cand.body.id}`)).body.order.revenueTrigger).toBe('ARRIVED');
  });
});

describe('5 · attach, view and replace a CV file on a manually entered CV', () => {
  let item: any, order: any;
  beforeAll(async () => {
    order = (await newOrder(erpAdmin)).order;
    const r = await erpTeam.post('/cv/intake/manual', { fullName: `P2a Manual ${uid()}`, passportNo: `P2A${uid().toUpperCase()}`, source: 'Paper CV' });
    expect(r.status).toBe(201); item = r.body;
    expect(item.documents).toEqual([]);
  });
  it('validates the file', async () => {
    expect((await erpTeam.post(`/cv/intake/${item.id}/file`)).status).toBe(400); // no file
    const exe = await up(erpTeam, `/cv/intake/${item.id}/file`, 'file', Buffer.from('MZ\x90\x00binary'), 'cv.pdf');
    expect(exe.status).toBe(400);
    expect((await up(erpTeam, '/cv/intake/999999999/file', 'file', pdf(), 'cv.pdf')).status).toBe(404);
    expect(await prisma.document.count({ where: { cvIntakeId: item.id } })).toBe(0);
  });
  it('attaches the first file (version 1), audited; the CRM has no access to it', async () => {
    const r = await up(erpTeam, `/cv/intake/${item.id}/file`, 'file', pdf('v1'), 'scan-v1.pdf');
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ filename: 'scan-v1.pdf', status: 'Reviewed' });
    expect(r.body.documents).toHaveLength(1); expect(r.body.documents[0].version).toBe(1);
    expect((await file(erpTeam, r.body.documents[0].fileId)).status).toBe(200);
    expect((await file(crmAdmin, r.body.documents[0].fileId)).status).toBe(403);
    expect(await prisma.activityLog.findFirst({ where: { action: 'CV_FILE_ATTACHED', entityId: String(item.id) } })).toBeTruthy();
  });
  it('replaces the file: version 2 becomes current, version 1 is kept in the history', async () => {
    await prisma.document.updateMany({ where: { cvIntakeId: item.id, version: 1 }, data: { status: 'VERIFIED', note: 'checked by HR', expiryDate: new Date('2030-01-31') } });
    const r = await up(erpAdmin, `/cv/intake/${item.id}/file`, 'file', pdf('v2'), 'scan-v2.pdf');
    expect(r.status).toBe(201);
    expect(r.body.documents).toHaveLength(1); expect(r.body.documents[0].version).toBe(2); // list shows the current file only
    const h = (await erpTeam.get(`/cv/intake/${item.id}/documents`)).body;
    expect(h.map((d: any) => [d.version, d.isCurrent, d.file.originalName])).toEqual([[2, true, 'scan-v2.pdf'], [1, false, 'scan-v1.pdf']]);
    expect(h[0].uploadedBy).toBeTruthy();
    expect((await file(erpTeam, h[1].file.id)).status).toBe(200); // earlier version still opens
    expect(await prisma.activityLog.findFirst({ where: { action: 'CV_FILE_REPLACED', entityId: String(item.id) } })).toBeTruthy();
  });
  it('two uploads at the same moment still give one current version each with a unique number', async () => {
    const [a, b] = await Promise.all([up(erpTeam, `/cv/intake/${item.id}/file`, 'file', pdf('a'), 'a.pdf'), up(erpTeam, `/cv/intake/${item.id}/file`, 'file', pdf('b'), 'b.pdf')]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const docs = await prisma.document.findMany({ where: { cvIntakeId: item.id } });
    expect(docs.filter((d) => d.isCurrent)).toHaveLength(1);
    expect(new Set(docs.map((d) => d.version)).size).toBe(docs.length);
    expect(docs.map((d) => d.version).sort()).toEqual([1, 2, 3, 4]);
  });
  it('creating the candidate keeps every version with its status, expiry, note and uploader', async () => {
    const intakeDocs = await prisma.document.findMany({ where: { cvIntakeId: item.id }, orderBy: { version: 'asc' } });
    const c = await erpAdmin.post(`/cv/intake/${item.id}/candidate`, { orderId: order.id, name: item.fullName, passport: item.passportNo, country: 'Nepal' });
    expect(c.status).toBe(201);
    const candDocs = await prisma.document.findMany({ where: { candidateId: c.body.id }, orderBy: { version: 'asc' } });
    const pick = (d: any) => ({ category: d.category, fileId: d.fileId, version: d.version, isCurrent: d.isCurrent, status: d.status, note: d.note, expiryDate: d.expiryDate?.toISOString() ?? null, uploadedById: d.uploadedById });
    expect(candDocs.map(pick)).toEqual(intakeDocs.map(pick));
    expect(candDocs[0]).toMatchObject({ status: 'VERIFIED', note: 'checked by HR' });
    const detail = (await erpTeam.get(`/candidates/${c.body.id}`)).body;
    expect(detail.missingDocs).not.toContain('CV');
    expect(detail.documents.filter((d: any) => d.category === 'CV')).toHaveLength(4);
  });
  it('after the candidate exists the intake file can no longer be replaced', async () => {
    const r = await up(erpTeam, `/cv/intake/${item.id}/file`, 'file', pdf('late'), 'late.pdf');
    expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/candidate page/);
  });
  it('candidate documents still version through the shared service', async () => {
    const cand = await prisma.candidate.findFirstOrThrow({ where: { cvIntakeId: item.id } });
    const r = await erpTeam.agent.post(`/api/erp/candidates/${cand.id}/documents`).set('Authorization', `Bearer ${erpTeam.token}`).field('category', 'CV').attach('file', pdf('v5'), 'cv-v5.pdf');
    expect(r.status).toBe(201); expect(r.body.version).toBe(5);
    expect(await prisma.document.count({ where: { candidateId: cand.id, category: 'CV', isCurrent: true } })).toBe(1);
  });
});
