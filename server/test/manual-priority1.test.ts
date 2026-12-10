import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { makeUser, login, uid } from './helpers';

/** Priority 1 manual functionality: receipts, expense edit/cancel, archive, ERP contacts, manual CV, admin attendance. */
let erpAdmin: any, erpTeam: any, crmAdmin: any, crmExec: any, execUser: any, finUser: any;
beforeAll(async () => {
  const [ra, rt, ma, me, nit] = await Promise.all([makeUser('rec_admin'), makeUser('rec_team'), makeUser('mkt_admin'), makeUser('mkt_exec'), makeUser('nitija')]);
  execUser = me;
  erpAdmin = await login('erp', ra.username!); erpTeam = await login('erp', rt.username!);
  crmAdmin = await login('crm', ma.username!); crmExec = await login('crm', me.username!);
  finUser = await login('erp', nit.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

const MONTH = '2031-03'; // an isolated month so other tests' ledger rows do not affect the totals
const monthly = async (s: any) => (await s.get('/finance/monthly?year=2031')).body.months[2];
async function newCompany(s: any, name = `P1 Co ${uid()}`) { const r = await s.post('/companies', { name, city: 'Doha' }); expect(r.status).toBe(201); return r.body; }

describe('1 · payments received from clients', () => {
  let company: any, order: any, receipt: any;
  beforeAll(async () => {
    company = await newCompany(erpAdmin);
    order = (await erpAdmin.post('/orders', { clientId: company.id, trade: 'Mason', qty: 2, country: 'Nepal' })).body;
  });
  it('exposes receipt categories and validates input', async () => {
    const meta = (await erpAdmin.get('/finance/meta')).body;
    expect(meta.receiptCategories).toEqual(['Client visa charge', 'Refund', 'Other']);
    expect((await erpAdmin.post('/finance/receipts', { date: `${MONTH}-05`, amount: 0, account: 'Cash', category: 'Other', party: 'X' })).status).toBe(400);
    expect((await erpAdmin.post('/finance/receipts', { date: `${MONTH}-05`, amount: 10, account: 'Cash', category: 'Agency payment', party: 'X' })).status).toBe(400);
    const noPayer = await erpAdmin.post('/finance/receipts', { date: `${MONTH}-05`, amount: 10, account: 'Cash', category: 'Other' });
    expect(noPayer.status).toBe(400); expect(noPayer.body.error.details.party).toBeTruthy();
  });
  it('records a receipt (persisted, in the month list and the monthly "received" total, audited)', async () => {
    const before = await monthly(erpAdmin);
    const r = await erpAdmin.post('/finance/receipts', { date: `${MONTH}-10`, amount: 1500.5, account: 'QIIB', category: 'Client visa charge', orderId: order.id, method: 'Bank transfer', ref: 'TRX-1' });
    expect(r.status).toBe(201); receipt = r.body;
    const row = await prisma.financeEntry.findUnique({ where: { id: receipt.id } });
    expect(row).toMatchObject({ direction: 'Incoming', division: 'labour', party: company.name, client: company.name, orderRef: order.code, status: 'COMPLETED', method: 'Bank transfer' });
    expect((await erpAdmin.get(`/finance/receipts?month=${MONTH}`)).body.map((e: any) => e.id)).toContain(receipt.id);
    expect((await monthly(erpAdmin)).received).toBeCloseTo(before.received + 1500.5, 2);
    const log = await prisma.activityLog.findFirst({ where: { action: 'RECEIPT_ADDED', entityId: String(receipt.id) } });
    expect(log?.text).toMatch(/1500\.50/);
  });
  it('edits a receipt with a before → after history', async () => {
    const before = await monthly(erpAdmin);
    const u = await erpAdmin.put(`/finance/receipts/${receipt.id}`, { amount: 1600, note: 'corrected' });
    expect(u.status).toBe(200); expect(Number(u.body.amount)).toBe(1600); expect(u.body.updatedById).toBeTruthy();
    expect((await monthly(erpAdmin)).received).toBeCloseTo(before.received + 99.5, 2);
    const h = (await erpAdmin.get(`/finance/entries/${receipt.id}/history`)).body;
    expect(h[0].action).toBe('RECEIPT_UPDATED'); expect(h[0].text).toMatch(/amount: 1500\.50 → 1600\.00/);
    expect(h.map((x: any) => x.action)).toContain('RECEIPT_ADDED');
  });
  it('a receipt for an order of another company is refused', async () => {
    const other = await newCompany(erpAdmin);
    expect((await erpAdmin.put(`/finance/receipts/${receipt.id}`, { clientId: other.id })).status).toBe(400);
  });
  it('only an administrator can cancel, a reason is required, and cancelled rows leave the totals but stay listed', async () => {
    expect((await erpTeam.get('/finance/receipts')).status).toBe(403); // no finance permission
    const fin = await finUser.post(`/finance/receipts/${receipt.id}/cancel`, { reason: 'x' }); // nitija is admin too
    expect([200]).toContain(fin.status);
    // restore scenario: create another and test the rules on it
    const r2 = (await erpAdmin.post('/finance/receipts', { date: `${MONTH}-11`, amount: 200, account: 'Cash', category: 'Other', party: 'Walk-in payer' })).body;
    expect((await erpAdmin.post(`/finance/receipts/${r2.id}/cancel`, {})).status).toBe(400);
    const before = await monthly(erpAdmin);
    const c = await erpAdmin.post(`/finance/receipts/${r2.id}/cancel`, { reason: 'Duplicate entry' });
    expect(c.status).toBe(200); expect(c.body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Duplicate entry' });
    expect((await monthly(erpAdmin)).received).toBeCloseTo(before.received - 200, 2);
    expect((await erpAdmin.get(`/finance/receipts?month=${MONTH}`)).body.find((e: any) => e.id === r2.id).status).toBe('CANCELLED');
    expect((await erpAdmin.put(`/finance/receipts/${r2.id}`, { amount: 5 })).status).toBe(409);
    expect((await erpAdmin.post(`/finance/receipts/${r2.id}/cancel`, { reason: 'again' })).status).toBe(409);
  });
});

describe('2 · expenses edit and cancel', () => {
  let exp: any;
  it('edits an expense (totals follow) and records the change', async () => {
    exp = (await erpAdmin.post('/finance/expenses', { date: `${MONTH}-03`, amount: 300, account: 'Cash', category: 'Office expense', party: 'Stationery shop' })).body;
    const before = await monthly(erpAdmin);
    const u = await erpAdmin.put(`/finance/expenses/${exp.id}`, { amount: 350, category: 'Other', date: `${MONTH}-04` });
    expect(u.status).toBe(200);
    expect((await monthly(erpAdmin)).otherExpenses).toBeCloseTo(before.otherExpenses + 50, 2);
    expect((await prisma.activityLog.findFirst({ where: { action: 'EXPENSE_UPDATED', entityId: String(exp.id) } }))?.text).toMatch(/category: Office expense → Other/);
    expect((await erpAdmin.put(`/finance/expenses/${exp.id}`, { amount: -1 })).status).toBe(400);
  });
  it('cannot edit or cancel an agency payment or an income row through the expense endpoints', async () => {
    const inc = (await erpAdmin.post('/finance/receipts', { date: `${MONTH}-06`, amount: 1, account: 'Cash', category: 'Other', party: 'x' })).body;
    expect((await erpAdmin.put(`/finance/expenses/${inc.id}`, { amount: 2 })).status).toBe(404);
    expect((await erpAdmin.post(`/finance/expenses/${inc.id}/cancel`, { reason: 'x' })).status).toBe(404);
  });
  it('cancels with a reason (admin only) and drops out of the totals', async () => {
    const team = await login('erp', (await makeUser('staff')).username!);
    expect((await team.post(`/finance/expenses/${exp.id}/cancel`, { reason: 'x' })).status).toBe(403);
    const before = await monthly(erpAdmin);
    expect((await erpAdmin.post(`/finance/expenses/${exp.id}/cancel`, { reason: 'Entered twice' })).status).toBe(200);
    expect((await monthly(erpAdmin)).otherExpenses).toBeCloseTo(before.otherExpenses - 350, 2);
    const row = await prisma.financeEntry.findUnique({ where: { id: exp.id } });
    expect(row).toMatchObject({ status: 'CANCELLED', cancelReason: 'Entered twice' }); // never deleted
    expect((await erpAdmin.get(`/finance/entries/${exp.id}/history`)).body[0].action).toBe('EXPENSE_CANCELLED');
  });
  it('the dashboard counts only non-cancelled rows of the current month', async () => {
    const d1 = (await erpAdmin.get('/dashboard')).body.finance;
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar' }).format(new Date());
    const e = (await erpAdmin.post('/finance/expenses', { date: today, amount: 77, account: 'Cash', category: 'Other', party: 'Dash test' })).body;
    expect((await erpAdmin.get('/dashboard')).body.finance.outgoing).toBeCloseTo(d1.outgoing + 77, 2);
    await erpAdmin.post(`/finance/expenses/${e.id}/cancel`, { reason: 'test' });
    expect((await erpAdmin.get('/dashboard')).body.finance.outgoing).toBeCloseTo(d1.outgoing, 2);
  });
});

describe('3 · company and agency archive', () => {
  it('admin-only archive with reason; blocked while open work is linked; hidden from lists and lookups; restore', async () => {
    const c = await newCompany(erpAdmin);
    expect((await erpTeam.post(`/companies/${c.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await erpAdmin.post(`/companies/${c.id}/archive`, {})).status).toBe(400);
    const o = (await erpAdmin.post('/orders', { clientId: c.id, trade: 'Driver', qty: 1, country: 'India' })).body;
    const blocked = await erpAdmin.post(`/companies/${c.id}/archive`, { reason: 'Closed business' });
    expect(blocked.status).toBe(409); expect(blocked.body.error.details.blockers[0]).toMatch(/open order/);
    await erpAdmin.put(`/orders/${o.id}`, { status: 'Closed' });
    const a = await erpAdmin.post(`/companies/${c.id}/archive`, { reason: 'Closed business' });
    expect(a.status).toBe(200); expect(a.body.archiveReason).toBe('Closed business');
    // linked data kept
    expect(await prisma.order.count({ where: { id: o.id } })).toBe(1);
    // hidden from lists / lookups in both websites, visible with ?archived=1
    expect((await erpAdmin.get(`/companies?q=${encodeURIComponent(c.name)}`)).body.items).toHaveLength(0);
    expect((await erpAdmin.get(`/companies?archived=1&q=${encodeURIComponent(c.name)}`)).body.items.map((x: any) => x.id)).toEqual([c.id]);
    expect((await erpAdmin.get(`/companies/lookup?q=${encodeURIComponent(c.name)}`)).body).toHaveLength(0);
    expect((await crmAdmin.get(`/companies?scope=all&q=${encodeURIComponent(c.name)}`)).body.items).toHaveLength(0);
    expect((await crmAdmin.get(`/companies/lookup?q=${encodeURIComponent(c.name)}`)).body).toHaveLength(0);
    const detail = (await erpAdmin.get(`/companies/${c.id}`)).body;
    expect(detail.archivedAt).toBeTruthy(); expect(detail.archivedBy).toBeTruthy();
    // no new work
    expect((await erpAdmin.post('/orders', { clientId: c.id, trade: 'Driver', qty: 1, country: 'India' })).status).toBe(409);
    expect((await crmExec.post('/visits/check-in', { clientId: c.id })).status).toBe(409);
    expect((await crmExec.post('/visits/check-in', { company: { name: c.name } })).status).toBe(409);
    expect((await crmAdmin.post('/follow-ups', { clientId: c.id, type: 'WEEK_1' })).status).toBe(409);
    expect((await erpAdmin.post('/companies', { name: c.name })).body.error.message).toMatch(/archived/);
    expect(await prisma.activityLog.count({ where: { action: 'COMPANY_ARCHIVED', entityId: String(c.id) } })).toBe(1);
    // restore (CRM admin may also restore)
    expect((await crmExec.post(`/companies/${c.id}/restore`)).status).toBe(403);
    expect((await crmAdmin.post(`/companies/${c.id}/restore`)).status).toBe(200);
    expect((await erpAdmin.get(`/companies/lookup?q=${encodeURIComponent(c.name)}`)).body).toHaveLength(1);
    expect((await erpAdmin.post('/orders', { clientId: c.id, trade: 'Driver', qty: 1, country: 'India' })).status).toBe(201);
  });
  it('CRM: open follow-ups block archiving', async () => {
    const c = (await crmAdmin.post('/companies', { name: `P1 CRM ${uid()}` })).body;
    const f = await crmAdmin.post('/follow-ups', { clientId: c.id, type: 'WEEK_1' });
    expect(f.status).toBe(201);
    const r = await crmAdmin.post(`/companies/${c.id}/archive`, { reason: 'Not interested' });
    expect(r.status).toBe(409); expect(r.body.error.details.blockers.join()).toMatch(/follow-up/);
  });
  it('agencies: admin-only archive with reason, blocked by unpaid agency orders, cannot be used while archived, restore', async () => {
    const ag = (await erpAdmin.post('/agencies', { name: `P1 Agency ${uid()}`, country: 'Nepal' })).body;
    const ao = (await erpAdmin.post('/finance/agency-orders', { agencyId: ag.id, quantity: 1, feePerHead: 100 })).body;
    expect((await erpTeam.post(`/agencies/${ag.id}/archive`, { reason: 'x' })).status).toBe(403);
    const b = await erpAdmin.post(`/agencies/${ag.id}/archive`, { reason: 'Licence expired' });
    expect(b.status).toBe(409); expect(b.body.error.details.blockers.join()).toMatch(/unpaid agency order/);
    await erpAdmin.post(`/finance/agency-orders/${ao.id}/payments`, { date: '2031-03-01', amount: 100, account: 'Cash' });
    expect((await erpAdmin.post(`/agencies/${ag.id}/archive`, { reason: 'Licence expired' })).status).toBe(200);
    expect((await erpAdmin.get('/agencies')).body.map((a: any) => a.id)).not.toContain(ag.id);
    expect((await erpAdmin.get('/agencies?archived=1')).body.map((a: any) => a.id)).toContain(ag.id);
    expect((await erpAdmin.post('/finance/agency-orders', { agencyId: ag.id, quantity: 1, feePerHead: 100 })).status).toBe(409);
    const c = await newCompany(erpAdmin);
    expect((await erpAdmin.post('/orders', { clientId: c.id, trade: 'Cook', qty: 1, country: 'Nepal', agencyId: ag.id })).status).toBe(409);
    expect(await prisma.agencyOrder.count({ where: { id: ao.id } })).toBe(1);
    expect((await erpAdmin.post(`/agencies/${ag.id}/restore`)).status).toBe(200);
    expect((await erpAdmin.get('/agencies')).body.map((a: any) => a.id)).toContain(ag.id);
  });
});

describe('4 · ERP company contacts', () => {
  it('adds, edits (one primary), removes (admin only) with audit; shared with the CRM', async () => {
    const c = await newCompany(erpTeam);
    expect((await erpTeam.post(`/companies/${c.id}/contacts`, { name: '' })).status).toBe(400);
    expect((await erpTeam.post(`/companies/${c.id}/contacts`, { name: 'A', email: 'not-an-email' })).status).toBe(400);
    const a = (await erpTeam.post(`/companies/${c.id}/contacts`, { name: 'Ahmed Ali', designation: 'HR Manager', phone: '+974 5555 0001' })).body;
    expect(a.isPrimary).toBe(true); // first contact becomes primary
    const b = (await erpTeam.post(`/companies/${c.id}/contacts`, { name: 'Sara Khan', email: 'sara@example.com' })).body;
    expect(b.isPrimary).toBe(false);
    const u = await erpTeam.put(`/companies/${c.id}/contacts/${b.id}`, { isPrimary: true, designation: 'PRO' });
    expect(u.status).toBe(200);
    const detail = (await erpTeam.get(`/companies/${c.id}`)).body;
    expect(detail.contacts.map((k: any) => [k.name, k.isPrimary])).toEqual([['Sara Khan', true], ['Ahmed Ali', false]]);
    expect((await crmAdmin.get(`/companies/${c.id}`)).body.contacts).toHaveLength(2); // same data in the CRM
    expect((await erpTeam.del(`/companies/${c.id}/contacts/${a.id}`)).status).toBe(403);
    expect((await erpAdmin.del(`/companies/${c.id}/contacts/${a.id}`)).status).toBe(200);
    expect(await prisma.clientContact.count({ where: { clientId: c.id } })).toBe(1);
    const acts = (await prisma.activityLog.findMany({ where: { entity: 'clients', entityId: String(c.id), action: { startsWith: 'CONTACT_' } } })).map((x) => x.action).sort();
    expect(acts).toEqual(['CONTACT_ADDED', 'CONTACT_ADDED', 'CONTACT_DELETED', 'CONTACT_UPDATED']);
    expect((await erpTeam.put(`/companies/${c.id}/contacts/999999999`, { name: 'x' })).status).toBe(404);
  });
});

describe('5 · manual CV entry', () => {
  it('creates a reviewed intake item without a file, refuses duplicate passports, then becomes a candidate', async () => {
    expect((await erpTeam.post('/cv/intake/manual', { passportNo: 'X1' })).status).toBe(400);
    const pp = `P${uid().toUpperCase()}`;
    const r = await erpTeam.post('/cv/intake/manual', { fullName: 'Ram Bahadur', passportNo: pp.toLowerCase(), nationality: 'Nepali', position: 'Mason', experience: '5 years', extractedPhone: '+977 98', country: 'Nepal', source: 'Walk-in' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'Reviewed', passportNo: pp, filename: 'Manual entry (no file)', source: 'Manual – Walk-in' });
    expect(r.body.documents).toEqual([]);
    expect((await erpTeam.post('/cv/intake/manual', { fullName: 'Copy', passportNo: pp })).status).toBe(409);
    expect((await erpTeam.get(`/cv/intake?status=Reviewed&q=${pp}`)).body.items.map((i: any) => i.id)).toContain(r.body.id);
    const c = await newCompany(erpAdmin);
    const o = (await erpAdmin.post('/orders', { clientId: c.id, trade: 'Mason', qty: 1, country: 'Nepal' })).body;
    const cand = await erpTeam.post(`/cv/intake/${r.body.id}/candidate`, { orderId: o.id, name: 'Ram Bahadur', passport: pp, country: 'Nepal' });
    expect(cand.status).toBe(201);
    expect((await erpTeam.post('/cv/intake/manual', { fullName: 'Again', passportNo: pp })).body.error.message).toMatch(/candidate/);
    expect(await prisma.activityLog.count({ where: { action: 'CV_MANUAL_ENTRY', entityId: String(r.body.id) } })).toBe(1);
  });
});

describe('6 · admin attendance add / correct / delete', () => {
  let rowId: number;
  it('only admins add; validates user, date, times and duplicates', async () => {
    expect((await crmExec.post('/attendance', { userId: execUser.id, workDate: '2026-12-01', status: 'PRESENT' })).status).toBe(403);
    expect((await crmAdmin.post('/attendance', { userId: execUser.id, workDate: '2099-01-01', status: 'PRESENT' })).status).toBe(400);
    expect((await crmAdmin.post('/attendance', { userId: execUser.id, workDate: '2026-12-01', status: 'PRESENT', checkOutTime: '17:00' })).status).toBe(400);
    expect((await crmAdmin.post('/attendance', { userId: execUser.id, workDate: '2026-12-01', status: 'PRESENT', checkInTime: '17:00', checkOutTime: '08:00' })).status).toBe(400);
    const recUser = await makeUser('rec_team');
    expect((await crmAdmin.post('/attendance', { userId: recUser.id, workDate: '2026-12-01', status: 'PRESENT' })).status).toBe(400);
    const r = await crmAdmin.post('/attendance', { userId: execUser.id, workDate: '2026-12-01', status: 'PRESENT', checkInTime: '08:05', checkOutTime: '17:10', reason: 'Phone battery dead' });
    expect(r.status).toBe(201); rowId = r.body.id;
    const dup = await crmAdmin.post('/attendance', { userId: execUser.id, workDate: '2026-12-01', status: 'LEAVE' });
    expect(dup.status).toBe(409); expect(dup.body.error.details.id).toBe(rowId);
    // the executive sees it in their own list
    expect((await crmExec.get('/attendance?from=2026-12-01&to=2026-12-01')).body.map((a: any) => a.id)).toContain(rowId);
  });
  it('corrects with before → after history', async () => {
    expect((await crmExec.put(`/attendance/${rowId}`, { status: 'LEAVE' })).status).toBe(403);
    expect((await crmAdmin.put(`/attendance/${rowId}`, { checkOutTime: '07:00' })).status).toBe(400);
    const u = await crmAdmin.put(`/attendance/${rowId}`, { checkOutTime: '18:00', reason: 'Stayed late for client call' });
    expect(u.status).toBe(200);
    const h = (await crmAdmin.get(`/attendance/history?id=${rowId}`)).body;
    expect(h.map((x: any) => x.action)).toEqual(['ATTENDANCE_CORRECTED', 'ATTENDANCE_ADDED']);
    expect(h[0].text).toMatch(/out 17:10 → PRESENT, in 08:05, out 18:00.*Stayed late/);
    expect((await crmExec.get('/attendance/history')).status).toBe(403);
  });
  it('deletes with a reason (admin only); the row is gone but kept in the history', async () => {
    expect((await crmExec.del(`/attendance/${rowId}`, { reason: 'x' })).status).toBe(403);
    expect((await crmAdmin.del(`/attendance/${rowId}`, {})).status).toBe(400);
    expect((await crmAdmin.del(`/attendance/${rowId}`, { reason: 'Entered for the wrong person' })).status).toBe(200);
    expect(await prisma.attendance.count({ where: { id: rowId } })).toBe(0);
    const h = (await crmAdmin.get(`/attendance/history?id=${rowId}`)).body;
    expect(h[0].action).toBe('ATTENDANCE_DELETED');
    expect(h[0].text).toMatch(/wrong person.*Deleted row: \{/);
    expect((await crmAdmin.del(`/attendance/${rowId}`, { reason: 'again' })).status).toBe(404);
    // the day can be added again after deletion
    expect((await crmAdmin.post('/attendance', { userId: execUser.id, workDate: '2026-12-01', status: 'LEAVE' })).status).toBe(201);
  });
});

describe('receipt edit keeps the payer company', () => {
  it('editing other fields (with the same payer) does not clear the company', async () => {
    const c = await newCompany(erpAdmin);
    const r = (await erpAdmin.post('/finance/receipts', { date: `${MONTH}-12`, amount: 10, account: 'Cash', category: 'Other', clientId: c.id })).body;
    const u = (await erpAdmin.put(`/finance/receipts/${r.id}`, { party: c.name, amount: 12 })).body;
    expect(u).toMatchObject({ client: c.name, party: c.name });
    const v = (await erpAdmin.put(`/finance/receipts/${r.id}`, { orderId: '' })).body;
    expect(v.client).toBe(c.name);
  });
});
