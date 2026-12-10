import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { localDate } from '../src/lib/dates';
import { makeUser, login, uid } from './helpers';

/** 6 · Corporate placements: companies, vacancies, placements, documents, fees & receipts (finance), history, summary. */
let admin: any, team: any, md: any, crm: any;
const ws = 'demo';
const T = `T-corp-${uid()}`;
const pdf = (tag = uid()) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF`);
const up = (s: any, url: string, buf: Buffer, name: string, fields: Record<string, string>) => {
  let r = s.agent.post(`/api/erp${url}`).set('Authorization', `Bearer ${s.token}`);
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  return r.attach('file', buf, name);
};
const openFile = (s: any, appName: 'erp' | 'crm', id: number) => s.agent.get(`/api/${appName}/files/${id}`).set('Authorization', `Bearer ${s.token}`);
const logs = (entity: string, entityId: number) => prisma.activityLog.findMany({ where: { workspace: ws, entity, entityId: String(entityId) }, orderBy: { id: 'asc' } });

beforeAll(async () => {
  const [ra, rt, m, ma] = await Promise.all([makeUser('rec_admin'), makeUser('rec_team'), makeUser('md'), makeUser('mkt_admin')]);
  admin = await login('erp', ra.username!); team = await login('erp', rt.username!); md = await login('erp', m.username!); crm = await login('crm', ma.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

async function newCompany(s = team, extra: Record<string, unknown> = {}) {
  const c = await s.post('/corporate/companies', { name: `${T} Co ${uid()}`, sector: 'Banking', ...extra }); expect(c.status).toBe(201);
  return c.body;
}
async function newVacancy(s = team, extra: Record<string, unknown> = {}) {
  const co = extra.clientId ? null : await newCompany(s);
  const v = await s.post('/corporate/vacancies', { clientId: co?.id, title: `${T} Accountant`, category: 'Accountant', quantity: 2, ...extra }); expect(v.status).toBe(201);
  return v.body;
}
async function newPlacement(s = team, extra: Record<string, unknown> = {}) {
  const vacancyId = extra.vacancyId ?? (await newVacancy(s)).id;
  const p = await s.post('/corporate/placements', { vacancyId, candidateName: `${T} Candidate ${uid()}`, source: 'Local Qatar', ...extra }); expect(p.status).toBe(201);
  return p.body;
}

describe('corporate companies (segment Corporate / Both)', () => {
  it('creates a Corporate company with the Express duplicate rule and lists it only here', async () => {
    const name = `${T} Bank ${uid()}`;
    const c = await team.post('/corporate/companies', { name, city: 'Doha', stage: 'Prospect' });
    expect(c.status).toBe(201); expect(c.body.segment).toBe('Corporate'); expect(c.body.stage).toBe('Prospect');
    const dup = await team.post('/corporate/companies', { name: `  ${name.toUpperCase()} ` });
    expect(dup.status).toBe(409); expect(dup.body.error.message).toMatch(/already exists/);
    expect((await team.post('/corporate/companies', { name: '' })).status).toBe(400);
    const list = await team.get(`/corporate/companies?q=${encodeURIComponent(name)}`);
    expect(list.body.items.map((x: any) => x.id)).toContain(c.body.id);
    expect((await team.get(`/corporate/companies/lookup?q=${encodeURIComponent(name)}`)).body.map((x: any) => x.id)).toContain(c.body.id);
    // the blue-collar company screens keep hiding Corporate companies (C4 pending)
    expect((await team.get(`/companies/lookup?q=${encodeURIComponent(name)}`)).body).toHaveLength(0);
    const row = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'clients', entityId: String(c.body.id), action: 'COMPANY_CREATED' } });
    expect(row).toBeTruthy();
  });
  it('a "Both" company appears in the corporate list', async () => {
    const name = `${T} Both ${uid()}`;
    const c = await prisma.client.create({ data: { workspace: ws, name, nameKey: name.toLowerCase(), segment: 'Both' } });
    expect((await team.get(`/corporate/companies?q=${encodeURIComponent(name)}`)).body.items.map((x: any) => x.id)).toContain(c.id);
    expect((await team.post('/corporate/vacancies', { clientId: c.id, title: 'Engineer', quantity: 1 })).status).toBe(201);
  });
});

describe('vacancies', () => {
  it('validates input and refuses Blue-Collar companies (Next.js saveVacancy wording)', async () => {
    const co = await newCompany();
    const bad = await team.post('/corporate/vacancies', { clientId: co.id, quantity: 0, source: 'Mars' });
    expect(bad.status).toBe(400); expect(Object.keys(bad.body.error.details)).toEqual(expect.arrayContaining(['title', 'quantity', 'source']));
    const blue = await team.post('/companies', { name: `${T} Labour ${uid()}` }); expect(blue.status).toBe(201);
    const r = await team.post('/corporate/vacancies', { clientId: blue.body.id, title: 'Mason', quantity: 1 });
    expect(r.status).toBe(400); expect(r.body.error.message).toMatch(/Blue-Collar client.*“Corporate” or “Both”/);
    expect((await team.post('/corporate/vacancies', { clientId: 99999999, title: 'X', quantity: 1 })).status).toBe(400);
  });
  it('creates with a VC- code, defaults and an audit row; edits, filters, CSV', async () => {
    const v = await newVacancy();
    expect(v.code).toMatch(/^VC-\d{4,}$/); expect(v.status).toBe('Open'); expect(v.source).toBe('Local Qatar');
    const created = await logs('vacancies', v.id); expect(created[0].action).toBe('VACANCY_CREATED'); expect(created[0].recordCode).toBe(v.code);
    const e = await team.put(`/corporate/vacancies/${v.id}`, { status: 'Filled', quantity: 3 });
    expect(e.status).toBe(200); expect(e.body.status).toBe('Filled'); expect(e.body.quantity).toBe(3); expect(e.body.title).toBe(v.title);
    expect((await team.put(`/corporate/vacancies/${v.id}`, { quantity: -1 })).status).toBe(400);
    expect((await team.put(`/corporate/vacancies/${v.id}/status`, { status: 'Closed' })).body.status).toBe('Closed');
    expect((await team.put(`/corporate/vacancies/${v.id}/status`, { status: 'Nope' })).status).toBe(400);
    const list = await team.get(`/corporate/vacancies?q=${v.code}&status=Closed`);
    expect(list.body.items.map((x: any) => x.id)).toEqual([v.id]);
    expect((await team.get(`/corporate/vacancies?q=${v.code}&status=Open`)).body.items).toHaveLength(0);
    expect((await team.get(`/corporate/vacancies?clientId=${v.clientId}`)).body.items.map((x: any) => x.id)).toContain(v.id);
    const csv = await team.get(`/corporate/vacancies?q=${v.code}&format=csv`);
    expect(csv.status).toBe(200); expect(csv.headers['content-type']).toMatch(/text\/csv/); expect(csv.text).toContain(v.code); expect(csv.text).toContain('Positions');
    const hist = await team.get(`/corporate/vacancies/${v.id}/history`);
    expect(hist.body.map((h: any) => h.action)).toEqual(expect.arrayContaining(['VACANCY_CREATED', 'VACANCY_UPDATED', 'VACANCY_STATUS']));
  });
  it('archive / restore with a reason – administrators only; archived vacancies take no new placements', async () => {
    const v = await newVacancy();
    expect((await team.post(`/corporate/vacancies/${v.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await admin.post(`/corporate/vacancies/${v.id}/archive`, {})).status).toBe(400);
    const a = await admin.post(`/corporate/vacancies/${v.id}/archive`, { reason: 'Client paused hiring' });
    expect(a.status).toBe(200); expect(a.body.archiveReason).toBe('Client paused hiring');
    expect((await team.get(`/corporate/vacancies?q=${v.code}`)).body.items).toHaveLength(0);
    expect((await team.get(`/corporate/vacancies?q=${v.code}&archived=1`)).body.items).toHaveLength(1);
    expect((await team.post('/corporate/placements', { vacancyId: v.id, candidateName: 'Late' })).status).toBe(409);
    expect((await team.put(`/corporate/vacancies/${v.id}`, { title: 'Changed' })).status).toBe(409);
    expect((await team.post(`/corporate/vacancies/${v.id}/restore`)).status).toBe(403);
    expect((await admin.post(`/corporate/vacancies/${v.id}/restore`)).status).toBe(200);
    expect((await logs('vacancies', v.id)).map((l) => l.action)).toEqual(expect.arrayContaining(['VACANCY_ARCHIVED', 'VACANCY_RESTORED']));
  });
  it('delete: administrators only, and only without placements', async () => {
    const v = await newVacancy();
    await newPlacement(team, { vacancyId: v.id });
    expect((await team.del(`/corporate/vacancies/${v.id}`)).status).toBe(403);
    const r = await admin.del(`/corporate/vacancies/${v.id}`); expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/placement/);
    const empty = await newVacancy();
    expect((await admin.del(`/corporate/vacancies/${empty.id}`)).status).toBe(200);
    expect(await prisma.corporateVacancy.findUnique({ where: { id: empty.id } })).toBeNull();
    expect((await logs('vacancies', empty.id)).map((l) => l.action)).toContain('VACANCY_DELETED');
  });
});

describe('placements', () => {
  it('Joined ⇔ confirmed joining date (exact Next.js rule and wording)', async () => {
    const v = await newVacancy();
    const a = await team.post('/corporate/placements', { vacancyId: v.id, candidateName: 'A', stage: 'Joined' });
    expect(a.status).toBe(400); expect(a.body.error.message).toBe('Stage “Joined” needs the confirmed joining date.'); expect(a.body.error.details.joiningDate).toBeTruthy();
    const b = await team.post('/corporate/placements', { vacancyId: v.id, candidateName: 'B', stage: 'Offer', joiningDate: '2026-01-05' });
    expect(b.status).toBe(400); expect(b.body.error.message).toBe('A confirmed joining date means the stage must be “Joined”.');
    const p = await newPlacement(team, { vacancyId: v.id, country: 'india', source: 'Overseas' });
    expect(p.code).toMatch(/^PL-\d{4,}$/); expect(p.stage).toBe('Shortlisted'); expect(p.country).toBe('India');
    // stage change
    expect((await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Joined' })).status).toBe(400);
    const j = await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Joined', joiningDate: '2026-02-01' });
    expect(j.status).toBe(200); expect(j.body.stage).toBe('Joined'); expect(String(j.body.joiningDate).slice(0, 10)).toBe('2026-02-01');
    const c = await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Cancelled' });
    expect(c.status).toBe(400); expect(c.body.error.message).toBe('A confirmed joining date means the stage must be “Joined”.');
    const c2 = await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Cancelled', joiningDate: null });
    expect(c2.status).toBe(200); expect(c2.body.joiningDate).toBeNull();
    // full edit keeps the rule too
    expect((await team.put(`/corporate/placements/${p.id}`, { stage: 'Joined' })).status).toBe(400);
    const e = await team.put(`/corporate/placements/${p.id}`, { stage: 'Interview', notes: 'Second round' });
    expect(e.status).toBe(200); expect(e.body.notes).toBe('Second round');
    expect((await logs('placements', p.id)).map((l) => l.action)).toEqual(expect.arrayContaining(['PLACEMENT_CREATED', 'PLACEMENT_STAGE', 'PLACEMENT_UPDATED']));
  });
  it('list filters (stage, vacancy, company), search and CSV; vacancy detail shows its placements', async () => {
    const v = await newVacancy();
    const p1 = await newPlacement(team, { vacancyId: v.id });
    const p2 = await newPlacement(team, { vacancyId: v.id, stage: 'Joined', joiningDate: localDate() });
    const byVac = await team.get(`/corporate/placements?vacancyId=${v.id}`);
    expect(byVac.body.items.map((x: any) => x.id).sort()).toEqual([p1.id, p2.id].sort());
    expect((await team.get(`/corporate/placements?vacancyId=${v.id}&stage=Joined`)).body.items.map((x: any) => x.id)).toEqual([p2.id]);
    expect((await team.get(`/corporate/placements?clientId=${v.clientId}`)).body.items).toHaveLength(2);
    expect((await team.get(`/corporate/placements?q=${encodeURIComponent(p1.candidateName)}`)).body.items.map((x: any) => x.id)).toEqual([p1.id]);
    const csv = await team.get(`/corporate/placements?vacancyId=${v.id}&format=csv`);
    expect(csv.text).toContain(p1.code); expect(csv.text).toContain('Confirmed joining');
    const d = await team.get(`/corporate/vacancies/${v.id}`);
    expect(d.body.placements).toHaveLength(2); expect(d.body.summary).toMatchObject({ candidates: 2, joined: 1 });
    expect(d.body.placements[0].feeStatus).toBeUndefined();
  });
  it('archive / restore (admin, reason); archived placements cannot be changed', async () => {
    const p = await newPlacement();
    expect((await team.post(`/corporate/placements/${p.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await admin.post(`/corporate/placements/${p.id}/archive`, { reason: 'Duplicate entry' })).status).toBe(200);
    expect((await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Interview' })).status).toBe(409);
    expect((await team.get(`/corporate/placements?q=${p.code}`)).body.items).toHaveLength(0);
    expect((await team.get(`/corporate/placements?q=${p.code}&archived=1`)).body.items).toHaveLength(1);
    expect((await admin.post(`/corporate/placements/${p.id}/restore`)).status).toBe(200);
    expect((await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Interview' })).status).toBe(200);
  });
});

describe('placement documents', () => {
  it('upload → v1, replace → v2 with history; ERP opens, CRM cannot; delete is then refused', async () => {
    const p = await newPlacement();
    expect((await up(team, `/corporate/placements/${p.id}/documents`, pdf(), 'x.pdf', { category: 'NOT_A_TYPE' })).status).toBe(400);
    const v1 = await up(team, `/corporate/placements/${p.id}/documents`, pdf(), 'contract-v1.pdf', { category: 'CORPORATE_CONTRACT' });
    expect(v1.status).toBe(201); expect(v1.body.version).toBe(1); expect(v1.body.placementId).toBe(p.id);
    const v2 = await up(team, `/corporate/placements/${p.id}/documents`, pdf(), 'contract-v2.pdf', { category: 'CORPORATE_CONTRACT' });
    expect(v2.status).toBe(201); expect(v2.body.version).toBe(2);
    const d = await team.get(`/corporate/placements/${p.id}`);
    const docs = d.body.documents.filter((x: any) => x.category === 'CORPORATE_CONTRACT');
    expect(docs.map((x: any) => [x.version, x.isCurrent])).toEqual([[2, true], [1, false]]);
    // M9: signed contracts follow the Contracts permission (erp.contracts.view – MD / Admin Manager)
    expect((await openFile(team, 'erp', v1.body.fileId)).status).toBe(403);
    expect((await openFile(md, 'erp', v1.body.fileId)).status).toBe(200);
    expect((await openFile(crm, 'crm', v2.body.fileId)).status).toBe(403);
    const del = await admin.del(`/corporate/placements/${p.id}`); expect(del.status).toBe(409); expect(del.body.error.message).toMatch(/document/);
    expect((await team.get(`/corporate/placements/${p.id}/history`)).body.map((h: any) => h.action)).toContain('DOCUMENT_UPLOADED');
  });
});

describe('placement fees & receipts (finance only)', () => {
  let p: any, feeId: number;
  beforeAll(async () => { p = await newPlacement(); });
  it('non-finance users cannot set or see fees', async () => {
    expect((await team.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'one' })).status).toBe(403);
    expect((await team.get('/corporate/fees')).status).toBe(403);
    expect((await team.get('/corporate/fees?format=csv')).status).toBe(403);
    const meta = await team.get('/corporate/meta'); expect(meta.body.feeBasis).toBeUndefined(); expect(meta.body.placementStages).toContain('Joined');
  });
  it('fee basis half / one / custom; custom needs an amount; credit note ≤ fee', async () => {
    const one = await admin.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'one', dueMonths: 1 });
    expect(one.status).toBe(200); expect(Number(one.body.feeAmount)).toBe(6000); feeId = one.body.id;
    const half = await admin.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'half', dueMonths: 3 });
    expect(Number(half.body.feeAmount)).toBe(3000); expect(half.body.dueMonths).toBe(3); expect(half.body.id).toBe(feeId);
    const noCustom = await admin.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'custom' });
    expect(noCustom.status).toBe(400); expect(noCustom.body.error.message).toBe('Enter the custom fee amount.');
    expect((await admin.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'one', dueMonths: 2 })).status).toBe(400);
    const credit = await admin.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'half', creditNote: 3500 });
    expect(credit.status).toBe(400); expect(credit.body.error.message).toBe('A credit note cannot exceed the fee (QAR 3000).');
    const custom = await md.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 6000, basis: 'custom', customFee: 5000, dueMonths: 1, invoiceNo: 'INV-1', invoiceDate: '2026-01-10', creditNote: 1000, creditReason: 'Discount' });
    expect(custom.status).toBe(200); expect(Number(custom.body.feeAmount)).toBe(5000);
    const audit = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'placements', entityId: String(p.id), action: 'PLACEMENT_FEE_SET' }, orderBy: { id: 'desc' } });
    expect(audit?.text).toMatch(/Placement fee for .*: QAR 5000 \(Custom fixed fee\), due 1 month\(s\) after confirmed joining/);
  });
  it('money is stripped for non-finance users (detail, list, history, summary)', async () => {
    const d = await team.get(`/corporate/placements/${p.id}`);
    expect(d.status).toBe(200); expect(d.body.fee).toBeUndefined(); expect(d.body.hasFee).toBe(true);
    expect((await team.get(`/corporate/placements?q=${p.code}`)).body.items[0].feeStatus).toBeUndefined();
    expect((await admin.get(`/corporate/placements?q=${p.code}`)).body.items[0].feeStatus).toBe('Awaiting joining');
    const th = (await team.get(`/corporate/placements/${p.id}/history`)).body;
    expect(th.some((h: any) => /QAR/.test(h.text))).toBe(false);
    expect((await admin.get(`/corporate/placements/${p.id}/history`)).body.some((h: any) => h.action === 'PLACEMENT_FEE_SET')).toBe(true);
    const ts = (await team.get('/corporate/summary')).body; expect(ts.fees).toBeUndefined(); expect(typeof ts.openVacancies).toBe('number');
  });
  it('no receipt before joining; amount ≤ outstanding; RC- receipt from the shared counter; status', async () => {
    const early = await admin.post(`/corporate/fees/${feeId}/receipts`, { date: localDate(), amount: 100, account: 'QIIB' });
    expect(early.status).toBe(409); expect(early.body.error.message).toBe('Joining is not confirmed yet — no fee can be received before the candidate joins.');
    expect((await team.put(`/corporate/placements/${p.id}/stage`, { stage: 'Joined', joiningDate: '2020-01-15' })).status).toBe(200);
    expect((await team.post(`/corporate/fees/${feeId}/receipts`, { date: localDate(), amount: 100 })).status).toBe(403);
    const over = await admin.post(`/corporate/fees/${feeId}/receipts`, { date: localDate(), amount: 4000.01 });
    expect(over.status).toBe(400); expect(over.body.error.message).toBe('Only QAR 4000 is outstanding on this fee.');
    expect((await admin.post(`/corporate/fees/${feeId}/receipts`, { date: 'bad', amount: 1 })).status).toBe(400);
    const before = await prisma.counter.findUnique({ where: { workspace_kind: { workspace: ws, kind: 'receipt' } } });
    const r1 = await admin.post(`/corporate/fees/${feeId}/receipts`, { date: localDate(), amount: 1500, account: 'QIIB', reference: 'TT-1' });
    expect(r1.status).toBe(201); expect(r1.body.receiptNo).toMatch(/^RC-\d{4,}$/); expect(r1.body.category).toBe('Placement fee');
    const after = await prisma.counter.findUnique({ where: { workspace_kind: { workspace: ws, kind: 'receipt' } } });
    expect(after!.next).toBeGreaterThan(before?.next ?? 0);
    let d = (await admin.get(`/corporate/placements/${p.id}`)).body;
    expect(d.fee.summary).toMatchObject({ net: 4000, accrued: 4000, invoiced: 4000, collected: 1500, outstanding: 2500, due: '2020-02-15', status: 'Partial — overdue' });
    expect(d.fee.payments).toHaveLength(1);
    const fees = await admin.get(`/corporate/fees?q=${p.code}`);
    expect(fees.body.items).toHaveLength(1); expect(fees.body.totals).toMatchObject({ accrued: 4000, collected: 1500, outstanding: 2500, overdue: 2500 });
    expect((await admin.get(`/corporate/fees?q=${p.code}&status=Paid`)).body.items).toHaveLength(0);
    const csv = await admin.get(`/corporate/fees?q=${p.code}&format=csv`); expect(csv.text).toContain('Partial — overdue'); expect(csv.text).toContain(p.code);
    expect((await admin.post(`/corporate/fees/${feeId}/receipts`, { date: localDate(), amount: 2500 })).status).toBe(201);
    d = (await admin.get(`/corporate/placements/${p.id}`)).body; expect(d.fee.summary.status).toBe('Paid');
    expect((await admin.post(`/corporate/fees/${feeId}/receipts`, { date: localDate(), amount: 1 })).body.error.message).toBe('Only QAR 0 is outstanding on this fee.');
    expect((await admin.get(`/corporate/placements/${p.id}/history`)).body.filter((h: any) => h.action === 'PLACEMENT_RECEIPT_ADDED')).toHaveLength(2);
  });
  it('receipts are never deleted; a fee with receipts cannot be removed; a placement with a fee cannot be deleted', async () => {
    const rc = await prisma.receivablePayment.findFirst({ where: { placementFeeId: feeId } });
    expect((await admin.del(`/corporate/fees/${feeId}/receipts/${rc!.id}`)).status).toBe(404);
    expect((await md.del(`/corporate/placements/${p.id}/fee`)).status).toBe(409);
    const del = await admin.del(`/corporate/placements/${p.id}`); expect(del.status).toBe(409); expect(del.body.error.message).toMatch(/fee with receipts/);
    expect(await prisma.receivablePayment.count({ where: { placementFeeId: feeId } })).toBe(2);
  });
  it('a fee without receipts can be removed (finance); then a clean placement can be deleted (admin)', async () => {
    const q = await newPlacement();
    expect((await admin.put(`/corporate/placements/${q.id}/fee`, { basicSalary: 1000, basis: 'one' })).status).toBe(200);
    expect((await team.del(`/corporate/placements/${q.id}/fee`)).status).toBe(403);
    expect((await admin.del(`/corporate/placements/${q.id}`)).status).toBe(409);
    expect((await admin.del(`/corporate/placements/${q.id}/fee`)).status).toBe(200);
    expect((await team.del(`/corporate/placements/${q.id}`)).status).toBe(403);
    expect((await admin.del(`/corporate/placements/${q.id}`)).status).toBe(200);
    expect((await logs('placements', q.id)).map((l) => l.action)).toEqual(expect.arrayContaining(['PLACEMENT_FEE_DELETED', 'PLACEMENT_DELETED']));
  });
});

describe('summary', () => {
  it('counts open vacancies and joinings this month; money only for finance', async () => {
    const before = (await admin.get('/corporate/summary')).body;
    const v = await newVacancy(team, { quantity: 4 });
    const p = await newPlacement(team, { vacancyId: v.id, stage: 'Joined', joiningDate: localDate() });
    await admin.put(`/corporate/placements/${p.id}/fee`, { basicSalary: 8000, basis: 'one', dueMonths: 1 });
    const s = (await admin.get('/corporate/summary')).body;
    expect(s.openVacancies).toBe(before.openVacancies + 1); expect(s.openPositions).toBe(before.openPositions + 4);
    expect(s.joinedThisMonth).toBe(before.joinedThisMonth + 1);
    expect(s.fees.outstanding).toBeCloseTo(before.fees.outstanding + 8000, 2);
    expect(s.fees.overdueCount).toBeGreaterThanOrEqual(before.fees.overdueCount);
  });
});
