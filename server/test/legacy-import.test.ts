import { describe, it, expect, beforeAll } from 'vitest';
import { prisma } from '../src/db';
import { importLegacy, checkShape, processFromV4 } from '../src/services/legacyImport';
import { makeUser, uid, login } from './helpers';

// Synthetic backups in the exact shapes written by Marketing CRM V2 and Recruitment ERP V4 (test data only).
const k = uid();
const ws = 'demo' as const;
let adminId: number; let adminLogin: string; let execId: number; let execNo: number;
const co = `Legacy Test Co ${k}`; const co2 = `Legacy ERP Client ${k}`; const existing = `Legacy Existing ${k}`;

function crmBackup() {
  return {
    version: 2,
    users: [
      { id: 'md', username: 'md', name: 'Managing Director', role: 'admin', status: 'Active', pass: 'sha256-not-imported' },
      { id: `me${execNo}`, username: 'exec', name: 'Exec One', role: 'exec', status: 'Active', pass: 'sha256-not-imported' },
      { id: 'me99999', username: 'ghost', name: 'Unmatched Exec', role: 'exec', status: 'Placeholder', pass: '' },
    ],
    companies: [
      { id: `c1${k}`, name: co, category: 'Construction', city: 'Doha', address: 'Street 1', phone: '+974 1111', email: 'a@x.test', website: '', size: '', status: 'Order Confirmed', createdBy: `me${execNo}`, assignedTo: `me${execNo}`, created: '2026-10-01T08:00:00Z', updated: '' },
      { id: `c2${k}`, name: existing.toUpperCase(), category: 'Retail', city: 'Doha', status: 'Interested', createdBy: 'md', assignedTo: 'md' },
      { id: `cs${k}`, name: `Sample Co ${k}`, category: 'Retail', sample: true },
    ],
    visits: [
      { id: `v1${k}`, companyId: `c1${k}`, staff: `me${execNo}`, date: '2026-10-05', checkIn: '09:15', checkOut: '10:05', state: 'done', location: 'Site', lat: 25.28, lng: 51.52, purpose: 'Requirement discussion',
        contactName: 'Mr Contact', designation: 'HR Manager', mobile: '+974 2222', contactEmail: 'hr@x.test', contact2: '', result: 'Order Confirmed', qty: '12', trades: 'Mason', nationality: 'Nepal', remarks: 'Needs 12 masons',
        followType: 'call2d', followDate: '2026-10-07', followNote: 'Call HR', cards: [{ id: `card${k}`, name: 'card.png', type: 'image/png', size: 70 }], handover: { status: 'Sent', at: '2026-10-05T11:00:00Z', by: `me${execNo}` } },
      { id: `v2${k}`, companyId: `c2${k}`, staff: 'me99999', date: '2026-10-06', checkIn: '11:00', checkOut: '11:30', state: 'done', result: 'Interested', contactName: '', remarks: 'Intro' },
      { id: `v3${k}`, companyId: `c1${k}`, staff: `me${execNo}`, date: '2026-10-08', checkIn: '09:00', checkOut: '', state: 'open' },
      { id: `vs${k}`, companyId: `cs${k}`, staff: `me${execNo}`, date: '2026-10-01', state: 'done', sample: true },
    ],
    followups: [
      { id: `f1${k}`, visitId: `v1${k}`, companyId: `c1${k}`, staff: `me${execNo}`, due: '2099-01-07', type: 'call2d', note: 'Call HR', status: 'Pending', created: '2026-10-05' },
      { id: `f2${k}`, visitId: `v2${k}`, companyId: `c2${k}`, staff: 'me99999', due: '2026-10-09', type: 'month1', note: 'Old', status: 'Done', doneAt: '2026-10-09T09:00:00Z' },
    ],
    sessions: [{ user: 'md', at: '2026-10-01' }],
    activity: [],
    settings: {},
  };
}
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const cards = () => ({ type: 'lgm-crm-cards', files: [{ id: `card${k}`, name: 'card.png', type: 'image/png', company: co, date: '2026-10-05', data: PNG }] });

function erpBackup() {
  return {
    companies: [
      { id: `e1${k}`, name: co, category: 'Construction', crNo: '', country: 'Qatar', city: 'Doha', contactPerson: '', source: 'Marketing' },
      { id: `e2${k}`, name: co2, category: 'Hospitality', crNo: 'CR-1', country: 'Qatar', city: 'Lusail', contactPerson: 'Ms Owner', designation: 'GM', phone: '+974 3333', email: 'gm@y.test', source: 'Direct' },
    ],
    leads: [{ id: `l1${k}`, leadId: `v1${k}`, date: '2026-10-05', executive: 'Exec One', companyName: co, qty: '12', trades: 'Mason', status: 'Converted', source: 'Marketing CRM' }],
    orders: [
      { id: `o1${k}`, company: `e1${k}`, project: 'Tower', nationality: 'Nepal', trade: 'Mason', qty: '12', rate: 1500, agency: `Agency ${k}`, payer: 'Agent', trigger: 'Deployed', qvcFee: 500, visaFee: 360, qvcPayer: 'Leads Global', visaPayer: 'Client',
        date: '2026-10-06', status: 'Open', salary: '1400', food: '300', contractYears: 2, hours: '8', interviewMode: 'Online interview', leadId: `v1${k}`, notes: 'From marketing' },
      { id: `o2${k}`, company: `e2${k}`, project: 'Hotel', nationality: 'India', trade: 'Waiter', qty: 5, rate: 1000, agency: '', trigger: 'Arrived', date: '2026-10-07', status: 'In Progress', interviewMode: 'Direct interview (on location)', food: 'Provided' },
      { id: `o3${k}`, company: `e2${k}`, project: 'Bad', trade: '', qty: 0 },
    ],
    visas: [{ id: `vq${k}`, company: `e1${k}`, order: `o1${k}`, nationality: 'Nepal', profession: 'Mason', gender: 'Male', qty: 12, approvalDate: '2026-10-10', visaRef: `BV-${k}`, expiry: '2027-10-10' }],
    cvs: [
      { id: `cv1${k}`, name: 'Ram Bahadur', email: 'ram@z.test', phone: '+977 1', nationality: 'Nepal', position: 'Mason', experience: '5 years', passport: `PA${k}`, source: 'Email', receivedDate: '2026-10-08', files: [{ id: 'f', name: 'ram.pdf', size: 1000 }], status: 'Submitted', order: `o1${k}`, candidateId: `ca1${k}` },
      { id: `cv2${k}`, name: 'Unused CV', status: 'New', receivedDate: '2026-10-08', files: [] },
    ],
    candidates: [
      { id: `ca1${k}`, order: `o1${k}`, name: 'Ram Bahadur', passport: `PA${k}`, nationality: 'Nepal', trade: 'Mason', cvId: `cv1${k}`, stage: 'QVC', interviewId: `iv1${k}`, interviewResult: 'Selected',
        offerStatus: 'Signed', offerSignedDate: '2026-10-20', medicalStatus: 'Fit', medicalDate: '2026-10-25', qvc: 'Scheduled', qvcAppointment: '2026-11-02', visa: 'Pending', rtp: 'Pending', ticket: 'Pending', documents: { passport: 'x' } },
      { id: `ca2${k}`, order: `o2${k}`, name: 'Withdrawn Person', passport: '', nationality: 'India', trade: 'Waiter', stage: 'Withdrawn' },
      { id: `ca3${k}`, order: `missing${k}`, name: 'Orphan', stage: 'CV Submitted' },
    ],
    submissions: [{ id: `s1${k}`, date: '2026-10-09', company: `e1${k}`, order: `o1${k}`, cvIds: [`cv1${k}`], method: 'Email', sentTo: 'hr@x.test', feedback: { [`cv1${k}`]: 'Shortlisted' } }],
    interviews: [
      { id: `iv1${k}`, company: `e1${k}`, order: `o1${k}`, mode: 'Online interview', date: '2026-10-12', time: '10:00', platform: 'Zoom', status: 'Completed', candidates: [`cv1${k}`], results: { [`cv1${k}`]: { result: 'Selected', salary: '1400', remarks: 'Good' } } },
      { id: `iv2${k}`, company: `e1${k}`, mode: 'CV selection only', date: '2026-10-12', candidates: [] },
    ],
    agencyOrders: [{ id: `ao1${k}`, agency: `Agency ${k}`, country: 'Nepal', company: `e1${k}`, order: `o1${k}`, qty: 12, feePerHead: 250, otherCharges: 200, date: '2026-10-06', dueDate: '2026-11-06', terms: '50% advance', status: 'Open' }],
    agencyPayments: [{ id: `ap1${k}`, agencyOrder: `ao1${k}`, date: '2026-10-07', amount: 1000, method: 'Bank transfer', reference: 'TT-1' }],
    // V4 "payments" = money RECEIVED (Record agent / client payment); p2 is an unallocated company advance, p3 has no amount
    payments: [
      { id: `p1${k}`, company: `e1${k}`, order: `o1${k}`, agent: 'Old Agent', amount: 500, date: '2026-09-30', method: 'Cash' },
      { id: `p2${k}`, company: `e2${k}`, order: '', agent: '', amount: 250, date: '2026-09-15', method: 'Bank Transfer', reference: 'TT-9', notes: 'advance' },
      { id: `p3${k}`, company: `e2${k}`, order: '', agent: 'Nobody', amount: 0, date: '2026-09-16', method: 'Cash' },
    ],
    expenses: [
      { id: `x1${k}`, company: `e1${k}`, order: `o1${k}`, category: 'QVC fee', amount: 500, payer: 'Leads Global', date: '2026-11-02' },
      { id: `x2${k}`, company: `e1${k}`, order: `o1${k}`, category: 'Visa', amount: 360, payer: 'Client', date: '2026-11-02' },
    ],
    domestic: [], corporate: [], history: [{ id: 'h' }], attachments: [],
  };
}

const traceCount = () => prisma.legacyImport.count({ where: { workspace: ws, legacyId: { contains: k } } });
const opts = () => ({ workspace: ws, userId: adminId, apply: true });

beforeAll(async () => {
  const admin = await makeUser('md'); adminId = admin.id; adminLogin = admin.username!;
  execNo = 5000 + Math.floor(Math.random() * 90000);
  execId = (await makeUser('mkt_exec', { executiveNo: execNo })).id;
  // a company that already exists in the new system must be linked, not changed
  await prisma.client.create({ data: { workspace: ws, name: existing, nameKey: existing.toLowerCase(), sector: 'Keep me', stage: 'Prospect', segment: 'Blue-Collar', source: 'Marketing', notes: 'Original notes' } });
});

describe('legacy import (Marketing CRM V2 + Recruitment ERP V4 backups)', () => {
  it('rejects files that are not the expected backups', () => {
    expect(() => checkShape('crm', { orders: [] })).toThrow(/Marketing CRM V2/);
    expect(() => checkShape('erp', { visits: [] })).toThrow(/Recruitment ERP V4/);
    expect(() => checkShape('cards', { files: [] })).toThrow(/lgm-crm-cards/);
  });

  it('dry run reports but writes nothing', async () => {
    const before = await prisma.client.count({ where: { workspace: ws } });
    const r = await importLegacy({ crm: crmBackup(), erp: erpBackup(), cards: cards() }, { ...opts(), apply: false });
    expect(r.counts.company.created).toBeGreaterThan(0);
    expect(r.counts.order.created).toBe(2);
    expect(await traceCount()).toBe(0);
    expect(await prisma.client.count({ where: { workspace: ws } })).toBe(before);
  });

  it('imports CRM visits, follow-ups, cards and handover leads', async () => {
    const r = await importLegacy({ crm: crmBackup(), cards: cards() }, opts());
    expect(r.counts.company).toMatchObject({ created: 1, linked: 1, skipped: 1 }); // new, existing, sample
    expect(r.counts.visit).toMatchObject({ created: 2, skipped: 2 }); // open visit + sample skipped
    expect(r.warnings.some((w) => w.includes('ghost'))).toBe(true);
    expect(r.notImported['CRM user accounts (passwords are never copied; create users in the Team page)']).toBe(3);

    const client = await prisma.client.findFirstOrThrow({ where: { workspace: ws, name: co } });
    expect(client).toMatchObject({ crmStatus: 'Order Confirmed', assignedToId: execId, isRecruitmentClient: false });
    const kept = await prisma.client.findFirstOrThrow({ where: { workspace: ws, name: existing } });
    expect(kept).toMatchObject({ sector: 'Keep me', notes: 'Original notes' });

    const v = await prisma.visit.findFirstOrThrow({ where: { workspace: ws, clientId: client.id }, include: { requirements: true, documents: true, leads: true } });
    expect(v).toMatchObject({ userId: execId, outcome: 'Order Confirmed', status: 'COMPLETED', personMet: 'Mr Contact', purpose: 'Requirement discussion' });
    expect(v.checkInAt?.toISOString()).toBe('2026-10-05T06:15:00.000Z'); // 09:15 Qatar time
    expect(v.requirements[0]).toMatchObject({ trade: 'Mason', quantity: 12, nationality: 'Nepal' });
    expect(v.documents).toHaveLength(1);
    expect(v.documents[0].category).toBe('VISITING_CARD');
    expect(v.leads[0]).toMatchObject({ transferStatus: 'PENDING', executiveId: execId });

    const fu = await prisma.followUp.findMany({ where: { workspace: ws, clientId: { in: [client.id, kept.id] } }, orderBy: { id: 'asc' } });
    expect(fu.map((f) => [f.scheduleType, f.status])).toEqual([['DAYS_2', 'PENDING'], ['MONTH_1', 'COMPLETED']]);
    expect(fu[0].assignedToId).toBe(execId);
    expect(fu[1].assignedToId).toBe(adminId); // unmatched executive → importing admin
  });

  it('imports ERP orders, candidates with the nine-step tracker, finance and links the CRM lead', async () => {
    const r = await importLegacy({ erp: erpBackup() }, opts());
    expect(r.counts.order).toMatchObject({ created: 2, skipped: 1 });
    expect(r.counts.candidate).toMatchObject({ created: 2, skipped: 1 });
    expect(r.counts.expense).toMatchObject({ skipped: 1 });
    expect(r.counts.interview).toMatchObject({ created: 1, skipped: 1 });
    expect(r.notImported['CV / document files kept in the old browser (re-upload in the new ERP)']).toBe(2);

    const client = await prisma.client.findFirstOrThrow({ where: { workspace: ws, name: co } });
    expect(client.isRecruitmentClient).toBe(true); // same company as the CRM one, linked by name
    const o = await prisma.order.findFirstOrThrow({ where: { workspace: ws, importKey: `legacy-v4:o1${k}` }, include: { lead: { include: { conversion: true } }, agencyRef: true } });
    expect(o).toMatchObject({ clientId: client.id, country: 'Nepal', qty: 12, interviewMode: 'ONLINE', revenueTrigger: 'DEPLOYED', visaPayer: 'CLIENT', status: 'New Order' });
    expect(o.code).toMatch(/^ORD-\d+$/);
    expect(Number(o.foodAllowance)).toBe(300);
    expect(o.lead?.transferStatus).toBe('TRANSFERRED');
    expect(o.lead?.conversion?.status).toBe('SUCCESS');
    expect(o.agencyRef?.name).toBe(`Agency ${k}`);
    const o2 = await prisma.order.findFirstOrThrow({ where: { workspace: ws, importKey: `legacy-v4:o2${k}` } });
    expect(o2).toMatchObject({ interviewMode: 'DIRECT', revenueTrigger: 'ARRIVED', status: 'Agency Sourcing' });
    expect(o2.otherAllowances).toContain('Food: Provided');

    const c = await prisma.candidate.findFirstOrThrow({ where: { workspace: ws, passport: `PA${k}` }, include: { process: true, cvIntake: true, interviewEntries: true, submissionItems: true } });
    expect(c.status).toBe('QVC');
    expect(c.process).toMatchObject({ interviewStatus: 'DONE', offerStatus: 'DONE', medicalStatus: 'DONE', qvcStatus: 'IN_PROGRESS', currentStep: 'QVC' });
    expect(c.cvIntake?.status).toBe('Candidate created');
    expect(c.interviewEntries[0]).toMatchObject({ decision: 'Selected' });
    expect(c.submissionItems[0]).toMatchObject({ decision: 'SHORTLISTED' });
    const w = await prisma.candidate.findFirstOrThrow({ where: { workspace: ws, orderId: o2.id } });
    expect(w.status).toBe('Rejected');
    expect(r.warnings.some((x) => x.includes('Withdrawn'))).toBe(true);

    const ao = await prisma.agencyOrder.findFirstOrThrow({ where: { workspace: ws, orderId: o.id }, include: { payments: true } });
    expect(ao).toMatchObject({ quantity: 12, status: 'PARTLY_PAID' });
    expect(ao.payments.map((p) => [Number(p.amount), p.direction, p.category])).toEqual([[1000, 'Outgoing', 'Agency payment']]);
    const fin = await prisma.financeEntry.findMany({ where: { workspace: ws, importKey: { startsWith: 'legacy-v4:', contains: k } } });
    // agency payment (out), QVC expense (out) and two V4 receipts (in) – V4 receipts are never imported as agency payments
    expect(fin.map((f) => `${f.direction}:${f.category}`).sort()).toEqual(['Incoming:Other', 'Incoming:Other', 'Outgoing:Agency payment', 'Outgoing:QVC charge']);
    expect(r.counts.payment).toMatchObject({ created: 2, skipped: 1 });
    expect(r.warnings.some((w) => w.includes(`p3${k}`))).toBe(true);
    const p1 = fin.find((f) => f.importKey === `legacy-v4:p:p1${k}`)!;
    expect(p1).toMatchObject({ direction: 'Incoming', division: 'labour', category: 'Other', party: 'Old Agent', client: co, orderId: o.id, orderRef: o.code, account: 'Cash', method: 'Cash', status: 'COMPLETED', agencyOrderId: null });
    expect(Number(p1.amount)).toBe(500);
    expect(p1.note).toBe('V4 receipt · paid by Old Agent');
    const p2 = fin.find((f) => f.importKey === `legacy-v4:p:p2${k}`)!;
    expect(p2).toMatchObject({ direction: 'Incoming', category: 'Other', party: co2, client: co2, orderId: null, orderRef: '', account: 'Other bank', ref: 'TT-9', note: 'V4 receipt · advance' });
    const vq = await prisma.visaQuota.findFirstOrThrow({ where: { workspace: ws, visaNo: `BV-${k}` } });
    expect(vq).toMatchObject({ quantity: 12, orderId: o.id });
  });

  it('imported V4 receipts appear as payments received in the ERP – not as expenses or agency costs', async () => {
    const erp = await login('erp', adminLogin);
    const ids = (await prisma.financeEntry.findMany({ where: { workspace: ws, importKey: { in: [`legacy-v4:p:p1${k}`, `legacy-v4:p:p2${k}`] } } })).map((f) => f.id);
    expect(ids).toHaveLength(2);
    expect((await erp.get('/finance/receipts?month=2026-09')).body.map((e: any) => e.id)).toEqual(expect.arrayContaining(ids));
    expect((await erp.get('/finance/expenses?month=2026-09')).body.some((e: any) => ids.includes(e.id))).toBe(false);
    const sept = (await erp.get('/finance/monthly?year=2026')).body.months[8];
    const expected = await prisma.financeEntry.aggregate({ _sum: { amount: true }, where: { workspace: ws, division: 'labour', direction: 'Incoming', agencyOrderId: null, status: { not: 'CANCELLED' },
      category: { in: ['Client visa charge', 'Refund', 'Other'] }, date: { gte: new Date('2026-09-01'), lt: new Date('2026-10-01') } } });
    expect(sept.received).toBeCloseTo(Number(expected._sum.amount), 2);
    expect(sept.received).toBeGreaterThanOrEqual(750);
  });

  it('running again creates nothing new', async () => {
    const before = await traceCount();
    const orders = await prisma.order.count({ where: { workspace: ws } });
    const r = await importLegacy({ crm: crmBackup(), erp: erpBackup(), cards: cards() }, opts());
    expect(Object.values(r.counts).reduce((t, x) => t + x.created, 0)).toBe(0);
    expect(await traceCount()).toBe(before);
    expect(await prisma.order.count({ where: { workspace: ws } })).toBe(orders);
    expect(await prisma.financeEntry.count({ where: { workspace: ws, importKey: { startsWith: 'legacy-v4:p:', contains: k } } })).toBe(2); // receipts not duplicated
  });

  it('derives tracker steps from the V4 stage when status fields were left on Pending', () => {
    const p = processFromV4({ stage: 'Ticket', offerStatus: 'Pending', medicalStatus: 'Pending', qvc: 'Pending', visa: 'Printed', rtp: 'Pending', ticket: 'Booked' }, null);
    expect(p).toMatchObject({ interviewStatus: 'DONE', offerStatus: 'DONE', medicalStatus: 'DONE', qvcStatus: 'DONE', visaStatus: 'DONE', rpStatus: 'DONE', ticketStatus: 'IN_PROGRESS', currentStep: 'TICKET' });
    expect(processFromV4({ stage: 'CV Submitted' }, null).currentStep).toBe('INTERVIEW');
  });
});
