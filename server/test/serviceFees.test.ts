import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { makeUser, login, uid } from './helpers';

/** Service fees (Blue-Collar service charges): mirrors Next.js saveServiceTerm / saveServiceInvoice / saveServicePayment. */
const ws = 'demo';
let admin: any, md: any, team: any;
const tag = () => `T-servicefees-${uid()}`;

async function client(segment = 'Blue-Collar', extra: Record<string, unknown> = {}) {
  const name = `${tag()} Co`;
  return prisma.client.create({ data: { workspace: ws, name, nameKey: name.toLowerCase(), segment, stage: 'Active', ...extra } });
}
let seq = 0;
async function order(clientId: number, qty = 5) {
  return prisma.order.create({ data: { workspace: ws, code: `TSF-${uid()}`, clientId, country: 'Nepal', trade: 'Mason', qty } });
}
async function cand(clientId: number, orderId: number | null, status: string) {
  const code = `TSF${uid()}${++seq}`.slice(0, 20);
  return prisma.candidate.create({ data: { workspace: ws, code, name: `Worker ${code}`, dupKey: `tsf-${code}`, clientId, orderId, country: 'Nepal', trade: 'Mason', status } });
}
const term = (s: any, body: Record<string, unknown>) => s.post('/service-fees/terms', body);

beforeAll(async () => {
  const [a, m, t] = await Promise.all([makeUser('rec_admin'), makeUser('md'), makeUser('rec_team')]);
  admin = await login('erp', a.username!); md = await login('erp', m.username!); team = await login('erp', t.username!);
});
afterAll(async () => { await prisma.$disconnect(); });

describe('permissions', () => {
  it('everything requires erp.finance (rec_team gets 403)', async () => {
    for (const url of ['/service-fees/meta', '/service-fees/summary', '/service-fees/terms', '/service-fees/invoices', '/service-fees/receipts']) expect((await team.get(url)).status).toBe(403);
    expect((await team.post('/service-fees/terms', { clientId: 1, amount: 1 })).status).toBe(403);
    expect((await team.post('/service-fees/invoices/1/cancel', { reason: 'x' })).status).toBe(403);
    expect((await md.get('/service-fees/meta')).status).toBe(200);
    expect((await admin.get('/service-fees/summary')).status).toBe(200);
  });
  it('meta exposes the Next.js configuration (triggers, basis, currencies)', async () => {
    const m = (await admin.get('/service-fees/meta')).body;
    expect(m.triggers).toEqual(['Order confirmed', 'Visa printed', 'Verified arrival', 'Confirmed joining']);
    expect(m.currencies).toEqual(['USD', 'QAR']);
    expect(Object.keys(m.basis)).toEqual(['worker', 'order']);
    expect(m.triggerStages['Verified arrival']).toEqual(['Arrived', 'Joined', 'Warranty']);
  });
});

describe('agreements: create / validate / edit / list', () => {
  let c: any, o: any, other: any;
  beforeAll(async () => { c = await client(); o = await order(c.id); other = await order((await client()).id); });

  it('validates required fields and allowed values', async () => {
    const r = await term(admin, { currency: 'EUR', basis: 'x', trigger: 'Nope' });
    expect(r.status).toBe(400);
    expect(Object.keys(r.body.error.details)).toEqual(expect.arrayContaining(['clientId', 'amount', 'currency', 'basis', 'trigger']));
    expect((await term(admin, { clientId: c.id, amount: -1 })).status).toBe(400);
    expect((await term(admin, { clientId: 99999999, amount: 1 })).body.error.details.clientId).toBe('Client not found.');
  });
  it('refuses Corporate-only clients (Next.js rule); Both is allowed', async () => {
    const corp = await client('Corporate');
    const r = await term(admin, { clientId: corp.id, amount: 10 });
    expect(r.status).toBe(400); expect(r.body.error.message).toMatch(/Corporate-only/);
    const both = await client('Both');
    expect((await term(admin, { clientId: both.id, amount: 10 })).status).toBe(201);
  });
  it('the order must belong to the client', async () => {
    const r = await term(admin, { clientId: c.id, orderId: other.id, amount: 10 });
    expect(r.status).toBe(400); expect(r.body.error.details.orderId).toBe('That order does not belong to this client.');
  });
  it('archived companies cannot get a new agreement', async () => {
    const arch = await client('Blue-Collar', { archivedAt: new Date(), archiveReason: 'test' });
    expect((await term(admin, { clientId: arch.id, amount: 10 })).status).toBe(409);
  });
  it('creates with Next.js defaults and writes an audit row', async () => {
    const r = await term(admin, { clientId: c.id, amount: 150 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ enabled: false, currency: 'USD', basis: 'worker', trigger: 'Verified arrival', taxable: false, orderId: null });
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'servicefees', entityId: String(r.body.id), action: 'SERVICE_TERM_CREATED' } });
    expect(log?.text).toMatch(/Service-charge agreement added: USD 150 Per deployed worker, not enabled/);
  });
  it('edits (full replace) and logs the changes', async () => {
    const t = (await term(admin, { clientId: c.id, orderId: o.id, amount: 100, currency: 'QAR', basis: 'order', taxable: true, enabled: true, trigger: 'Visa printed', notes: 'Ref A' })).body;
    expect(t).toMatchObject({ orderId: o.id, currency: 'QAR', basis: 'order', taxable: true, enabled: true, trigger: 'Visa printed', notes: 'Ref A' });
    const u = await admin.put(`/service-fees/terms/${t.id}`, { clientId: c.id, orderId: '', amount: 120, currency: 'QAR', basis: 'order', taxable: 'No', enabled: 'No', trigger: 'Visa printed' });
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ orderId: null, enabled: false, taxable: false, notes: '' }); expect(Number(u.body.amount)).toBe(120);
    expect(u.body.updatedAt).toBeTruthy();
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'servicefees', entityId: String(t.id), action: 'SERVICE_TERM_UPDATED' } });
    expect(log?.text).toMatch(/charge: 100.00 → 120.00/); expect(log?.text).toMatch(/order: TSF-.* → All orders/);
    expect((await admin.put('/service-fees/terms/99999999', { clientId: c.id, amount: 1 })).status).toBe(404);
  });
  it('lists with search, filters, sorting, paging and CSV', async () => {
    const own = await client();
    const a = (await term(admin, { clientId: own.id, amount: 10, currency: 'USD', enabled: true })).body;
    const b = (await term(admin, { clientId: own.id, amount: 20, currency: 'QAR', basis: 'order' })).body;
    const all = (await admin.get(`/service-fees/terms?clientId=${own.id}`)).body;
    expect(all.total).toBe(2); expect(all.items.map((x: any) => x.id)).toEqual([b.id, a.id]);
    expect((await admin.get(`/service-fees/terms?clientId=${own.id}&sort=oldest`)).body.items[0].id).toBe(a.id);
    expect((await admin.get(`/service-fees/terms?clientId=${own.id}&enabled=1`)).body.items.map((x: any) => x.id)).toEqual([a.id]);
    expect((await admin.get(`/service-fees/terms?clientId=${own.id}&enabled=0`)).body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect((await admin.get(`/service-fees/terms?clientId=${own.id}&currency=QAR`)).body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect((await admin.get(`/service-fees/terms?clientId=${own.id}&basis=order`)).body.items.map((x: any) => x.id)).toEqual([b.id]);
    expect((await admin.get(`/service-fees/terms?q=${encodeURIComponent(own.name)}`)).body.total).toBe(2);
    const pg = (await admin.get(`/service-fees/terms?clientId=${own.id}&pageSize=1&page=2`)).body;
    expect(pg).toMatchObject({ total: 2, pages: 2, page: 2 }); expect(pg.items[0].id).toBe(a.id);
    expect(pg.items[0]).toMatchObject({ basisLabel: 'Per deployed worker', eligible: 0, allowed: 0 });
    const csv = await admin.get(`/service-fees/terms?clientId=${own.id}&format=csv`);
    expect(csv.status).toBe(200); expect(csv.headers['content-type']).toMatch(/text\/csv/); expect(csv.text).toContain(own.name); expect(csv.text).toContain('Fixed per order');
  });
});

describe('eligible workers, invoices, receipts, cancel (Next.js rules)', () => {
  let c: any, o: any, o2: any, t: any;
  beforeAll(async () => {
    c = await client(); o = await order(c.id, 4); o2 = await order(c.id, 6);
    for (const s of ['Arrived', 'Joined', 'Warranty']) await cand(c.id, o.id, s);
    await cand(c.id, o.id, 'Visa Printed'); await cand(c.id, o2.id, 'Arrived'); await cand(c.id, null, 'CV Submitted');
    t = (await term(admin, { clientId: c.id, orderId: o.id, amount: 75.5, enabled: true, trigger: 'Verified arrival' })).body;
  });

  it('eligible = candidates of the client/order at the trigger stages', async () => {
    const e = (await admin.get(`/service-fees/terms/${t.id}/eligible`)).body;
    expect(e).toMatchObject({ eligible: 3, allowed: 3, invoicedWorkers: 0 });
    expect(e.candidates.map((x: any) => x.status).sort()).toEqual(['Arrived', 'Joined', 'Warranty']);
    // client-wide agreement counts every order; "Visa printed" widens the stage list
    const wide = (await term(admin, { clientId: c.id, amount: 1, enabled: true, trigger: 'Visa printed' })).body;
    expect((await admin.get(`/service-fees/terms/${wide.id}/eligible`)).body.eligible).toBe(5);
    // "Order confirmed" has no candidate gate → total order quantity
    const oc = (await term(admin, { clientId: c.id, amount: 1, enabled: true, trigger: 'Order confirmed' })).body;
    const oce = (await admin.get(`/service-fees/terms/${oc.id}/eligible`)).body;
    expect(oce.eligible).toBe(10); expect(oce.stages).toBeNull(); expect(oce.orders).toHaveLength(2);
  });

  it('invoice validation: disabled agreement, workers 0, workers above reached-and-not-invoiced', async () => {
    const off = (await term(admin, { clientId: c.id, amount: 5, enabled: false })).body;
    const r0 = await admin.post('/service-fees/invoices', { termId: off.id, workers: 1, date: '2032-05-01' });
    expect(r0.status).toBe(400); expect(r0.body.error.message).toMatch(/no service charge enabled/);
    expect((await admin.post('/service-fees/invoices', { termId: t.id, date: '2032-05-01' })).body.error.details.workers).toBe('Enter the number of workers to invoice.');
    const r2 = await admin.post('/service-fees/invoices', { termId: t.id, workers: 4, date: '2032-05-01' });
    expect(r2.status).toBe(400); expect(r2.body.error.details.workers).toBe('Only 3 worker(s) have reached “Verified arrival” and are not yet invoiced.');
    expect((await admin.post('/service-fees/invoices', { termId: t.id, workers: 1 })).body.error.details.date).toBeTruthy();
    expect((await admin.post('/service-fees/invoices', { termId: 99999999, workers: 1, date: '2032-05-01' })).status).toBe(400);
  });

  let inv: any;
  it('creates SI- invoices (amount = charge × workers) and reduces what is invoiceable', async () => {
    const r = await admin.post('/service-fees/invoices', { termId: t.id, workers: 2, date: '2032-05-01', invoiceNo: 'CL-77', note: 'first' });
    expect(r.status).toBe(201); inv = r.body;
    expect(inv.code).toMatch(/^SI-\d{4,}$/); expect(Number(inv.amount)).toBe(151); expect(inv.workers).toBe(2);
    expect((await admin.get(`/service-fees/terms/${t.id}/eligible`)).body).toMatchObject({ eligible: 3, invoicedWorkers: 2, allowed: 1 });
    const next = (await admin.post('/service-fees/invoices', { termId: t.id, workers: 1, date: '2032-05-02' })).body;
    expect(Number(next.code.slice(3))).toBeGreaterThan(Number(inv.code.slice(3)));
    const r3 = await admin.post('/service-fees/invoices', { termId: t.id, workers: 1, date: '2032-05-03' });
    expect(r3.status).toBe(400); expect(r3.body.error.message).toMatch(/has not been reached by any un-invoiced worker yet/);
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'servicefees', recordCode: inv.code, action: 'SERVICE_INVOICE_CREATED' } });
    expect(log?.text).toBe(`Service-charge invoice ${inv.code}: USD 151 for 2 worker(s)`);
  });

  it('a fixed per-order charge is invoiced once (V8-Q5)', async () => {
    const po = (await term(admin, { clientId: c.id, orderId: o.id, amount: 900, basis: 'order', currency: 'QAR', enabled: true })).body;
    const a = await admin.post('/service-fees/invoices', { termId: po.id, workers: 7, date: '2032-05-01' });
    expect(a.status).toBe(201); expect(a.body.workers).toBe(1); expect(Number(a.body.amount)).toBe(900);
    expect((await admin.post('/service-fees/invoices', { termId: po.id, date: '2032-05-02' })).status).toBe(400);
    // per-order with no worker at the trigger yet → nothing invoiceable
    const empty = await client(); const eo = await order(empty.id);
    const pe = (await term(admin, { clientId: empty.id, orderId: eo.id, amount: 900, basis: 'order', enabled: true })).body;
    expect((await admin.post('/service-fees/invoices', { termId: pe.id, date: '2032-05-02' })).status).toBe(400);
  });

  let rc1: any;
  it('receipts: amount ≤ outstanding, RC- number, invoice currency, Partial → Paid', async () => {
    const over = await admin.post(`/service-fees/invoices/${inv.id}/receipts`, { date: '2032-05-10', amount: 151.01, account: 'QIIB' });
    expect(over.status).toBe(400); expect(over.body.error.details.amount).toBe(`Only USD 151 is outstanding on ${inv.code}.`);
    expect((await admin.post(`/service-fees/invoices/${inv.id}/receipts`, { date: '2032-05-10', amount: 0 })).status).toBe(400);
    expect((await admin.post(`/service-fees/invoices/${inv.id}/receipts`, { date: '2032-05-10', amount: 1, account: 'Wallet' })).status).toBe(400);
    const r = await admin.post(`/service-fees/invoices/${inv.id}/receipts`, { date: '2032-05-10', amount: 100, reference: 'TT-1' });
    expect(r.status).toBe(201); rc1 = r.body;
    expect(rc1.receiptNo).toMatch(/^RC-\d{4,}$/);
    expect(rc1).toMatchObject({ currency: 'USD', account: 'Other bank', category: 'Service charge', direction: 'Incoming', serviceInvoiceId: inv.id });
    expect((await admin.get(`/service-fees/invoices/${inv.id}`)).body).toMatchObject({ state: 'Partial', received: 100, outstanding: 51 });
    expect((await admin.post(`/service-fees/invoices/${inv.id}/receipts`, { date: '2032-05-11', amount: 51, account: 'Cash' })).status).toBe(201);
    expect((await admin.get(`/service-fees/invoices/${inv.id}`)).body).toMatchObject({ state: 'Paid', outstanding: 0 });
    expect((await admin.post(`/service-fees/invoices/${inv.id}/receipts`, { date: '2032-05-12', amount: 1 })).status).toBe(400);
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'servicefees', recordCode: inv.code, action: 'SERVICE_RECEIPT_ADDED' } });
    expect(log?.text).toBe(`Received USD 100 against ${inv.code} — receipt ${rc1.receiptNo}`);
  });

  it('there is no receipt delete endpoint (A2)', async () => {
    expect((await admin.del(`/service-fees/receipts/${rc1.id}`)).status).toBe(404);
    expect((await admin.del(`/service-fees/invoices/${inv.id}`)).status).toBe(404);
  });

  it('cancel: only without receipts, reason required; a cancelled invoice no longer counts as invoiced', async () => {
    const r = await admin.post(`/service-fees/invoices/${inv.id}/cancel`, { reason: 'wrong' });
    expect(r.status).toBe(409); expect(r.body.error.message).toMatch(/receipt\(s\) recorded/);
    const second = (await admin.get(`/service-fees/invoices?termId=${t.id}&state=Unpaid`)).body.items[0];
    expect(second.workers).toBe(1);
    expect((await admin.post(`/service-fees/invoices/${second.id}/cancel`, {})).status).toBe(400);
    const ok = await admin.post(`/service-fees/invoices/${second.id}/cancel`, { reason: 'Client disputed the worker count' });
    expect(ok.status).toBe(200); expect(ok.body.cancelReason).toBe('Client disputed the worker count'); expect(ok.body.cancelledAt).toBeTruthy();
    const v = (await admin.get(`/service-fees/invoices/${second.id}`)).body;
    expect(v).toMatchObject({ state: 'Cancelled', outstanding: 0 }); expect(v.cancelledBy).toBeTruthy();
    expect((await admin.get(`/service-fees/terms/${t.id}/eligible`)).body).toMatchObject({ invoicedWorkers: 2, allowed: 1 });
    expect((await admin.post(`/service-fees/invoices/${second.id}/cancel`, { reason: 'again' })).status).toBe(409);
    expect((await admin.post(`/service-fees/invoices/${second.id}/receipts`, { date: '2032-05-12', amount: 1 })).status).toBe(409);
    expect(await prisma.serviceFeeInvoice.findUnique({ where: { id: second.id } })).not.toBeNull(); // never deleted
    const log = await prisma.activityLog.findFirst({ where: { workspace: ws, entity: 'servicefees', recordCode: second.code, action: 'SERVICE_INVOICE_CANCELLED' } });
    expect(log?.text).toMatch(/cancelled: Client disputed the worker count/);
  });

  it('detail shows figures, invoices, receipts, eligible workers and history', async () => {
    const d = (await admin.get(`/service-fees/terms/${t.id}`)).body;
    expect(d.client.id).toBe(c.id); expect(d.order.id).toBe(o.id);
    expect(d).toMatchObject({ eligible: 3, allowed: 1, invoiced: 151, collected: 151, outstanding: 0, invoiceCount: 1 });
    expect(d.invoices).toHaveLength(2); expect(d.invoices.map((i: any) => i.state).sort()).toEqual(['Cancelled', 'Paid']);
    expect(d.receipts).toHaveLength(2); expect(d.eligibleDetail.candidates).toHaveLength(3);
    const h = (await admin.get(`/service-fees/terms/${t.id}/history`)).body.map((x: any) => x.action);
    expect(h).toEqual(expect.arrayContaining(['SERVICE_TERM_CREATED', 'SERVICE_INVOICE_CREATED', 'SERVICE_RECEIPT_ADDED', 'SERVICE_INVOICE_CANCELLED']));
    expect((await admin.get('/service-fees/terms/99999999')).status).toBe(404);
  });

  it('invoice and receipt lists: filters, totals per currency, CSV', async () => {
    const list = (await admin.get(`/service-fees/invoices?clientId=${c.id}`)).body;
    expect(list.total).toBe(3); expect(list.totals.USD).toMatchObject({ amount: 151, received: 151, outstanding: 0 }); expect(list.totals.QAR).toMatchObject({ amount: 900, outstanding: 900 });
    expect((await admin.get(`/service-fees/invoices?clientId=${c.id}&state=Cancelled`)).body.total).toBe(1);
    expect((await admin.get(`/service-fees/invoices?clientId=${c.id}&state=Paid`)).body.items[0].id).toBe(inv.id);
    expect((await admin.get(`/service-fees/invoices?clientId=${c.id}&currency=QAR`)).body.total).toBe(1);
    expect((await admin.get(`/service-fees/invoices?q=${inv.code}`)).body.items.map((i: any) => i.id)).toContain(inv.id);
    expect((await admin.get(`/service-fees/invoices?clientId=${c.id}&from=2032-05-02&to=2032-05-02`)).body.total).toBe(1);
    const icsv = await admin.get(`/service-fees/invoices?clientId=${c.id}&format=csv`);
    expect(icsv.text).toContain(inv.code); expect(icsv.text).toContain('Cancelled'); expect(icsv.text).toContain('Client disputed the worker count');
    const rl = (await admin.get(`/service-fees/receipts?clientId=${c.id}`)).body;
    expect(rl.total).toBe(2); expect(rl.totals.USD).toBe(151); expect(rl.items[0].serviceInvoice.code).toBe(inv.code);
    expect((await admin.get(`/service-fees/receipts?clientId=${c.id}&account=Cash`)).body.total).toBe(1);
    expect((await admin.get(`/service-fees/receipts?q=${rc1.receiptNo}`)).body.items[0].id).toBe(rc1.id);
    const rcsv = await admin.get(`/service-fees/receipts?clientId=${c.id}&format=csv`);
    expect(rcsv.text).toContain(rc1.receiptNo); expect(rcsv.text).toContain('TT-1');
  });
});

describe('archive / restore and summary', () => {
  let c: any, t: any, inv: any, before: any;
  beforeAll(async () => {
    before = (await admin.get('/service-fees/summary')).body;
    c = await client(); const o = await order(c.id);
    for (let i = 0; i < 2; i++) await cand(c.id, o.id, 'Joined');
    t = (await term(admin, { clientId: c.id, amount: 40, currency: 'QAR', enabled: true, trigger: 'Confirmed joining' })).body;
    inv = (await admin.post('/service-fees/invoices', { termId: t.id, workers: 1, date: '2032-06-01' })).body;
  });

  it('summary counts outstanding per currency (no FX) and workers ready', async () => {
    const s = (await admin.get('/service-fees/summary')).body;
    expect(s.outstanding.QAR - before.outstanding.QAR).toBeCloseTo(40, 2);
    expect(s.outstanding.USD - before.outstanding.USD).toBeCloseTo(0, 2);
    expect(s.invoiced.QAR - before.invoiced.QAR).toBeCloseTo(40, 2);
    expect(s.workersReady - before.workersReady).toBe(1);
    expect(s.agreements - before.agreements).toBe(1); expect(s.openInvoices - before.openInvoices).toBe(1);
    expect(s.estimate.QAR - before.estimate.QAR).toBeCloseTo(80, 2);
  });

  it('archive needs a reason and is refused while money is outstanding', async () => {
    expect((await admin.post(`/service-fees/terms/${t.id}/archive`, {})).status).toBe(400);
    const r = await admin.post(`/service-fees/terms/${t.id}/archive`, { reason: 'Contract ended' });
    expect(r.status).toBe(409); expect(r.body.error.details.blockers[0]).toMatch(new RegExp(`${inv.code}: QAR 40.00`));
  });

  it('archives once settled; archived agreements are hidden, read-only and cannot be invoiced; restore', async () => {
    expect((await admin.post(`/service-fees/invoices/${inv.id}/receipts`, { date: '2032-06-02', amount: 40 })).status).toBe(201);
    const a = await md.post(`/service-fees/terms/${t.id}/archive`, { reason: 'Contract ended' });
    expect(a.status).toBe(200); expect(a.body.archiveReason).toBe('Contract ended');
    expect((await admin.post(`/service-fees/terms/${t.id}/archive`, { reason: 'again' })).status).toBe(409);
    expect((await admin.get(`/service-fees/terms?clientId=${c.id}`)).body.total).toBe(0);
    expect((await admin.get(`/service-fees/terms?clientId=${c.id}&archived=1`)).body.items[0].id).toBe(t.id);
    const d = (await admin.get(`/service-fees/terms/${t.id}`)).body; expect(d.archivedBy).toBeTruthy();
    expect((await admin.put(`/service-fees/terms/${t.id}`, { clientId: c.id, amount: 1 })).status).toBe(409);
    expect((await admin.post('/service-fees/invoices', { termId: t.id, workers: 1, date: '2032-06-03' })).status).toBe(409);
    expect(await prisma.serviceFeeInvoice.count({ where: { termId: t.id } })).toBe(1); // nothing deleted
    const r = await admin.post(`/service-fees/terms/${t.id}/restore`);
    expect(r.status).toBe(200); expect(r.body.archivedAt).toBeNull();
    expect((await admin.post(`/service-fees/terms/${t.id}/restore`)).status).toBe(409);
    expect((await admin.post('/service-fees/invoices', { termId: t.id, workers: 1, date: '2032-06-03' })).status).toBe(201);
    const h = (await admin.get(`/service-fees/terms/${t.id}/history`)).body.map((x: any) => x.action);
    expect(h).toEqual(expect.arrayContaining(['SERVICE_TERM_ARCHIVED', 'SERVICE_TERM_RESTORED']));
  });

  it('rec_team cannot archive or restore', async () => {
    expect((await team.post(`/service-fees/terms/${t.id}/archive`, { reason: 'x' })).status).toBe(403);
    expect((await team.post(`/service-fees/terms/${t.id}/restore`)).status).toBe(403);
  });
});
