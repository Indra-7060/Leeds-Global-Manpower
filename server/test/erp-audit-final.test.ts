import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { z } from 'zod';
import { parse } from '../src/lib/validate';
import { makeUser, login, uid } from './helpers';

/** Regressions found in the final functional audit (2026-12-15) of the Recruitment ERP. */
let md: any, admin: any, team: any;
const T = `T-audit-${uid()}`;

beforeAll(async () => {
  const [a, b, c] = await Promise.all([makeUser('md'), makeUser('rec_admin'), makeUser('rec_team')]);
  md = await login('erp', a.username!); admin = await login('erp', b.username!); team = await login('erp', c.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

describe('corporate placement fee receipts', () => {
  let feeId: number;
  beforeAll(async () => {
    const co = await team.post('/corporate/companies', { name: `${T} Corp ${uid()}`, sector: 'Banking' });
    const v = await team.post('/corporate/vacancies', { clientId: co.body.id, title: `${T} Accountant`, category: 'Accountant', quantity: 1 });
    const p = await team.post('/corporate/placements', { vacancyId: v.body.id, candidateName: `${T} Cand`, source: 'Local Qatar' });
    expect((await team.put(`/corporate/placements/${p.body.id}/stage`, { stage: 'Joined', joiningDate: '2026-11-01' })).status).toBe(200);
    const f = await admin.put(`/corporate/placements/${p.body.id}/fee`, { basicSalary: 6000, basis: 'one', dueMonths: 1 });
    expect(f.status).toBe(200); feeId = f.body.id;
  });
  it('simultaneous receipts never exceed the fee', async () => {
    const rs = await Promise.all([1, 2, 3].map(() => admin.post(`/corporate/fees/${feeId}/receipts`, { date: '2026-12-01', amount: 5000 })));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    const paid = await prisma.receivablePayment.aggregate({ where: { placementFeeId: feeId }, _sum: { amount: true } });
    expect(Number(paid._sum.amount)).toBe(5000);
  });
  it('a receipt cannot be dated before the confirmed joining date', async () => {
    const r = await admin.post(`/corporate/fees/${feeId}/receipts`, { date: '2026-10-15', amount: 100 });
    expect(r.status).toBe(400);
    expect(r.body.error.details.date).toMatch(/joining date/);
  });
});

describe('domestic refunds paid', () => {
  it('simultaneous "Refund paid" payments never exceed the approved amount; the Workers shared tile has a number', async () => {
    const c = (await team.post('/domestic', { customer: `${T} Sponsor`, category: 'Housemaid', origin: 'Philippines' })).body;
    await admin.put(`/domestic/${c.id}/account`, { agreedFee: 12000, govFees: 500 });
    await admin.post(`/domestic/${c.id}/payments`, { date: '2026-06-01', amount: 12000, category: 'Advance' });
    const claim = (await admin.post('/domestic/refunds', { caseId: c.id, monthsServed: 2, reason: 'Worker absconds', evidence: 'Police report' })).body;
    expect((await md.post(`/domestic/refunds/${claim.id}/decision`, { decision: 'Approved', note: 'ok' })).status).toBe(200);
    const pay = () => admin.post(`/domestic/${c.id}/payments`, { date: '2026-07-01', amount: 6000, direction: 'Outgoing', category: 'Refund paid' });
    const rs = await Promise.all([pay(), pay()]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 400]);
    expect(typeof (await admin.get('/domestic/summary')).body.profilesShared).toBe('number');
  });
});

describe('candidate tracker, CV submissions, quotas, contracts', () => {
  let orderId: number, clientId: number;
  beforeAll(async () => {
    const co = await admin.post('/companies', { name: `${T} Labour ${uid()}` }); clientId = co.body.id;
    const o = await admin.post('/orders', { clientId, country: 'Nepal', trade: 'Mason', qty: 5 });
    expect(o.status).toBe(201); orderId = o.body.id ?? o.body.orders?.[0]?.id;
  });
  const cand = async () => { const c = await admin.post('/candidates', { orderId, name: `${T} Worker ${uid()}`, passport: `P${uid()}`, country: 'Nepal' }); expect(c.status).toBe(201); return c.body.id; };

  it('visa cannot be done before interview and offer; a completed step is reopened only by the Managing Director', async () => {
    const id = await cand();
    const jump = await admin.put(`/candidates/${id}/process`, { visaStatus: 'DONE' });
    expect(jump.status).toBe(400);
    expect(jump.body.error.details.visaStatus).toMatch(/Complete Interview/);
    expect((await admin.put(`/candidates/${id}/process`, { interviewStatus: 'DONE', offerStatus: 'DONE' })).status).toBe(200);
    const reopen = await admin.put(`/candidates/${id}/process`, { interviewStatus: 'FAILED' });
    expect(reopen.status).toBe(400);
    expect(reopen.body.error.details.interviewStatus).toMatch(/Managing Director/);
    expect((await admin.put(`/candidates/${id}/process`, { visaStatus: 'DONE' })).status).toBe(200);
  });

  it('a CV already with the client is not submitted again; a client rejection is final', async () => {
    const id = await cand();
    const s1 = await admin.post('/cv/submissions', { orderId, candidateIds: [id] });
    expect(s1.status).toBe(201);
    expect((await admin.post('/cv/submissions', { orderId, candidateIds: [id] })).status).toBe(409);
    const item = await prisma.cvSubmissionItem.findFirstOrThrow({ where: { submissionId: s1.body.id, candidateId: id } });
    expect((await admin.put(`/cv/submissions/${s1.body.id}/items/${item.id}`, { decision: 'REJECTED' })).status).toBe(200);
    expect((await admin.put(`/cv/submissions/${s1.body.id}/items/${item.id}`, { decision: 'SHORTLISTED' })).status).toBe(409);
  });

  it('visa quota and contract dates must be in order; an archived company takes no new quota', async () => {
    const q = await admin.post(`/companies/${clientId}/visa-quotas`, { visaNo: `VQ${uid()}`, quantity: 3, issueDate: '2026-12-10', expiryDate: '2026-01-01' });
    expect(q.status).toBe(400);
    expect(q.body.error.details.expiryDate).toBeTruthy();
    const ct = await md.post('/contracts', { division: 'labour', clientId, title: `${T} contract`, effectiveDate: '2026-12-10', expiryDate: '2026-01-01' });
    expect(ct.status).toBe(400);
    expect(ct.body.error.details.expiryDate).toMatch(/effective date/);
    const co2 = await admin.post('/companies', { name: `${T} Archive ${uid()}` });
    expect((await md.post(`/companies/${co2.body.id}/archive`, { reason: 'audit' })).status).toBe(200);
    expect((await admin.post(`/companies/${co2.body.id}/visa-quotas`, { visaNo: 'X', quantity: 1 })).status).toBe(409);
  });

  it('a negative amount is explained in plain words', () => {
    let msg = '';
    try { parse(z.object({ fee: z.coerce.number().min(0) }), { fee: -5 }); } catch (e: any) { msg = e.details.fee; }
    expect(msg).toBe('Cannot be negative.');
  });
});
