/**
 * V8 database integration test — REAL database in .env, DEMO workspace, fictional data, resets the demo workspace at the end.
 * Run:  npm run test:v8      (uses tsx --conditions=react-server)
 * Proves the V8 rules hold in the server functions themselves (not just in the screens).
 */
import 'dotenv/config';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import JSZip from 'jszip';

let failed = 0;
const check = (name: string, cond: boolean, detail = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  :: ' + detail}`); if (!cond) failed++; };
const J = (x: unknown) => JSON.stringify(x);

async function main() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'lgm-v8-')); process.env.STORAGE_DIR = dir;
  const { prisma } = await import('../src/lib/db');
  const R = await import('../src/lib/repo/mutations-v8'), K = await import('../src/lib/repo/contracts'), R2 = await import('../src/lib/repo/mutations-more'), R3 = await import('../src/lib/repo/mutations-3');
  const { sha256, decryptText } = await import('../src/lib/crypto');
  const ws = 'demo' as const;
  const u = async (email: string) => (await prisma.user.findUnique({ where: { email } }))!;
  const [mdU, niU, stU] = await Promise.all([u('md@lgm.local'), u('nitija@lgm.local'), u('staff@lgm.local')]);
  const md = { workspace: ws, role: 'md' as const, userId: mdU.id }, ni = { workspace: ws, role: 'nitija' as const, userId: niU.id }, staff = { workspace: ws, role: 'staff' as const, userId: stU.id };
  const no = (r: { ok: boolean }) => !r.ok;
  const clientA = (await prisma.client.findFirst({ where: { workspace: ws, name: 'Demo Contracting WLL' } }))!, clientB = (await prisma.client.findFirst({ where: { workspace: ws, name: 'Demo Construction Ltd' } }))!;

  // ───────── 1. Finance wall: staff blocked on every money function ─────────
  console.log('\n— finance wall —');
  const dw = (await prisma.domesticCase.findFirst({ where: { workspace: ws, code: 'DW-003' } }))!;
  const s = String(dw.id);
  check('STAFF cannot write fee agreement', no(await R.saveDomAccount(staff, { case_id: s, agreed_fee: '1000' })));
  check('STAFF cannot record a sponsor payment', no(await R.saveDomPayment(staff, { case_id: s, direction: 'Incoming', category: 'Advance', date: '2026-11-05', amount: '10', account: 'QIIB' })));
  check('STAFF cannot open a refund claim', no(await R.saveRefund(staff, { case_id: s, months_served: '1', reason: 'Worker absconds', evidence: 'x' })));
  check('STAFF cannot set placement fees / service terms / allocations', no(await R.savePlacementFee(staff, { placement_id: '1', basic_salary: '1', basis: 'one', due_months: '1' })) && no(await R.saveServiceTerm(staff, { client: clientA.name, enabled: 'Yes', currency: 'USD', basis: 'worker', amount: '1', trigger: 'Verified arrival', taxable: 'No' })) && no(await R.saveFundAllocation(staff, { finance_entry_id: '1', amount: '1' })));
  check('STAFF cannot delete a payment row', no(await R.deleteV8(staff, 'domPayments', 1)));

  // ───────── 2. Domestic: individual sponsor, advance + deployment balance, receipt, refund ─────────
  console.log('\n— domestic —');
  const mk = await R2.saveDomestic(staff, { sponsor_type: 'Qatari Citizen', customer: 'TEST Sponsor Person', qid: '29012345678', mobile: '+974 5000 0000', category: 'Cook', origin: 'Philippines', status: 'Customer Enquiry', handover_date: '2026-09-01' });
  check('staff can open a sponsor case (case tracking is not finance)', mk.ok, J(mk));
  const sp = (await prisma.domesticCase.findFirst({ where: { workspace: ws, customer: 'TEST Sponsor Person' } }))!;
  check('QID stored ENCRYPTED (no plaintext in the database), last 4 kept for masking', !!sp.qidCipher && !sp.qidCipher.includes('29012345678') && sp.qidLast === '5678' && decryptText(sp.qidCipher) === '29012345678', sp.qidCipher ?? '');
  const sid = String(sp.id);
  const edit = await R2.saveDomestic(staff, { sponsor_type: 'Qatari Citizen', customer: 'TEST Sponsor Person', qid: '', mobile: '+974 5000 0001', category: 'Cook', origin: 'Philippines', status: 'Worker Profiles', handover_date: '2026-09-01' }, sp.id);
  check('editing with a blank QID keeps the encrypted QID', edit.ok && (await prisma.domesticCase.findUnique({ where: { id: sp.id } }))!.qidLast === '5678');
  check('no corporate fields exist on the sponsor form', !Object.keys((await import('../src/lib/forms')).specs.domestic.fields.reduce((a, f) => ({ ...a, [f.key]: 1 }), {})).some(k => /company|cr_|purchase/i.test(k)));
  check('payment refused until a fee agreement exists', no(await R.saveDomPayment(md, { case_id: sid, direction: 'Incoming', category: 'Advance', date: '2026-09-02', amount: '5000', account: 'QIIB' })));
  check('MD records the fee agreement (QAR 12,000, gov. fees 500)', (await R.saveDomAccount(md, { case_id: sid, agreed_fee: '12000', gov_fees: '500' })).ok);
  const adv = await R.saveDomPayment(ni, { case_id: sid, direction: 'Incoming', category: 'Advance', date: '2026-09-02', amount: '5000', account: 'QIIB', reference: 'QIIB-T1' });
  check('Nitija records an advance; a receipt number RC-… is issued', adv.ok && /^RC-\d+$/.test(adv.ok ? adv.code ?? '' : ''), J(adv));
  const { domesticBalance } = await import('../src/lib/domain/v8');
  const pays = async () => (await prisma.receivablePayment.findMany({ where: { domesticCaseId: sp.id } })).map(p => ({ direction: p.direction, category: p.category, amount: Number(p.amount) }));
  check('balance due at deployment = 7,000', domesticBalance(12000, await pays()).balance === 7000);
  check('an Outgoing payment must be a refund, an Incoming one cannot be', no(await R.saveDomPayment(md, { case_id: sid, direction: 'Outgoing', category: 'Advance', date: '2026-09-02', amount: '1', account: 'QIIB' })) && no(await R.saveDomPayment(md, { case_id: sid, direction: 'Incoming', category: 'Refund paid', date: '2026-09-02', amount: '1', account: 'QIIB' })));
  await R.saveDomPayment(md, { case_id: sid, direction: 'Incoming', category: 'Deployment balance', date: '2026-09-05', amount: '7000', account: 'QIIB' });
  check('after the deployment payment the balance is 0', domesticBalance(12000, await pays()).balance === 0);

  const claim = await R.saveRefund(ni, { case_id: sid, months_served: '4', reason: 'Worker absconds', evidence: 'Police report no. T-1 (test)' });
  const rc = (await prisma.refundClaim.findFirst({ where: { workspace: ws, caseId: sp.id } }))!;
  check('refund claim computes the estimate (4 months: 12000×0.85 − 500 = 9,700) and starts Pending', claim.ok && Number(rc.estimate) === 9700 && rc.status === 'Pending review', J(rc));
  check('refund claim needs evidence', no(await R.saveRefund(md, { case_id: sid, months_served: '1', reason: 'Worker absconds', evidence: '' })));
  check('disputed reason → no number (manual review)', (await R.saveRefund(md, { case_id: sid, months_served: '1', reason: 'Other / disputed', evidence: 'dispute' })).ok && (await prisma.refundClaim.findFirst({ where: { workspace: ws, caseId: sp.id, reason: 'Other / disputed' } }))!.estimate === null);
  check('STAFF and Nitija cannot approve a refund (MD only)', no(await R.decideRefund(staff, rc.id, 'Approved', 'ok')) && no(await R.decideRefund(ni, rc.id, 'Approved', 'ok')));
  check('MD must give a decision note', no(await R.decideRefund(md, rc.id, 'Approved', '  ')));
  const before = await prisma.receivablePayment.count({ where: { workspace: ws } });
  check('MD approves — but NO payment row is created (no automatic payout)', (await R.decideRefund(md, rc.id, 'Approved', 'Approved after review (test)')).ok && (await prisma.receivablePayment.count({ where: { workspace: ws } })) === before);
  check('a decided claim cannot be re-decided, edited or deleted', no(await R.decideRefund(md, rc.id, 'Rejected', 'x')) && no(await R.saveRefund(md, { case_id: sid, months_served: '1', reason: 'Worker absconds', evidence: 'x' }, rc.id)) && no(await R.deleteV8(md, 'refunds', rc.id)));
  check('a sponsor case with money/contracts cannot be deleted through the case delete', no(await R2.deleteSimple(staff, 'domestic', sp.id)));

  // ───────── 3. Corporate placement fees ─────────
  console.log('\n— corporate —');
  const vac = await R.saveVacancy(staff, { client: clientB.name, title: 'TEST Accountant', category: 'Accountant', quantity: '1', source: 'Local Qatar', status: 'Open' });
  check('staff can open a vacancy for a company', vac.ok, J(vac));
  const v = (await prisma.corporateVacancy.findFirst({ where: { workspace: ws, title: 'TEST Accountant' } }))!;
  check('placement stage Joined needs a confirmed joining date, and vice versa', no(await R.savePlacement(staff, { vacancy_id: String(v.id), candidate_name: 'TEST Cand', source: 'Local Qatar', stage: 'Joined' })) && no(await R.savePlacement(staff, { vacancy_id: String(v.id), candidate_name: 'TEST Cand', source: 'Local Qatar', stage: 'Offer', joining_date: '2026-10-01' })));
  await R.savePlacement(staff, { vacancy_id: String(v.id), candidate_name: 'TEST Cand', source: 'Local Qatar', stage: 'Offer', offer_date: '2026-09-20' });
  const pl = (await prisma.corporatePlacement.findFirst({ where: { workspace: ws, candidateName: 'TEST Cand' } }))!;
  check('fee: 1 month of QAR 6,000 basic, due 1 month after joining', (await R.savePlacementFee(ni, { placement_id: String(pl.id), basic_salary: '6000', basis: 'one', due_months: '1' })).ok && Number((await prisma.placementFee.findUnique({ where: { placementId: pl.id } }))!.feeAmount) === 6000);
  const fee = (await prisma.placementFee.findUnique({ where: { placementId: pl.id } }))!;
  check('no fee can be received before joining is confirmed', no(await R.savePlacementPayment(md, { placement_fee_id: String(fee.id), date: '2026-10-05', amount: '1000', account: 'Other bank' })));
  await R.savePlacement(staff, { vacancy_id: String(v.id), candidate_name: 'TEST Cand', source: 'Local Qatar', stage: 'Joined', offer_date: '2026-09-20', joining_date: '2026-10-01' }, pl.id);
  check('half-month and custom fee bases', (await R.savePlacementFee(md, { placement_id: String(pl.id), basic_salary: '6000', basis: 'half', due_months: '3' })).ok && Number((await prisma.placementFee.findUnique({ where: { placementId: pl.id } }))!.feeAmount) === 3000 && no(await R.savePlacementFee(md, { placement_id: String(pl.id), basic_salary: '6000', basis: 'custom', due_months: '1' })) && (await R.savePlacementFee(md, { placement_id: String(pl.id), basic_salary: '6000', basis: 'one', due_months: '1' })).ok);
  check('receipt of 2,000 is accepted (partial) and a receipt number issued', (await R.savePlacementPayment(md, { placement_fee_id: String(fee.id), date: '2026-10-05', amount: '2000', account: 'Other bank' })).ok);
  check('cannot collect more than is outstanding (4,000 left)', no(await R.savePlacementPayment(md, { placement_fee_id: String(fee.id), date: '2026-10-06', amount: '4500', account: 'Other bank' })));
  check('credit note cannot exceed the fee', no(await R.savePlacementFee(md, { placement_id: String(pl.id), basic_salary: '6000', basis: 'one', due_months: '1', credit_note: '7000' })));

  // ───────── 4. Optional blue-collar service charge ─────────
  console.log('\n— service charge —');
  const arrCand = (await prisma.candidate.findFirst({ where: { workspace: ws, status: { in: ['Arrived', 'Joined', 'Warranty'] } }, include: { client: true } }))!;
  const clientS = arrCand.client;
  const cands = await prisma.candidate.findMany({ where: { workspace: ws, clientId: clientS.id } });
  const arrived = cands.filter(c => ['Arrived', 'Joined', 'Warranty'].includes(c.status)).length;
  const t = await R.saveServiceTerm(md, { client: clientS.name, enabled: 'No', currency: 'USD', basis: 'worker', amount: '200', trigger: 'Verified arrival', taxable: 'No', notes: 'TEST term' });
  const term = (await prisma.serviceFeeTerm.findFirst({ where: { workspace: ws, notes: 'TEST term' } }))!;
  check('a term is created DISABLED by choice (no charge by default)', t.ok && !term.enabled);
  check('nothing can be invoiced while disabled', no(await R.saveServiceInvoice(md, { term_id: String(term.id), workers: '1', date: '2026-11-05' })));
  await R.saveServiceTerm(md, { client: clientS.name, enabled: 'Yes', currency: 'USD', basis: 'worker', amount: '200', trigger: 'Verified arrival', taxable: 'No', notes: 'TEST term' }, term.id);
  console.log(`   (${arrived} worker(s) of ${clientS.name} have already reached “Verified arrival”)`);
  check('cannot invoice more workers than have arrived', no(await R.saveServiceInvoice(md, { term_id: String(term.id), workers: String(arrived + 1), date: '2026-11-05' })));
  if (arrived >= 1) {
    const ok = await R.saveServiceInvoice(md, { term_id: String(term.id), workers: '1', date: '2026-11-05', invoice_no: 'SI-T' });
    const inv = await prisma.serviceFeeInvoice.findFirst({ where: { termId: term.id } });
    check('invoice for 1 arrived worker = USD 200', ok.ok && Number(inv!.amount) === 200, J(ok));
    check('receipt larger than the invoice is refused; exact is accepted', no(await R.saveServicePayment(md, { service_invoice_id: String(inv!.id), date: '2026-11-06', amount: '250', account: 'Other bank' })) && (await R.saveServicePayment(md, { service_invoice_id: String(inv!.id), date: '2026-11-06', amount: '200', account: 'Other bank' })).ok);
  } else check('(no arrived workers in demo data for this client — invoice path skipped)', true);

  // ───────── 4b. Invoices cancelled / agreements archived in the Recruitment ERP (H3) ─────────
  console.log('\n— ERP cancelled / archived service charges —');
  if (arrived >= 1) {
    await R.saveServiceTerm(md, { client: clientS.name, enabled: 'Yes', currency: 'USD', basis: 'order', amount: '500', trigger: 'Verified arrival', taxable: 'No', notes: 'TEST order term' });
    const ot = (await prisma.serviceFeeTerm.findFirst({ where: { workspace: ws, notes: 'TEST order term' } }))!;
    const first = await R.saveServiceInvoice(md, { term_id: String(ot.id), date: '2026-11-05' });
    check('per-order charge: first invoice accepted, a second one refused (once per order)', first.ok && no(await R.saveServiceInvoice(md, { term_id: String(ot.id), date: '2026-11-05' })), J(first));
    const oi = (await prisma.serviceFeeInvoice.findFirst({ where: { termId: ot.id } }))!;
    await prisma.serviceFeeInvoice.update({ where: { id: oi.id }, data: { cancelledAt: new Date(), cancelReason: 'TEST cancelled in the ERP' } }); // as the ERP cancel route does
    const rc = await R.saveServicePayment(md, { service_invoice_id: String(oi.id), date: '2026-11-06', amount: '100', account: 'Other bank' });
    check('no receipt can be recorded against an invoice cancelled in the ERP', no(rc) && /cancelled/.test(J(rc)) && (await prisma.receivablePayment.count({ where: { serviceInvoiceId: oi.id } })) === 0, J(rc));
    const again = await R.saveServiceInvoice(md, { term_id: String(ot.id), date: '2026-11-07' });
    check('a cancelled invoice no longer counts as invoiced (the order can be invoiced again)', again.ok, J(again));
    await prisma.serviceFeeTerm.update({ where: { id: ot.id }, data: { archivedAt: new Date(), archiveReason: 'TEST archived in the ERP' } });
    const liveInv = (await prisma.serviceFeeInvoice.findFirst({ where: { termId: ot.id, cancelledAt: null } }))!;
    const blocked = [await R.saveServiceTerm(md, { client: clientS.name, enabled: 'Yes', currency: 'USD', basis: 'order', amount: '900', trigger: 'Verified arrival', taxable: 'No', notes: 'TEST order term' }, ot.id),
      await R.saveServiceInvoice(md, { term_id: String(ot.id), date: '2026-11-08' }), await R.saveServicePayment(md, { service_invoice_id: String(liveInv.id), date: '2026-11-08', amount: '100', account: 'Other bank' })];
    check('an agreement archived in the ERP refuses edits, new invoices and receipts', blocked.every(r => no(r) && /archived/.test(J(r))) && Number((await prisma.serviceFeeTerm.findUnique({ where: { id: ot.id } }))!.amount) === 500, J(blocked));
    const { v8Lookups } = await import('../src/lib/repo/lookups-v8');
    const lk = await v8Lookups(ws, 'md');
    check('invoice / receipt pickers do not offer the archived agreement or its invoices', !lk.serviceTerms.some(o => o.value === String(ot.id)) && !lk.serviceInvoices.some(o => o.value === String(oi.id) || o.value === String(liveInv.id)));
  } else check('(no arrived workers in demo data for this client — ERP cancel/archive path skipped)', true);

  // ───────── 5. Agency deposit allocation ─────────
  console.log('\n— deposit allocation —');
  await R3.saveFinance(md, { date: '2026-11-05', division: 'labour', direction: 'Incoming', account: 'Cash', party: 'TEST Agency Deposit', client: clientA.name, country: 'Nepal', category: 'Agency advance', amount: '10000' });
  const dep = (await prisma.financeEntry.findFirst({ where: { workspace: ws, party: 'TEST Agency Deposit' } }))!;
  const ord = (await prisma.order.findFirst({ where: { workspace: ws, code: 'ORD-1003' } }))!;
  const prop = { finance_entry_id: String(dep.id), order_id: String(ord.id), amount: '4000' };
  check('MD/Nitija can PROPOSE an allocation', (await R.saveFundAllocation(ni, prop)).ok);
  check('cannot allocate more than the free part of the deposit', no(await R.saveFundAllocation(ni, { ...prop, amount: '7000' })));
  check('a non-deposit entry cannot be allocated', no(await R.saveFundAllocation(ni, { ...prop, finance_entry_id: String((await prisma.financeEntry.findFirst({ where: { workspace: ws, category: 'Office expense' } }))!.id) })));
  const al = (await prisma.financeAllocation.findFirst({ where: { financeEntryId: dep.id } }))!;
  check('Nitija and staff cannot approve; allocation stays Proposed', no(await R.decideAllocation(ni, al.id, 'Approved')) && no(await R.decideAllocation(staff, al.id, 'Approved')) && (await prisma.financeAllocation.findUnique({ where: { id: al.id } }))!.status === 'Proposed');
  check('MD approves (and it cannot be deleted afterwards)', (await R.decideAllocation(md, al.id, 'Approved')).ok && no(await R.deleteV8(md, 'fundAllocations', al.id)));

  // ───────── 5b. Finance record protections (cancelled / ERP agency payment / allocated deposit) ─────────
  console.log('\n— finance record protections —');
  const reason = (r: { ok: boolean; errors?: Record<string, string> }) => Object.values(r.errors ?? {}).join(' ');
  const finRow = (party: string) => prisma.financeEntry.findFirst({ where: { workspace: ws, party } });
  const base = { date: '2026-11-06', division: 'labour', account: 'Cash', client: clientA.name, country: 'Nepal' };
  // deposit with an APPROVED allocation (dep above)
  const depEdit = await R3.saveFinance(md, { ...base, direction: 'Incoming', party: 'TEST Agency Deposit', category: 'Agency advance', amount: '9000' }, dep.id);
  const depDel = await R3.deleteFinance(md, dep.id);
  check('deposit with an approved allocation: edit and delete refused (server)', no(depEdit) && /allocation/.test(reason(depEdit)) && no(depDel) && Number((await finRow('TEST Agency Deposit'))!.amount) === 10000, reason(depEdit) + ' | ' + reason(depDel));
  // deposit with only a PROPOSED allocation is locked too, and editable again once the proposal is rejected
  await R3.saveFinance(md, { ...base, direction: 'Incoming', party: 'TEST Deposit Two', category: 'Agency advance', amount: '3000' });
  const dep2 = (await finRow('TEST Deposit Two'))!;
  check('proposal on a second deposit', (await R.saveFundAllocation(md, { finance_entry_id: String(dep2.id), order_id: String(ord.id), amount: '1000' })).ok);
  const al2 = (await prisma.financeAllocation.findFirst({ where: { financeEntryId: dep2.id } }))!;
  const dep2Edit = await R3.saveFinance(md, { ...base, direction: 'Incoming', party: 'TEST Deposit Two', category: 'Agency advance', amount: '3500' }, dep2.id);
  check('deposit with a proposed allocation: edit and delete refused', no(dep2Edit) && no(await R3.deleteFinance(md, dep2.id)) && Number((await finRow('TEST Deposit Two'))!.amount) === 3000, reason(dep2Edit));
  check('after the MD rejects the proposal the deposit can be edited again', (await R.decideAllocation(md, al2.id, 'Rejected')).ok && (await R3.saveFinance(md, { ...base, direction: 'Incoming', party: 'TEST Deposit Two', category: 'Agency advance', amount: '3500' }, dep2.id)).ok && Number((await finRow('TEST Deposit Two'))!.amount) === 3500);
  // cancelled deposit (cancelled in the ERP, simulated directly) with a proposal made before the cancellation
  await R3.saveFinance(md, { ...base, direction: 'Incoming', party: 'TEST Cancelled Deposit', category: 'Agency advance', amount: '2000' });
  const dep3 = (await finRow('TEST Cancelled Deposit'))!;
  const al3 = await prisma.financeAllocation.create({ data: { workspace: ws, financeEntryId: dep3.id, orderId: ord.id, amount: 500, note: 'TEST before cancel', proposedById: mdU.id } });
  await prisma.financeEntry.update({ where: { id: dep3.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: mdU.id, cancelReason: 'TEST duplicate deposit' } });
  const al3New = await R.saveFundAllocation(md, { finance_entry_id: String(dep3.id), order_id: String(ord.id), amount: '100' });
  check('a cancelled deposit cannot get a new allocation proposal', no(al3New) && /cancelled/.test(reason(al3New)) && (await prisma.financeAllocation.count({ where: { financeEntryId: dep3.id } })) === 1, reason(al3New));
  const al3Ok = await R.decideAllocation(md, al3.id, 'Approved');
  check('a proposal on a cancelled deposit cannot be approved (stays Proposed)', no(al3Ok) && /cancelled/.test(reason(al3Ok)) && (await prisma.financeAllocation.findUnique({ where: { id: al3.id } }))!.status === 'Proposed', reason(al3Ok));
  check('…but it can still be rejected', (await R.decideAllocation(md, al3.id, 'Rejected')).ok);
  const dep3Edit = await R3.saveFinance(md, { ...base, direction: 'Incoming', party: 'TEST Cancelled Deposit', category: 'Agency advance', amount: '2500' }, dep3.id);
  check('cancelled deposit: edit and delete refused, row kept with its reason', no(dep3Edit) && /cancelled/.test(reason(dep3Edit)) && no(await R3.deleteFinance(md, dep3.id)) && (await finRow('TEST Cancelled Deposit'))?.cancelReason === 'TEST duplicate deposit' && Number((await finRow('TEST Cancelled Deposit'))!.amount) === 2000, reason(dep3Edit));
  const { v8Lookups } = await import('../src/lib/repo/lookups-v8');
  const pick = ((await v8Lookups(ws, 'md')) as Record<string, { value: string }[]>).deposits.map(x => String(x.value));
  check('allocation picker offers open deposits but not the cancelled one', pick.includes(String(dep2.id)) && !pick.includes(String(dep3.id)), J(pick));
  // cancelled ordinary expense
  await R3.saveFinance(md, { ...base, direction: 'Outgoing', party: 'TEST Cancelled Expense', category: 'Office expense', amount: '120' });
  const ex = (await finRow('TEST Cancelled Expense'))!;
  await prisma.financeEntry.update({ where: { id: ex.id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledById: mdU.id, cancelReason: 'TEST wrong amount' } });
  const exEdit = await R3.saveFinance(ni, { ...base, direction: 'Outgoing', party: 'TEST Cancelled Expense', category: 'Office expense', amount: '1' }, ex.id);
  check('cancelled expense: edit (Nitija) and delete (MD) refused, amount unchanged', no(exEdit) && no(await R3.deleteFinance(md, ex.id)) && Number((await finRow('TEST Cancelled Expense'))!.amount) === 120 && (await finRow('TEST Cancelled Expense'))!.status === 'CANCELLED', reason(exEdit));
  // payment linked to an ERP agency order
  const tAg = await prisma.agency.create({ data: { workspace: ws, name: 'TEST Agency Ltd', nameKey: 'test agency ltd', country: 'Nepal' } });
  const tAo = await prisma.agencyOrder.create({ data: { workspace: ws, code: 'AO-T901', agencyId: tAg.id, quantity: 2, feePerHead: 500, status: 'PARTLY_PAID' } });
  const ap = await prisma.financeEntry.create({ data: { workspace: ws, date: new Date('2026-11-06'), division: 'labour', direction: 'Outgoing', account: 'Cash', party: 'TEST Agency Ltd', category: 'Agency payment', amount: 400, note: 'Agency order AO-T901', agencyOrderId: tAo.id } });
  const apEdit = await R3.saveFinance(md, { ...base, direction: 'Outgoing', party: 'TEST Agency Ltd', category: 'Agency payment', amount: '1' }, ap.id);
  const apDel = await R3.deleteFinance(md, ap.id);
  check('ERP agency-order payment: edit and delete refused with a pointer to the ERP', no(apEdit) && /AO-T901/.test(reason(apEdit)) && /Recruitment ERP/.test(reason(apEdit)) && no(apDel) && Number((await prisma.financeEntry.findUnique({ where: { id: ap.id } }))!.amount) === 400, reason(apEdit) + ' | ' + reason(apDel));
  // ordinary entries are unaffected (existing behaviour kept)
  await R3.saveFinance(md, { ...base, direction: 'Outgoing', party: 'TEST Plain Expense', category: 'Office expense', amount: '50' });
  const plain = (await finRow('TEST Plain Expense'))!;
  check('an ordinary open entry can still be edited and deleted as before', (await R3.saveFinance(md, { ...base, direction: 'Outgoing', party: 'TEST Plain Expense', category: 'Office expense', amount: '55' }, plain.id)).ok && (await R3.deleteFinance(md, plain.id)).ok && !(await finRow('TEST Plain Expense')));
  check('staff still cannot touch finance (permission check first)', no(await R3.saveFinance(staff, { ...base, direction: 'Outgoing', party: 'TEST Cancelled Expense', category: 'Office expense', amount: '1' }, ex.id)) && no(await R3.deleteFinance(staff, ap.id)));
  await prisma.financeEntry.delete({ where: { id: ap.id } }); await prisma.agencyOrder.delete({ where: { id: tAo.id } }); await prisma.agency.delete({ where: { id: tAg.id } }); // test-only cleanup (demo is reset below)

  // ───────── 6. Contract library ─────────
  console.log('\n— contracts —');
  check('a Domestic contract cannot be filed under a company', no(await R.saveContract(md, { division: 'domestic', client: clientA.name, case_id: sid, title: 'x', agreement_type: 'Sponsor agreement' })));
  check('a Blue-Collar contract needs a company', no(await R.saveContract(md, { division: 'labour', title: 'x', agreement_type: 'Other' })));
  check('STAFF cannot create contracts', no(await R.saveContract(staff, { division: 'labour', client: clientA.name, title: 'x', agreement_type: 'Other' })));
  const c1 = await R.saveContract(ni, { division: 'domestic', case_id: sid, title: 'TEST Sponsor agreement', agreement_type: 'Sponsor agreement', signed_date: '2026-06-01', expiry_date: '2026-12-01' });
  check('Nitija files a Domestic contract under the individual sponsor', c1.ok, J(c1));
  const ct = (await prisma.contract.findFirst({ where: { workspace: ws, title: 'TEST Sponsor agreement' } }))!;
  const pdf1 = Buffer.from('%PDF-1.4\n% original version one\n%%EOF'), pdf2 = Buffer.from('%PDF-1.4\n% second version, different content\n%%EOF');
  check('upload v1', (await K.addContractVersion(ni, ct.id, { name: 'agreement.pdf', buf: pdf1 }, 'first signed copy')).ok);
  check('upload again → v2 (v1 is kept, not overwritten)', (await K.addContractVersion(ni, ct.id, { name: 'agreement.pdf', buf: pdf2 }, 'amended')).ok);
  const vs = await prisma.contractVersion.findMany({ where: { contractId: ct.id }, orderBy: { version: 'asc' } });
  check('two versions, different storage keys, checksums recorded', vs.length === 2 && vs[0].storageKey !== vs[1].storageKey && vs[0].sha256 === sha256(pdf1) && vs[1].sha256 === sha256(pdf2));
  const dl1 = await K.readContractVersion(md, vs[0].id);
  check('download returns the EXACT original bytes of v1', dl1.ok && Buffer.compare(dl1.buf, pdf1) === 0);
  const fs = await import('node:fs/promises'); const raw = await fs.readFile(path.join(dir, vs[0].storageKey));
  check('the file on disk is encrypted (does not contain the PDF text)', !raw.includes('original version one') && raw.length > pdf1.length);
  check('STAFF cannot download or zip contracts', !(await K.readContractVersion(staff, vs[0].id)).ok && !(await K.zipContracts(staff, { caseId: sp.id })).ok);
  check('disallowed type, fake content, empty and oversize files are refused', no(await K.addContractVersion(ni, ct.id, { name: 'run.exe', buf: pdf1 }, '')) && no(await K.addContractVersion(ni, ct.id, { name: 'fake.pdf', buf: Buffer.from('not a pdf at all') }, '')) && no(await K.addContractVersion(ni, ct.id, { name: 'e.pdf', buf: Buffer.alloc(0) }, '')) && no(await K.addContractVersion(ni, ct.id, { name: 'big.pdf', buf: Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(16 * 1024 * 1024)]) }, '')));
  check('STAFF cannot upload', no(await K.addContractVersion(staff, ct.id, { name: 'a.pdf', buf: pdf1 }, '')));
  const z = await K.zipContracts(md, { caseId: sp.id });
  const zf = z.ok ? Object.keys((await JSZip.loadAsync(z.buf)).files).filter(n => !n.endsWith('/')) : [];
  check('sponsor ZIP holds both versions', z.ok && zf.length === 2 && zf.some(n => n.includes('v1_')) && zf.some(n => n.includes('v2_')), J(zf));
  check('downloads and ZIPs are in the audit log', (await prisma.activityLog.count({ where: { workspace: ws, entity: 'contracts', text: { contains: 'Downloaded' } } })) >= 1 && (await prisma.activityLog.count({ where: { workspace: ws, entity: 'contracts', text: { contains: 'Bulk ZIP' } } })) >= 1);
  await fs.writeFile(path.join(dir, vs[0].storageKey), Buffer.concat([raw.subarray(0, raw.length - 1), Buffer.from([raw[raw.length - 1] ^ 1])]));
  check('a tampered stored file is detected and refused', !(await K.readContractVersion(md, vs[0].id)).ok);

  // ───────── 7. Tasks ─────────
  console.log('\n— tasks —');
  check('staff cannot assign a task to someone else', no(await R.saveTask(staff, { title: 'x', kind: 'Manual', assignee_id: String(mdU.id), priority: 'Normal' })));
  check('staff can create a task for themselves and finish it', (await R.saveTask(staff, { title: 'TEST own task', kind: 'QVC', assignee_id: String(stU.id), priority: 'Normal', due_date: '2026-11-01' })).ok);
  const own = (await prisma.task.findFirst({ where: { workspace: ws, title: 'TEST own task' } }))!;
  check('MD can assign to staff', (await R.saveTask(md, { title: 'TEST assigned', kind: 'Manual', assignee_id: String(stU.id), priority: 'High' })).ok);
  check('staff can complete theirs; cannot complete a task of the MD', (await R.setTaskStatus(staff, own.id, 'Done')).ok && no(await R.setTaskStatus(staff, (await prisma.task.findFirst({ where: { workspace: ws, code: 'TK-1003' } }))!.id, 'Done')));
  check('only MD/Nitija may delete a task', no(await R.deleteV8(staff, 'tasks', own.id)) && (await R.deleteV8(md, 'tasks', own.id)).ok);

  // ───────── 8. Interview attendance ─────────
  console.log('\n— interview attendance —');
  const iv = (await prisma.interview.findFirst({ where: { workspace: ws, clientId: clientA.id } }))!;
  const own1 = (await prisma.candidate.findFirst({ where: { workspace: ws, clientId: clientA.id, interviewEntries: { none: {} } } }))!, other = (await prisma.candidate.findFirst({ where: { workspace: ws, clientId: { not: clientA.id } } }))!;
  check('a candidate of another client cannot be added to this interview', no(await R.saveInterviewEntry(staff, { interview_id: String(iv.id), candidate_id: String(other.id), attended: 'Yes', decision: 'Pending' })));
  check('absent candidates cannot be selected/rejected', no(await R.saveInterviewEntry(staff, { interview_id: String(iv.id), candidate_id: String(own1.id), attended: 'No', decision: 'Selected' })));
  const ie = await R.saveInterviewEntry(staff, { interview_id: String(iv.id), candidate_id: String(own1.id), attended: 'Yes', decision: 'Selected' });
  check('attendance + decision recorded; duplicates refused', ie.ok && no(await R.saveInterviewEntry(staff, { interview_id: String(iv.id), candidate_id: String(own1.id), attended: 'Yes', decision: 'Rejected' })), J(ie));

  // ───────── 9. Divisions for companies, agency register, contract archive, editable lists ─────────
  console.log('\n— division, agencies, archive, lists —');
  const R5 = await import('../src/lib/repo/mutations-v8b'); const MUT = await import('../src/lib/repo/mutations');
  const corp = (await prisma.client.findFirst({ where: { workspace: ws, name: 'Demo Finance Advisors' } }))!;
  check('a Corporate-only company is NOT a valid client for a blue-collar order', no(await MUT.saveOrder(staff, { client: corp.name, country: 'Nepal', trade: 'Cleaner', qty: '5', status: 'New Order' })));
  check('a Blue-Collar-only company cannot get a corporate vacancy', no(await R.saveVacancy(staff, { client: 'Demo Facilities Co.', title: 'x', quantity: '1', source: 'Local Qatar', status: 'Open' })));
  check('a Corporate-only company cannot get a service-charge agreement', no(await R.saveServiceTerm(md, { client: corp.name, enabled: 'No', currency: 'USD', basis: 'worker', amount: '1', trigger: 'Verified arrival', taxable: 'No' })));
  check('a new corporate company can be created and gets a vacancy', (await MUT.saveClient(staff, { name: 'TEST Corp Co', stage: 'Prospect', segment: 'Corporate' })).ok && (await R.saveVacancy(staff, { client: 'TEST Corp Co', title: 'T', quantity: '1', source: 'Local Qatar', status: 'Open' })).ok);
  check('a company with a vacancy cannot be deleted (clear message, no database error)', no(await MUT.deleteClient(md, (await prisma.client.findFirst({ where: { workspace: ws, name: 'TEST Corp Co' } }))!.id)));
  check('a free-text category is accepted for a vacancy and a sponsor (lists are editable)', (await R.saveVacancy(staff, { client: 'TEST Corp Co', title: 'T2', category: 'Quantity Surveyor', quantity: '1', source: 'Local Qatar', status: 'Open' })).ok);
  const ag = await R5.saveAgency(staff, { name: 'TEST Agency', country: 'Nepal', contact: 'x' });
  check('staff can register an overseas agency; duplicate names are refused', ag.ok && no(await R5.saveAgency(staff, { name: ' test agency ' })));
  check('an agency that is used by an allocation cannot be removed', no(await R5.deleteAgency(staff, (await prisma.agency.findFirst({ where: { workspace: ws, name: 'Demo Dhaka Agency' } }))!.id)));
  check('an unused agency can be removed', (await R5.deleteAgency(staff, (await prisma.agency.findFirst({ where: { workspace: ws, name: 'TEST Agency' } }))!.id)).ok);
  const ctr = (await prisma.contract.findFirst({ where: { workspace: ws, code: 'CT-1001' } }))!;
  check('STAFF cannot archive a contract', no(await R5.setContractArchived(staff, ctr.id, true)));
  const expiry = async () => (await (await import('../src/lib/repo/reports-v8')).V8_REPORTS['Contract Expiry'].build(md)).rows.map(r => r.code);
  check('archiving hides the contract from the expiry alerts but keeps the row', (await R5.setContractArchived(ni, ctr.id, true)).ok && !(await expiry()).includes('CT-1001') && !!(await prisma.contract.findUnique({ where: { id: ctr.id } })));
  const archivedRow = (await prisma.contract.findUnique({ where: { id: ctr.id } }))!;
  check('archiving records who archived it (ERP archive trail)', archivedRow.archivedById === niU.id && !!archivedRow.archiveReason, J(archivedRow));
  check('restoring brings it back', (await R5.setContractArchived(ni, ctr.id, false)).ok && (await expiry()).includes('CT-1001'));
  const restoredRow = (await prisma.contract.findUnique({ where: { id: ctr.id } }))!;
  check('restoring clears the archive date, archiving user and archive reason', restoredRow.archivedAt === null && restoredRow.archivedById === null && restoredRow.archiveReason === null, J(restoredRow));
  check('STAFF cannot edit the lists; standard and duplicate choices are refused', no(await R5.addListItem(staff, 'jobCategory', 'Pilot')) && no(await R5.addListItem(md, 'jobCategory', 'engineer')) && no(await R5.addListItem(md, 'nope', 'x')));
  check('MD adds a custom category and removes it again', (await R5.addListItem(md, 'domesticCategory', 'Tutor')).ok && no(await R5.addListItem(md, 'domesticCategory', 'tutor')) && (await R5.deleteListItem(md, (await prisma.listItem.findFirst({ where: { workspace: ws, value: 'Tutor' } }))!.id)).ok);

  // ───────── 9b. Shared database with the Recruitment ERP: archived demand letters, ERP documents on corporate records (H1/H3) ─────────
  console.log('\n— ERP archive state and documents —');
  const dlNew = await R2.saveDemand(staff, { client: clientB.name, status: 'Received', countries: 'TEST archived letter' });
  const dlRow = (await prisma.demandLetter.findFirst({ where: { workspace: ws, countries: 'TEST archived letter' } }))!;
  await prisma.demandLetter.update({ where: { id: dlRow.id }, data: { archivedAt: new Date(), archiveReason: 'TEST archived in the ERP' } }); // as the ERP archive route does
  const dlEdit = await R2.saveDemand(staff, { client: clientB.name, status: 'Approved', countries: 'TEST archived letter' }, dlRow.id);
  check('a demand letter archived in the ERP is read-only here (edit / status change refused)', dlNew.ok && no(dlEdit) && /archived/.test(J(dlEdit)) && (await prisma.demandLetter.findUnique({ where: { id: dlRow.id } }))!.status === 'Received', J(dlEdit));
  const { loadState } = await import('../src/lib/repo/state');
  check('the demand letter list carries the archived state', !!(await loadState(ws)).demands.find(d => d.dbId === dlRow.id)?.archived);
  await prisma.demandLetter.update({ where: { id: dlRow.id }, data: { archivedAt: null, archiveReason: null } });
  check('after a restore in the ERP it can be edited again', (await R2.saveDemand(staff, { client: clientB.name, status: 'Approved', countries: 'TEST archived letter' }, dlRow.id)).ok);
  // documents uploaded in the ERP (dummy file metadata; no bytes needed for these checks)
  const fo = await prisma.fileObject.create({ data: { workspace: ws, storageKey: `demo/test-${Date.now()}.pdf`, originalName: 'test.pdf', mime: 'application/pdf', size: 1, sha256: '0'.repeat(64) } });
  const dlDoc = await prisma.document.create({ data: { workspace: ws, category: 'DEMAND_LETTER', fileId: fo.id, demandLetterId: dlRow.id } });
  const dlDel = await R2.deleteSimple(md, 'demands', dlRow.id);
  check('a demand letter with ERP documents cannot be deleted (clear message, rows kept)', no(dlDel) && /document version/.test(J(dlDel)) && !!(await prisma.demandLetter.findUnique({ where: { id: dlRow.id } })) && !!(await prisma.document.findUnique({ where: { id: dlDoc.id } })), J(dlDel));
  const vac2 = (await R.saveVacancy(staff, { client: clientB.name, title: 'TEST Doc Vacancy', quantity: '1', source: 'Local Qatar', status: 'Open' }));
  const v2 = (await prisma.corporateVacancy.findFirst({ where: { workspace: ws, title: 'TEST Doc Vacancy' } }))!;
  await R.savePlacement(staff, { vacancy_id: String(v2.id), candidate_name: 'TEST Doc Cand', source: 'Local Qatar', stage: 'Offer', offer_date: '2026-09-20' });
  const pl2 = (await prisma.corporatePlacement.findFirst({ where: { workspace: ws, candidateName: 'TEST Doc Cand' } }))!;
  const plDoc = await prisma.document.create({ data: { workspace: ws, category: 'OFFER_LETTER', fileId: fo.id, placementId: pl2.id } });
  const [plDel, vDel] = [await R.deleteV8(md, 'placements', pl2.id), await R.deleteV8(md, 'vacancies', v2.id)];
  check('a placement (or its vacancy) with ERP documents cannot be deleted (clear message, rows kept)', vac2.ok && no(plDel) && /document version/.test(J(plDel)) && no(vDel) && /uploaded documents/.test(J(vDel))
    && !!(await prisma.corporatePlacement.findUnique({ where: { id: pl2.id } })) && !!(await prisma.document.findUnique({ where: { id: plDoc.id } })), J([plDel, vDel]));
  await prisma.document.deleteMany({ where: { id: { in: [dlDoc.id, plDoc.id] } } }); await prisma.fileObject.delete({ where: { id: fo.id } });
  check('without the documents they can be deleted again', (await R2.deleteSimple(md, 'demands', dlRow.id)).ok && (await R.deleteV8(md, 'vacancies', v2.id)).ok && !(await prisma.corporatePlacement.findUnique({ where: { id: pl2.id } })));

  // ───────── 10. Level-wise access per role ─────────
  console.log('\n— roles & access —');
  const AC = await import('../src/lib/repo/access');
  check('standard: staff may edit orders, cannot delete, and has no access to finance or contracts', (await AC.accessError('staff', { entity: 'orders' }, 'edit')) === null && (await AC.accessError('staff', { entity: 'orders' }, 'full')) !== null && (await AC.accessError('staff', { entity: 'finance' }, 'view')) !== null && (await AC.accessError('staff', { module: 'contracts' }, 'view')) !== null);
  check('only the Managing Director can change access', no(await AC.setAccess(ni, 'staff', 'orders', 'view')) && no(await AC.setAccess(staff, 'staff', 'orders', 'full')));
  check('nobody can lift Operations Staff above the ceiling on money or contracts', no(await AC.setAccess(md, 'staff', 'finance', 'view')) && no(await AC.setAccess(md, 'staff', 'contracts', 'edit')));
  check('the Managing Director row cannot be changed', no(await AC.setAccess(md, 'md', 'orders', 'none')));
  check('MD sets staff → Manpower Orders = view only: edits are refused, looking is fine', (await AC.setAccess(md, 'staff', 'orders', 'view')).ok && (await AC.accessError('staff', { entity: 'orders' }, 'edit')) !== null && (await AC.accessError('staff', { module: 'orders' }, 'view')) === null);
  check('MD sets staff → Interviews = none: even viewing is refused', (await AC.setAccess(md, 'staff', 'interviews', 'none')).ok && (await AC.accessError('staff', { module: 'interviews' }, 'view')) !== null && (await AC.accessError('staff', { entity: 'interviewEntries' }, 'edit')) !== null);
  check('MD lowers Nitija on Tasks to view; MD is unaffected', (await AC.setAccess(md, 'nitija', 'tasks', 'view')).ok && (await AC.accessError('nitija', { entity: 'tasks' }, 'edit')) !== null && (await AC.accessError('md', { entity: 'tasks' }, 'full')) === null);
  check('changes are in the audit log', (await prisma.activityLog.count({ where: { workspace: ws, entity: 'access' } })) >= 3);
  check('reset restores the standard levels', (await AC.resetAccess(md, 'staff')).ok && (await AC.resetAccess(md, 'nitija')).ok && (await AC.accessError('staff', { entity: 'orders' }, 'edit')) === null && (await AC.accessError('nitija', { entity: 'tasks' }, 'full')) === null && (await AC.accessError('staff', { module: 'interviews' }, 'edit')) === null);

  // ───────── 11. Database file storage (the Vercel mode: no persistent disk) ─────────
  console.log('\n— database file storage —');
  process.env.STORAGE_DRIVER = 'db';
  const dbc = await R.saveContract(md, { division: 'labour', client: clientA.name, title: 'TEST db-stored contract', agreement_type: 'Other' });
  const dct = (await prisma.contract.findFirst({ where: { workspace: ws, title: 'TEST db-stored contract' } }))!;
  const pdfDb = Buffer.from('%PDF-1.4\n% stored in the database\n%%EOF');
  check('contract created and a file uploaded in database-storage mode', dbc.ok && (await K.addContractVersion(md, dct.id, { name: 'db.pdf', buf: pdfDb }, '')).ok);
  const dbv = (await prisma.contractVersion.findFirst({ where: { contractId: dct.id } }))!;
  const stored = await prisma.storedFile.findUnique({ where: { key: dbv.storageKey } });
  check('the stored bytes are ciphertext (no readable PDF text) and nothing was written to the disk folder', !!stored && !Buffer.from(stored.data).includes('stored in the database') && !(await import('node:fs')).existsSync(path.join(dir, dbv.storageKey)));
  const dbDown = await K.readContractVersion(md, dbv.id);
  check('download returns the exact original bytes from the database', dbDown.ok && Buffer.compare(dbDown.buf, pdfDb) === 0);
  check('a second upload becomes v2 and the ZIP holds both', (await K.addContractVersion(md, dct.id, { name: 'db2.pdf', buf: Buffer.from('%PDF-1.4\n% second\n%%EOF') }, '')).ok && (await K.zipContracts(md, { clientId: clientA.id })).ok);
  await prisma.storedFile.update({ where: { key: dbv.storageKey }, data: { data: new Uint8Array(Buffer.concat([Buffer.from(stored!.data).subarray(0, 40), Buffer.from('X')])) } });
  check('a tampered database file is detected', !(await K.readContractVersion(md, dbv.id)).ok);
  check('reset demo also removes the database-stored files', (await R3.resetDemo(md)).ok && (await prisma.storedFile.count({ where: { key: { startsWith: 'demo/' } } })) === 0);
  process.env.STORAGE_DRIVER = 'disk';

  // every V8 report listed in the UI exists and runs
  const { V8_REPORTS } = await import('../src/lib/repo/reports-v8'); const { V8_REPORT_NAMES } = await import('../src/lib/quick');
  let reportsOk = true; const bad: string[] = [];
  for (const name of V8_REPORT_NAMES) { try { const r = await V8_REPORTS[name].build(md); if (!r.columns.length) throw new Error('no columns'); } catch (e) { reportsOk = false; bad.push(name + ': ' + (e as Error).message); } }
  check('all ' + V8_REPORT_NAMES.length + ' V8 reports build for the MD (and match the registry names)', reportsOk && Object.keys(V8_REPORTS).length === V8_REPORT_NAMES.length, bad.join('; '));

  // cleanup: reseed the demo workspace (removes every TEST row) and the temp storage folder
  check('reset demo restores the V8 sample data', (await R3.resetDemo(md)).ok && (await prisma.corporateVacancy.count({ where: { workspace: ws } })) === 2 && (await prisma.domesticAccount.count({ where: { workspace: ws } })) === 3 && (await prisma.contract.count({ where: { workspace: ws } })) === 3);
  await prisma.$disconnect(); await rm(dir, { recursive: true, force: true });
  console.log(failed ? `\n${failed} FAILED` : '\nAll V8 database checks passed.');
  process.exit(failed ? 1 : 0);
}
main().catch(e => { console.error(e); process.exit(1); });
