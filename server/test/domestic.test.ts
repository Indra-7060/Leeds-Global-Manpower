import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { decryptText } from '../src/lib/crypto';
import { makeUser, login, uid } from './helpers';

/** Domestic Workers module (sponsor cases, fee agreement, payments, guarantee, refund claims, documents, history). */
let md: any, admin: any, nitija: any, team: any, crm: any;
const ws = 'demo';
const pdf = (tag = uid()) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
const up = (s: any, url: string, fields: Record<string, string>, buf: Buffer, name: string) => {
  let r = s.agent.post(`/api/erp${url}`).set('Authorization', `Bearer ${s.token}`);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', buf, name);
};
const openFile = (s: any, app: 'erp' | 'crm', id: number) => s.agent.get(`/api/${app}/files/${id}`).set('Authorization', `Bearer ${s.token}`);
const isoDaysFromNow = (d: number) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
const isoMonthsAgo = (m: number, extraDays = 0) => { const x = new Date(); x.setUTCMonth(x.getUTCMonth() - m); x.setUTCDate(x.getUTCDate() + extraDays); return x.toISOString().slice(0, 10); };
const T = () => `T-domestic-${uid()}`;

beforeAll(async () => {
  const [a, b, c, d, e] = await Promise.all([makeUser('md'), makeUser('rec_admin'), makeUser('nitija'), makeUser('rec_team'), makeUser('mkt_admin')]);
  md = await login('erp', a.username!); admin = await login('erp', b.username!); nitija = await login('erp', c.username!); team = await login('erp', d.username!); crm = await login('crm', e.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

async function newCase(s: any, extra: Record<string, unknown> = {}) {
  const r = await s.post('/domestic', { customer: T(), category: 'Housemaid', origin: 'Philippines', ...extra });
  expect(r.status).toBe(201);
  return r.body;
}

describe('sponsor cases: create / read / update / validation', () => {
  it('creates a DW- case with defaults, encrypts the QID and only returns the masked last characters', async () => {
    const c = await newCase(team, { qid: '28412345678', mobile: '+974 5555 1234', workerName: 'Maria Santos', workerPassport: 'P1234567', notes: 'first notes' });
    expect(c.code).toMatch(/^DW-\d{3,}$/);
    expect(c.status).toBe('Customer Enquiry');
    expect(c.sponsorType).toBe('Qatari Citizen');
    expect(c.qidCipher).toBeUndefined();
    expect(c.qidLast).toBe('5678');
    expect(c.qidMasked).toBe('••••••5678');
    expect(c.workerName).toBe('Maria Santos');
    const row = await prisma.domesticCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.qidCipher).not.toContain('28412345678');
    expect(decryptText(row.qidCipher!)).toBe('28412345678'); // same algorithm/key as the Next.js app
    expect(row.createdById).toBe(team.user.id);
    const g = await team.get(`/domestic/${c.id}`);
    expect(g.status).toBe(200);
    expect(JSON.stringify(g.body)).not.toContain('qidCipher');
    expect(g.body.qidMasked).toBe('••••••5678');
    // non-finance users get no money parts at all
    for (const k of ['account', 'payments', 'refunds', 'balance']) expect(g.body[k]).toBeUndefined();
  });
  it('validates required fields, allowed values and handover ≥ arrival', async () => {
    const r = await team.post('/domestic', { customer: '', category: '', origin: '' });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.error.details)).toEqual(expect.arrayContaining(['customer', 'category', 'origin']));
    expect((await team.post('/domestic', { customer: T(), category: 'Cook', origin: 'India', status: 'Nope' })).status).toBe(400);
    expect((await team.post('/domestic', { customer: T(), category: 'Cook', origin: 'India', sponsorType: 'Company' })).status).toBe(400);
    const bad = await team.post('/domestic', { customer: T(), category: 'Cook', origin: 'India', arrivalDate: '2026-05-10', handoverDate: '2026-05-01' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.handoverDate).toBe('Handover cannot be before arrival.');
    // edit: the check uses the stored arrival date when only handover is sent
    const c = await newCase(team, { arrivalDate: '2026-05-10' });
    expect((await team.put(`/domestic/${c.id}`, { handoverDate: '2026-05-01' })).status).toBe(400);
    expect((await team.put(`/domestic/${c.id}`, { handoverDate: '2026-05-12' })).status).toBe(200);
  });
  it('edits fields, keeps the QID when blank, allows any listed status (as the Next.js edit form) and audits', async () => {
    const c = await newCase(team, { qid: '11122233344' });
    const u = await team.put(`/domestic/${c.id}`, { qid: '', mobile: '5000', status: 'Visa & Travel', workerName: '' });
    expect(u.status).toBe(200);
    expect(u.body.qidLast).toBe('3344');
    expect(u.body.status).toBe('Visa & Travel');
    expect(u.body.workerName).toBeNull();
    const row = await prisma.domesticCase.findUniqueOrThrow({ where: { id: c.id } });
    expect(decryptText(row.qidCipher!)).toBe('11122233344');
    expect(row.updatedAt).not.toBeNull();
    const logs = await prisma.activityLog.findMany({ where: { workspace: ws, entity: 'domestic', entityId: String(c.id) } });
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['DOMESTIC_CREATED', 'DOMESTIC_UPDATED']));
    expect(logs.find((l) => l.action === 'DOMESTIC_UPDATED')!.text).toContain('Customer Enquiry → Visa & Travel');
    expect(logs.every((l) => l.recordCode === c.code)).toBe(true);
    // replacing the QID
    const q = await team.put(`/domestic/${c.id}`, { qid: '99988877766' });
    expect(q.body.qidLast).toBe('7766');
  });
  it('lists with search, filters, paging and CSV (balance only for finance)', async () => {
    const name = T();
    const a = await newCase(team, { customer: name, category: 'Family Driver', sponsorType: 'Eligible Qatar Resident' });
    await newCase(team, { customer: `${name}-other`, category: 'Cook' });
    const l = await team.get(`/domestic?q=${encodeURIComponent(name)}&category=${encodeURIComponent('Family Driver')}&sponsorType=${encodeURIComponent('Eligible Qatar Resident')}`);
    expect(l.status).toBe(200);
    expect(l.body.items.map((x: any) => x.id)).toEqual([a.id]);
    expect(l.body.items[0].balance).toBeUndefined();
    expect(l.body.items[0].guarantee.state).toBe('No handover date');
    const paged = await team.get(`/domestic?q=${encodeURIComponent(name)}&pageSize=1&page=2&sort=customer`);
    expect(paged.body.total).toBe(2); expect(paged.body.items).toHaveLength(1); expect(paged.body.pages).toBe(2);
    expect((await md.get(`/domestic?q=${encodeURIComponent(name)}`)).body.items[0]).toHaveProperty('balance');
    const csvTeam = await team.get(`/domestic?q=${encodeURIComponent(name)}&format=csv`);
    expect(csvTeam.status).toBe(200); expect(csvTeam.text).toContain(name); expect(csvTeam.text).not.toContain('Balance due');
    const csvMd = await md.get(`/domestic?q=${encodeURIComponent(name)}&format=csv`);
    expect(csvMd.text).toContain('Balance due (QAR)');
  });
  it('meta returns lists; money lists only for finance', async () => {
    const t = (await team.get('/domestic/meta')).body;
    expect(t.statuses).toHaveLength(8); expect(t.categories).toContain('Housemaid'); expect(t.refundRule).toBeUndefined(); expect(t.accounts).toBeUndefined();
    const m = (await md.get('/domestic/meta')).body;
    expect(m.refundRule.effective).toBe('UNVERIFIED'); expect(m.defaultAccount).toBe('QIIB');
  });
  it('404 for unknown or invalid ids', async () => {
    expect((await team.get('/domestic/999999999')).status).toBe(404);
    expect((await team.get('/domestic/abc')).status).toBe(400);
  });
});

describe('status workflow (next step)', () => {
  it('advances one step at a time, audits "A → B", and stops at the last step', async () => {
    const c = await newCase(team);
    const a = await team.post(`/domestic/${c.id}/advance`);
    expect(a.status).toBe(200); expect(a.body.status).toBe('Worker Profiles'); expect(a.body.nextStatus).toBe('Client Selection');
    const log = await prisma.activityLog.findFirst({ where: { entity: 'domestic', entityId: String(c.id), action: 'DOMESTIC_STATUS' } });
    expect(log!.text).toBe(`${c.code}: Customer Enquiry → Worker Profiles`);
    await team.put(`/domestic/${c.id}`, { status: 'Guarantee / Complaints' });
    const last = await team.post(`/domestic/${c.id}/advance`);
    expect(last.status).toBe(409); expect(last.body.error.message).toBe('Already at the last step.');
  });
});

describe('finance: fee agreement, payments, balance (erp.finance only)', () => {
  let c: any;
  beforeAll(async () => { c = await newCase(team); });
  it('non-finance users cannot see or write money', async () => {
    expect((await team.put(`/domestic/${c.id}/account`, { agreedFee: 1000 })).status).toBe(403);
    expect((await team.post(`/domestic/${c.id}/payments`, { date: '2026-06-01', amount: 100 })).status).toBe(403);
    expect((await team.get('/domestic/payments')).status).toBe(403);
    expect((await team.get('/domestic/balances')).status).toBe(403);
    expect((await team.get('/domestic/refunds')).status).toBe(403);
    expect((await team.post('/domestic/refunds', { caseId: c.id })).status).toBe(403);
    const s = (await team.get('/domestic/summary')).body;
    expect(s.finance).toBeUndefined(); expect(typeof s.cases).toBe('number');
  });
  it('incoming payment needs a fee agreement first', async () => {
    const r = await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-01', amount: 500 });
    expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/fee agreement first/);
  });
  it('fee agreement upsert (agreed fee required) and audit', async () => {
    expect((await admin.put(`/domestic/${c.id}/account`, { govFees: 10 })).status).toBe(400);
    expect((await admin.put(`/domestic/${c.id}/account`, { agreedFee: -1 })).status).toBe(400);
    const a = await admin.put(`/domestic/${c.id}/account`, { agreedFee: 12000, govFees: 500, notes: 'signed' });
    expect(a.status).toBe(200); expect(Number(a.body.agreedFee)).toBe(12000);
    const b = await nitija.put(`/domestic/${c.id}/account`, { agreedFee: 12500, govFees: 500 });
    expect(Number(b.body.agreedFee)).toBe(12500);
    expect(await prisma.domesticAccount.count({ where: { caseId: c.id } })).toBe(1);
    const log = await prisma.activityLog.findFirst({ where: { entity: 'domestic', entityId: String(c.id), action: 'DOMESTIC_FEE_AGREEMENT' }, orderBy: { id: 'desc' } });
    expect(log!.text).toBe(`Fee agreement for ${c.code}: QAR 12500 (government fees 500)`);
  });
  it('payments: RC- receipt for incoming from the shared counter, direction/category rules, balance = fee − incoming', async () => {
    const p1 = await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-01', amount: 4000, category: 'Advance', reference: 'QIIB-1' });
    expect(p1.status).toBe(201); expect(p1.body.receiptNo).toMatch(/^RC-\d+$/); expect(p1.body.account).toBe('QIIB');
    const p2 = await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-10', amount: 3000, category: 'Deployment balance' });
    expect(Number(p2.body.receiptNo.slice(3))).toBeGreaterThan(Number(p1.body.receiptNo.slice(3)));
    expect((await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-10', amount: 10, direction: 'Outgoing', category: 'Advance' })).status).toBe(400);
    expect((await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-10', amount: 10, direction: 'Incoming', category: 'Refund paid' })).status).toBe(400);
    expect((await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-10', amount: 0 })).status).toBe(400);
    expect((await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-10', amount: 5, account: 'Swiss bank' })).status).toBe(400);
    // a refund is paid only after the Managing Director approved a refund claim, and never above the approved estimates
    const refund = (amount: number) => admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-11', amount, direction: 'Outgoing', category: 'Refund paid' });
    const noClaim = await refund(200);
    expect(noClaim.status).toBe(409); expect(noClaim.body.error.message).toMatch(/after the Managing Director approves a refund claim/);
    const { workspace } = (await prisma.domesticCase.findUniqueOrThrow({ where: { id: c.id } }));
    await prisma.refundClaim.create({ data: { workspace, code: `RF-T${Date.now()}`, caseId: c.id, monthsServed: 1, reason: 'Worker absconds', evidence: 'test', feePaid: 7000, estimate: 250, status: 'Approved' } });
    const tooMuch = await refund(300);
    expect(tooMuch.status).toBe(400); expect(tooMuch.body.error.details.amount).toMatch(/exceed the approved amount \(QAR 250\.00/);
    const out = await refund(200);
    expect(out.status).toBe(201); expect(out.body.receiptNo).toBe('');
    expect((await refund(60)).status).toBe(400); // 200 already paid + 60 > 250 approved
    const d = (await md.get(`/domestic/${c.id}`)).body;
    expect(d.balance).toEqual({ received: 7000, refunded: 200, balance: 5500, overpaid: 0 }); // refunds paid never reduce what is owed
    expect(d.payments).toHaveLength(3);
    // correction keeps the receipt number; there is no payment DELETE (A2 pending)
    const fix = await admin.put(`/domestic/${c.id}/payments/${p2.body.id}`, { date: '2026-06-10', amount: 3500, category: 'Deployment balance' });
    expect(fix.status).toBe(200); expect(fix.body.receiptNo).toBe(p2.body.receiptNo);
    expect((await md.get(`/domestic/${c.id}`)).body.balance.balance).toBe(5000);
    expect((await md.del(`/domestic/${c.id}/payments/${p2.body.id}`)).status).toBe(404);
    expect(await prisma.receivablePayment.count({ where: { domesticCaseId: c.id } })).toBe(3);
    const bal = (await md.get(`/domestic/balances?q=${encodeURIComponent(c.customer)}`)).body.items[0];
    expect(bal).toMatchObject({ agreedFee: 12500, received: 7500, balance: 5000, state: 'Balance due' });
    const ledger = await md.get(`/domestic/payments?q=${encodeURIComponent(c.code)}&direction=Incoming`);
    expect(ledger.body.total).toBe(2);
    expect((await md.get(`/domestic/payments?q=${encodeURIComponent(c.code)}&format=csv`)).text).toContain(p1.body.receiptNo);
    const s = (await md.get('/domestic/summary')).body;
    expect(s.finance.balanceDue).toBeGreaterThanOrEqual(5000);
  });
  it('history hides money lines from non-finance users', async () => {
    const all = (await md.get(`/domestic/${c.id}/history`)).body;
    expect(all.some((l: any) => l.action === 'DOMESTIC_PAYMENT_ADDED')).toBe(true);
    const mine = (await team.get(`/domestic/${c.id}/history`)).body;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((l: any) => /QAR/.test(l.text))).toBe(false);
  });
});

describe('guarantee window (handover + 9 months, V8-Q3 assumption)', () => {
  it('computes Active / Expiring soon / Expired and filters the guarantees list', async () => {
    const tag = T();
    const active = await newCase(team, { customer: `${tag}-a`, handoverDate: isoDaysFromNow(-10) });
    const soon = await newCase(team, { customer: `${tag}-s`, handoverDate: isoMonthsAgo(9, 10) });
    const expired = await newCase(team, { customer: `${tag}-e`, handoverDate: isoMonthsAgo(10) });
    const d = (await team.get(`/domestic/${active.id}`)).body;
    expect(d.guarantee.state).toBe('Active'); expect(d.guarantee.start).toBe(isoDaysFromNow(-10));
    const g = (await team.get(`/domestic/guarantees?q=${encodeURIComponent(tag)}`)).body.items;
    const st = Object.fromEntries(g.map((x: any) => [x.id, x.guarantee.state]));
    expect(st[active.id]).toBe('Active'); expect(st[soon.id]).toBe('Expiring soon'); expect(st[expired.id]).toBe('Expired');
    const only = (await team.get(`/domestic/guarantees?q=${encodeURIComponent(tag)}&state=${encodeURIComponent('Expiring soon')}`)).body.items;
    expect(only.map((x: any) => x.id)).toEqual([soon.id]);
    expect((await team.get(`/domestic/guarantees?q=${encodeURIComponent(tag)}&format=csv`)).text).toContain('Guarantee ends');
    const s = (await team.get('/domestic/summary')).body;
    expect(s.guarantees.expiringSoon).toBeGreaterThanOrEqual(1);
  });
});

describe('refund claims (estimate exactly as Next.js; MD-only decision)', () => {
  let c: any;
  beforeAll(async () => {
    c = await newCase(team);
    await admin.put(`/domestic/${c.id}/account`, { agreedFee: 12000, govFees: 500 });
    await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-01', amount: 12000, category: 'Advance' });
  });
  it('validates input (months 0–9, reason, evidence)', async () => {
    expect((await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 10, reason: 'Worker absconds', evidence: 'x' })).body.error.details.monthsServed).toMatch(/0–9/);
    expect((await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 2, reason: 'Bored', evidence: 'x' })).status).toBe(400);
    expect((await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 2, reason: 'Worker absconds', evidence: '' })).status).toBe(400);
    expect((await admin.post('/domestic/refunds', { caseId: 999999999, monthsServed: 2, reason: 'Worker absconds', evidence: 'x' })).status).toBe(404);
  });
  it('creates RF- claims with the server-side estimate (fee defaults to payments received, gov fees to the agreement)', async () => {
    const a = await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 2, reason: 'Worker absconds', evidence: 'Police report' });
    expect(a.status).toBe(201); expect(a.body.code).toMatch(/^RF-\d{3,}$/);
    expect(Number(a.body.feePaid)).toBe(12000); expect(Number(a.body.govFees)).toBe(500);
    expect(Number(a.body.estimate)).toBe(11500); // < 3 months: fee − gov fees
    expect(a.body.status).toBe('Pending review'); expect(a.body.ruleVersion).toBe('MD-21-2021 draft-1');
    const b = await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 5, reason: 'Chronic illness', evidence: 'Medical report', feePaid: 10000, govFees: 0 });
    expect(Number(b.body.estimate)).toBe(7000); // 10000 × (1 − 0.15 × 2)
    const d = await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 4, reason: 'Other / disputed', evidence: 'Letter' });
    expect(d.body.estimate).toBeNull(); // review required
    const e = await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 9, reason: 'Worker refuses work', evidence: 'Letter' });
    expect(Number(e.body.estimate)).toBe(0);
    const est = (await admin.post('/domestic/refunds/estimate', { fee: 12000, govFees: 500, monthsServed: 2, reason: 'Worker absconds' })).body;
    expect(est.estimate).toBe(11500); expect(est.note).toMatch(/Indicative calculation only/);
    const log = await prisma.activityLog.findFirst({ where: { entity: 'refunds', recordCode: a.body.code } });
    expect(log!.text).toContain(`for ${c.code}`);
  });
  it('only the Managing Director decides, with a required note; decided claims are immutable; nothing is paid', async () => {
    const claim = (await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 1, reason: 'Medical unfitness', evidence: 'Medical' })).body;
    const before = await prisma.receivablePayment.count({ where: { domesticCaseId: c.id } });
    for (const s of [admin, nitija, team]) expect((await s.post(`/domestic/refunds/${claim.id}/decision`, { decision: 'Approved', note: 'ok' })).status).toBe(403);
    expect((await md.post(`/domestic/refunds/${claim.id}/decision`, { decision: 'Approved', note: '   ' })).status).toBe(400);
    const ok = await md.post(`/domestic/refunds/${claim.id}/decision`, { decision: 'Approved', note: 'Approved after review' });
    expect(ok.status).toBe(200); expect(ok.body.status).toBe('Approved'); expect(ok.body.decidedById).toBe(md.user.id);
    expect(await prisma.receivablePayment.count({ where: { domesticCaseId: c.id } })).toBe(before);
    expect((await md.post(`/domestic/refunds/${claim.id}/decision`, { decision: 'Rejected', note: 'x' })).body.error.message).toBe('Already approved.');
    expect((await admin.put(`/domestic/refunds/${claim.id}`, { monthsServed: 1, reason: 'Medical unfitness', evidence: 'changed' })).status).toBe(409);
    expect((await admin.del(`/domestic/refunds/${claim.id}`)).status).toBe(409);
    const list = (await admin.get(`/domestic/refunds?caseId=${c.id}&status=Approved`)).body;
    expect(list.items.map((x: any) => x.id)).toContain(claim.id); expect(list.canDecide).toBe(false);
    expect((await md.get('/domestic/refunds')).body.canDecide).toBe(true);
    expect((await admin.get(`/domestic/refunds?caseId=${c.id}&format=csv`)).text).toContain('Review required');
  });
  it('pending claims can be edited (estimate recomputed) or deleted by finance users', async () => {
    const claim = (await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 1, reason: 'Worker absconds', evidence: 'x' })).body;
    const u = await admin.put(`/domestic/refunds/${claim.id}`, { monthsServed: 4, reason: 'Worker absconds', evidence: 'y' });
    expect(u.status).toBe(200); expect(Number(u.body.estimate)).toBe(9700); // 12000 × 0.85 − 500
    expect((await team.del(`/domestic/refunds/${claim.id}`)).status).toBe(403);
    expect((await admin.del(`/domestic/refunds/${claim.id}`)).status).toBe(200);
    expect(await prisma.refundClaim.findUnique({ where: { id: claim.id } })).toBeNull();
  });
});

describe('archive / restore / delete guards', () => {
  it('archive needs admin + reason, hides from the list, blocks new work, restore brings it back', async () => {
    const c = await newCase(team);
    expect((await team.post(`/domestic/${c.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await admin.post(`/domestic/${c.id}/archive`, {})).status).toBe(400);
    const a = await admin.post(`/domestic/${c.id}/archive`, { reason: 'Sponsor withdrew' });
    expect(a.status).toBe(200); expect(a.body.archiveReason).toBe('Sponsor withdrew');
    expect((await team.get(`/domestic?q=${encodeURIComponent(c.customer)}`)).body.total).toBe(0);
    expect((await team.get(`/domestic?q=${encodeURIComponent(c.customer)}&archived=1`)).body.total).toBe(1);
    expect((await team.post(`/domestic/${c.id}/advance`)).status).toBe(409);
    expect((await team.put(`/domestic/${c.id}`, { status: 'Visa & Travel' })).status).toBe(409);
    expect((await team.put(`/domestic/${c.id}`, { mobile: '7000' })).status).toBe(200); // details can still be corrected
    expect((await up(team, `/domestic/${c.id}/documents`, { category: 'PASSPORT' }, pdf(), 'p.pdf')).status).toBe(409);
    expect((await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-01', amount: 5, direction: 'Outgoing', category: 'Refund paid' })).status).toBe(409);
    const d = (await team.get(`/domestic/${c.id}`)).body; expect(d.archivedBy).toBe(admin.user.name);
    expect((await team.post(`/domestic/${c.id}/restore`)).status).toBe(403);
    expect((await admin.post(`/domestic/${c.id}/restore`)).status).toBe(200);
    expect((await team.get(`/domestic?q=${encodeURIComponent(c.customer)}`)).body.total).toBe(1);
    const acts = (await prisma.activityLog.findMany({ where: { entity: 'domestic', entityId: String(c.id) } })).map((l) => l.action);
    expect(acts).toEqual(expect.arrayContaining(['DOMESTIC_ARCHIVED', 'DOMESTIC_RESTORED']));
  });
  it('a case with a pending refund claim cannot be archived', async () => {
    const c = await newCase(team);
    await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 1, reason: 'Worker absconds', evidence: 'x', feePaid: 100 });
    const r = await admin.post(`/domestic/${c.id}/archive`, { reason: 'x' });
    expect(r.status).toBe(409); expect(r.body.error.details.blockers).toHaveLength(1);
  });
  it('delete: admin only; refused with fee agreement / payments / refunds / contracts / documents / warranty links', async () => {
    const plain = await newCase(team);
    expect((await team.del(`/domestic/${plain.id}`)).status).toBe(403);
    expect((await admin.del(`/domestic/${plain.id}`)).status).toBe(200);
    expect(await prisma.domesticCase.findUnique({ where: { id: plain.id } })).toBeNull();
    expect(await prisma.activityLog.count({ where: { entity: 'domestic', entityId: String(plain.id), action: 'DOMESTIC_DELETED' } })).toBe(1);

    const withAcc = await newCase(team); await admin.put(`/domestic/${withAcc.id}/account`, { agreedFee: 1 });
    expect((await admin.del(`/domestic/${withAcc.id}`)).body.error.message).toMatch(/fee agreement, payments, refund claims or contracts/);
    const withContract = await newCase(team);
    await prisma.contract.create({ data: { workspace: ws, code: `CT-T${uid()}`.slice(0, 20), division: 'domestic', domesticCaseId: withContract.id, title: 'Sponsor agreement' } });
    expect((await admin.del(`/domestic/${withContract.id}`)).status).toBe(409);
    const withDoc = await newCase(team);
    expect((await up(team, `/domestic/${withDoc.id}/documents`, { category: 'OTHER' }, pdf(), 'o.pdf')).status).toBe(201);
    expect((await admin.del(`/domestic/${withDoc.id}`)).body.error.message).toMatch(/1 document/);
    const withWarranty = await newCase(team);
    await prisma.warrantyCase.create({ data: { workspace: ws, code: `WR-T${uid()}`.slice(0, 20), division: 'Domestic', issue: 'Complaint', domesticCaseId: withWarranty.id } });
    expect((await admin.del(`/domestic/${withWarranty.id}`)).body.error.message).toMatch(/warranty case/);
    for (const x of [withAcc, withContract, withDoc, withWarranty]) expect(await prisma.domesticCase.findUnique({ where: { id: x.id } })).not.toBeNull();
  });
});

describe('sponsor documents (versioned, ERP-only)', () => {
  it('upload → v1, replace → v2 with history kept, opens in the ERP but not in the CRM, audited', async () => {
    const c = await newCase(team);
    expect((await up(team, `/domestic/${c.id}/documents`, { category: 'NOPE' }, pdf(), 'x.pdf')).status).toBe(400);
    const v1 = await up(team, `/domestic/${c.id}/documents`, { category: 'DOMESTIC_CONTRACT' }, pdf('one'), 'contract-v1.pdf');
    expect(v1.status).toBe(201); expect(v1.body.version).toBe(1); expect(v1.body.domesticCaseId).toBe(c.id);
    const v2 = await up(admin, `/domestic/${c.id}/documents`, { category: 'DOMESTIC_CONTRACT' }, pdf('two'), 'contract-v2.pdf');
    expect(v2.body.version).toBe(2);
    const d = (await team.get(`/domestic/${c.id}`)).body;
    const docs = d.documents.filter((x: any) => x.category === 'DOMESTIC_CONTRACT');
    expect(docs.map((x: any) => [x.version, x.isCurrent])).toEqual([[2, true], [1, false]]);
    expect(docs[0].file.originalName).toBe('contract-v2.pdf'); expect(docs[1].uploadedBy).toBe(team.user.name);
    // M9: signed contracts follow the Contracts permission (erp.contracts.view – MD / Admin Manager)
    expect((await openFile(team, 'erp', v1.body.fileId)).status).toBe(403);
    expect((await openFile(md, 'erp', v1.body.fileId)).status).toBe(200);
    expect((await openFile(crm, 'crm', v2.body.fileId)).status).toBe(403);
    const h = (await team.get(`/domestic/${c.id}/history`)).body;
    expect(h.filter((l: any) => l.action === 'DOCUMENT_UPLOADED').map((l: any) => l.text)).toEqual(expect.arrayContaining(['Domestic contract v2 uploaded for ' + c.code, 'Domestic contract v1 uploaded for ' + c.code]));
  });
});

describe('workspace isolation and history from both apps', () => {
  it('a case of another workspace is not visible; Next.js-style log rows (recordCode only) appear in the history', async () => {
    const other = await prisma.domesticCase.create({ data: { workspace: 'live', code: `DW-T${uid()}`.slice(0, 20), customer: T(), origin: 'Kenya' } });
    expect((await team.get(`/domestic/${other.id}`)).status).toBe(404);
    await prisma.domesticCase.delete({ where: { id: other.id } });
    const c = await newCase(team);
    await prisma.activityLog.create({ data: { workspace: ws, entity: 'domestic', recordCode: c.code, text: `Domestic case ${c.code} updated` } });
    await prisma.activityLog.create({ data: { workspace: ws, entity: 'domestic', recordCode: c.code, text: `Incoming QAR 10 Advance on ${c.code} — receipt RC-1` } });
    const h = (await team.get(`/domestic/${c.id}/history`)).body.map((l: any) => l.text);
    expect(h).toContain(`Domestic case ${c.code} updated`);
    expect(h.some((t: string) => t.startsWith('Incoming QAR'))).toBe(false);
    expect((await md.get(`/domestic/${c.id}/history`)).body.some((l: any) => l.text.startsWith('Incoming QAR'))).toBe(true);
  });
});
