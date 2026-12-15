import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { hasFinance, isErpAdmin } from '../../lib/auth';
import { moduleClosed } from '../../lib/moduleAccess';
import { can } from '../../lib/roles';
import { parse, reqStr, optStr, optDate, optNum, reqDate, optId } from '../../lib/validate';
import { intId, paging, paged, sendCsv } from '../../lib/http';
import { dateOnly, iso, localDate } from '../../lib/dates';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { encryptText } from '../../lib/crypto';
import { C } from '../../../../src/lib/config';
import * as V from '../../../../src/lib/domain/v8';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { upload } from '../../services/files';
import { uploadDocumentVersion } from '../../services/documents';
import { archiveFilter, archivedByName } from '../../services/archive';
import {
  ACCOUNTS, DEFAULT_ACCOUNT, DOC_CATEGORIES, PAYMENT_CATEGORIES, REFUND_REASONS, REFUND_RULE, SPONSOR_TYPES, STATUSES,
  balanceOf, categoryList, deleteBlockers, guaranteeOf, isMoneyLog, nextStatus, publicCase, today,
} from '../../services/domestic';

/**
 * Domestic Workers — individual sponsor cases (Next.js /domestic, /domestic/payments, /domestic/warranty).
 * Rules mirror src/lib/repo/mutations-more.ts (saveDomestic, advanceStatus, deleteSimple) and src/lib/repo/mutations-v8.ts
 * (saveDomAccount, saveDomPayment, saveRefund, decideRefund, deleteV8). Money (fee agreement, payments, balances, refund
 * claims) is erp.finance only — stripped from responses and refused on input for everyone else. Payments are never deleted
 * here (client decision A2 pending). Refund decisions: Managing Director only (erp.refund.approve); nothing is paid automatically.
 */
const r = Router();
const ENTITY = 'domestic';
const NO_FINANCE = 'Fees, payments and refund claims are restricted to users with finance access.';
// money also needs "Sponsor Payments & Refunds" open for md / nitija / staff (G6 of the 2026-12-11 review)
const fin = (req: Request) => hasFinance(req.user) && !moduleClosed(req, 'domestic_payments');
const needFinance = (req: Request) => { if (!fin(req)) throw forbidden(NO_FINANCE); };
const changed = (id: number) => emitApp('ERP', 'domestic:changed', { id });
const money = (x: unknown) => Math.round(Number(x ?? 0) * 100) / 100;
const enumOf = (list: readonly string[], label: string) => z.string({ message: `${label} is required.` }).trim().refine((v) => list.includes(v), { message: `${label}: not an allowed value.` });
const fieldError = (field: string, message: string) => badRequest('Please correct the highlighted fields', { [field]: message });

async function loadCase(req: Request, id = intId(req.params.id)) {
  const c = await prisma.domesticCase.findFirst({ where: { id, workspace: req.ws } });
  if (!c) throw notFound('Sponsor case not found');
  return c;
}
/** An archived case cannot receive new work (status steps, payments, refund claims, documents) until it is restored. */
const assertActive = (c: { archivedAt: Date | null; code: string }) => {
  if (c.archivedAt) throw conflict(`${c.code} is archived. An administrator must restore it before new work can be added.`);
};

// ───────────── meta & summary ─────────────
r.get('/meta', async (req, res) => {
  res.json({
    statuses: STATUSES, sponsorTypes: SPONSOR_TYPES, categories: await categoryList(req.ws), countries: C.countries,
    docCategories: DOC_CATEGORIES, alertDays: C.warrantyAlertDays, guaranteeMonths: REFUND_RULE.totalMonths,
    ...(fin(req) ? {
      paymentDirections: ['Incoming', 'Outgoing'], paymentCategories: PAYMENT_CATEGORIES, accounts: ACCOUNTS, defaultAccount: DEFAULT_ACCOUNT,
      refundReasons: REFUND_REASONS, refundNeedsReview: C.v8.refundNeedsReview, refundStatuses: C.v8.refundStatuses, refundRule: REFUND_RULE,
    } : {}),
  });
});

/** Small counts for the dashboard (same cards as the Next.js page); money only with erp.finance. */
r.get('/summary', async (req, res) => {
  const t = today();
  const cases = await prisma.domesticCase.findMany({ where: { workspace: req.ws, archivedAt: null }, select: { id: true, status: true, handoverDate: true } });
  const idx = (s: string) => STATUSES.indexOf(s);
  const g = cases.filter((c) => c.handoverDate).map((c) => guaranteeOf(c.handoverDate, t).state);
  const out: Record<string, unknown> = {
    cases: cases.length, enquiries: cases.filter((c) => c.status === 'Customer Enquiry').length, // only cases still at the enquiry stage (no inflated stats)
    profilesShared: cases.filter((c) => idx(c.status) >= 1).length,
    visaCases: cases.filter((c) => c.status === 'Visa & Travel').length,
    handovers: cases.filter((c) => ['Arrival / Handover', 'Guarantee / Complaints'].includes(c.status)).length,
    guarantees: { active: g.filter((s) => s === 'Active').length, expiringSoon: g.filter((s) => s === 'Expiring soon').length, expired: g.filter((s) => s === 'Expired').length },
  };
  if (fin(req)) {
    const [withAcc, pending] = await Promise.all([
      prisma.domesticCase.findMany({ where: { workspace: req.ws, archivedAt: null, account: { isNot: null } }, select: { account: true, payments: { select: { direction: true, category: true, amount: true } } } }),
      prisma.refundClaim.count({ where: { workspace: req.ws, status: 'Pending review' } }),
    ]);
    const tot = withAcc.reduce((s, c) => { const b = balanceOf(c.account!.agreedFee, c.payments); return { fee: s.fee + Number(c.account!.agreedFee), received: s.received + b.received, balance: s.balance + b.balance }; }, { fee: 0, received: 0, balance: 0 });
    out.finance = { agreedFees: V.round2(tot.fee), received: V.round2(tot.received), balanceDue: V.round2(tot.balance), pendingRefunds: pending };
  }
  res.json(out);
});

// ───────────── sponsor cases: list ─────────────
const listQuery = z.object({
  q: optStr(100), status: optStr(40), category: optStr(40), sponsorType: optStr(30), origin: optStr(60), archived: optStr(1),
  sort: z.enum(['code', 'customer', 'status', 'handover', 'created']).optional(), dir: z.enum(['asc', 'desc']).optional(),
});
r.get('/', async (req, res) => {
  const q = parse(listQuery, req.query);
  const p = paging(req.query);
  const f = fin(req), t = today();
  const where: any = { workspace: req.ws, ...archiveFilter(q.archived), status: q.status || undefined, category: q.category || undefined, sponsorType: q.sponsorType || undefined, origin: q.origin || undefined };
  if (q.q) where.OR = ['code', 'customer', 'origin', 'category', 'mobile', 'nextAction', 'workerName', 'workerPassport'].map((k) => ({ [k]: { contains: q.q } }));
  const dir = q.dir ?? (q.sort && q.sort !== 'created' ? 'asc' : 'desc');
  const orderBy: any = { code: { code: dir }, customer: { customer: dir }, status: { status: dir }, handover: { handoverDate: dir }, created: { createdAt: dir } }[q.sort ?? 'created'];
  const include = f ? { account: true, payments: { select: { direction: true, category: true, amount: true } } } : undefined;
  const shape = (c: any) => {
    const { account, payments, ...rest } = c;
    return { ...publicCase(rest, t), ...(f ? { balance: account ? { agreedFee: Number(account.agreedFee), ...balanceOf(account.agreedFee, payments) } : null } : {}) };
  };
  if (req.query.format === 'csv') {
    const all = (await prisma.domesticCase.findMany({ where, include, orderBy: [orderBy, { id: 'desc' }], take: 20000 })).map(shape);
    return sendCsv(res, `domestic-sponsor-cases-${localDate()}.csv`, [
      ['Case', 'Sponsor', 'Sponsor type', 'Worker category', 'Nationality', 'Worker name', 'Worker passport', 'Mobile', 'QID', 'Status', 'Next action', 'Arrival', 'Handover', 'Guarantee ends', 'Guarantee', ...(f ? ['Agreed fee (QAR)', 'Received (QAR)', 'Balance due (QAR)'] : []), 'Archived'],
      ...all.map((c: any) => [c.code, c.customer, c.sponsorType, c.category, c.origin, c.workerName, c.workerPassport, c.mobile, c.qidMasked, c.status, c.nextAction, iso(c.arrivalDate), iso(c.handoverDate), c.guarantee.end, c.guarantee.state,
        ...(f ? (c.balance ? [c.balance.agreedFee, c.balance.received, c.balance.balance] : ['', '', '']) : []), c.archivedAt ? 'Yes' : '']),
    ]);
  }
  const [items, total] = await Promise.all([prisma.domesticCase.findMany({ where, include, orderBy: [orderBy, { id: 'desc' }], skip: p.skip, take: p.take }), prisma.domesticCase.count({ where })]);
  res.json(paged(items.map(shape), total, p));
});
/** Picker for forms (refund-claim case selector). Archived cases are not offered. */
r.get('/lookup', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 100);
  res.json(await prisma.domesticCase.findMany({ where: { workspace: req.ws, archivedAt: null, ...(q ? { OR: [{ code: { contains: q } }, { customer: { contains: q } }] } : {}) }, select: { id: true, code: true, customer: true }, orderBy: { code: 'desc' }, take: 30 }));
});

// ───────────── guarantee windows (Next.js /domestic/warranty, all users) ─────────────
r.get('/guarantees', async (req, res) => {
  const q = parse(z.object({ state: z.enum(['Active', 'Expiring soon', 'Expired']).optional(), q: optStr(100) }), req.query);
  const t = today();
  const where: any = { workspace: req.ws, archivedAt: null, handoverDate: { not: null } };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { customer: { contains: q.q } }, { workerName: { contains: q.q } }];
  const cases = await prisma.domesticCase.findMany({ where, select: { id: true, code: true, customer: true, workerName: true, status: true, handoverDate: true }, orderBy: [{ handoverDate: 'asc' }, { id: 'asc' }] });
  const rows = cases.map((c) => ({ ...c, guarantee: guaranteeOf(c.handoverDate, t) })).filter((c) => !q.state || c.guarantee.state === q.state);
  if (req.query.format === 'csv') return sendCsv(res, `domestic-guarantees-${localDate()}.csv`, [['Case', 'Sponsor', 'Worker', 'Handover', 'Guarantee ends', 'Days left', 'State'], ...rows.map((c) => [c.code, c.customer, c.workerName, c.guarantee.start, c.guarantee.end, c.guarantee.daysLeft ?? '', c.guarantee.state])]);
  res.json({ items: rows, alertDays: C.warrantyAlertDays, months: REFUND_RULE.totalMonths });
});

// ───────────── finance overviews (Next.js /domestic/payments; erp.finance) ─────────────
r.get('/balances', async (req, res) => {
  needFinance(req);
  const q = parse(z.object({ state: z.enum(['Balance due', 'Settled', 'No fee agreement']).optional(), q: optStr(100) }), req.query);
  const where: any = { workspace: req.ws, archivedAt: null };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { customer: { contains: q.q } }];
  const cases = await prisma.domesticCase.findMany({ where, include: { account: true, payments: { select: { direction: true, category: true, amount: true, date: true } } }, orderBy: { code: 'asc' } });
  const rows = cases.map((c) => {
    const b = c.account ? balanceOf(c.account.agreedFee, c.payments) : null;
    return { id: c.id, code: c.code, customer: c.customer, agreedFee: c.account ? Number(c.account.agreedFee) : null, govFees: c.account ? Number(c.account.govFees) : null, received: b?.received ?? null, refunded: b?.refunded ?? null, balance: b?.balance ?? null, overpaid: b?.overpaid ?? null,
      state: !b ? 'No fee agreement' : b.balance > 0 ? 'Balance due' : 'Settled', lastReceipt: c.payments.map((p) => iso(p.date)).sort().pop() ?? '' };
  }).filter((x) => !q.state || x.state === q.state);
  const totals = rows.reduce((s, x) => (x.agreedFee == null ? s : { fee: s.fee + x.agreedFee, received: s.received + (x.received ?? 0), balance: s.balance + (x.balance ?? 0) }), { fee: 0, received: 0, balance: 0 });
  if (req.query.format === 'csv') return sendCsv(res, `domestic-balances-${localDate()}.csv`, [['Case', 'Sponsor', 'Agreed fee (QAR)', 'Received (QAR)', 'Balance due (QAR)', 'Refunds paid (QAR)', 'Status', 'Last receipt'], ...rows.map((x) => [x.code, x.customer, x.agreedFee ?? '', x.received ?? '', x.balance ?? '', x.refunded ?? '', x.state, x.lastReceipt])]);
  res.json({ items: rows, totals: { fee: V.round2(totals.fee), received: V.round2(totals.received), balance: V.round2(totals.balance) } });
});
r.get('/payments', async (req, res) => {
  needFinance(req);
  const q = parse(z.object({ direction: z.enum(['Incoming', 'Outgoing']).optional(), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, domesticCaseId: { not: null }, direction: q.direction };
  if (q.q) where.OR = [{ receiptNo: { contains: q.q } }, { reference: { contains: q.q } }, { category: { contains: q.q } }, { domesticCase: { code: { contains: q.q } } }, { domesticCase: { customer: { contains: q.q } } }];
  const include = { domesticCase: { select: { id: true, code: true, customer: true } } };
  const orderBy = [{ date: 'desc' as const }, { id: 'desc' as const }];
  if (req.query.format === 'csv') {
    const all = await prisma.receivablePayment.findMany({ where, include, orderBy, take: 20000 });
    return sendCsv(res, `domestic-collections-${localDate()}.csv`, [['Date', 'Case', 'Sponsor', 'Direction', 'Type', 'Amount (QAR)', 'Account', 'Receipt', 'Reference', 'Remarks'], ...all.map((x) => [iso(x.date), x.domesticCase?.code, x.domesticCase?.customer, x.direction, x.category, Number(x.amount), x.account, x.receiptNo, x.reference, x.note])]);
  }
  const [items, total] = await Promise.all([prisma.receivablePayment.findMany({ where, include, orderBy, skip: p.skip, take: p.take }), prisma.receivablePayment.count({ where })]);
  res.json(paged(items, total, p));
});

// ───────────── refund claims (erp.finance; decision = Managing Director only) ─────────────
const refundBody = z.object({
  caseId: z.coerce.number({ message: 'Sponsor case is required.' }).int().positive('Sponsor case is required.'),
  monthsServed: z.coerce.number({ message: 'Completed months of service is required.' }).int('Completed months of service must be a whole number.').min(0, 'Completed months of service must be at least 0.'),
  reason: enumOf(REFUND_REASONS, 'Reason for return / claim'), evidence: reqStr(2000), feePaid: optNum(0), govFees: optNum(0),
});
const refundMonths = (m: number) => { if (m > REFUND_RULE.totalMonths) throw fieldError('monthsServed', `Enter 0–${REFUND_RULE.totalMonths} (the guarantee period is ${REFUND_RULE.totalMonths} months).`); };
/** Same inputs as Next.js saveRefund: fee paid defaults to the incoming payments so far, government fees to the fee agreement. */
async function refundFigures(db: any, caseId: number, x: { feePaid?: number | null; govFees?: number | null; monthsServed: number; reason: string }) {
  const [acct, pays] = await Promise.all([db.domesticAccount.findUnique({ where: { caseId } }), db.receivablePayment.findMany({ where: { domesticCaseId: caseId, direction: 'Incoming' } })]);
  const feePaid = x.feePaid ?? V.round2(pays.reduce((s: number, p: { amount: unknown }) => s + Number(p.amount), 0));
  const govFees = x.govFees ?? Number(acct?.govFees ?? 0);
  return { feePaid, govFees, est: V.refundEstimate({ fee: feePaid, govFees, monthsServed: x.monthsServed, reason: x.reason }) };
}
const refundInclude = { domesticCase: { select: { id: true, code: true, customer: true } } };
async function withNames<T extends { decidedById: number | null; requestedById: number | null }>(rows: T[]) {
  const ids = [...new Set(rows.flatMap((x) => [x.decidedById, x.requestedById]).filter((v): v is number => !!v))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }) : [];
  const nm = (id: number | null) => users.find((u) => u.id === id)?.name ?? null;
  return rows.map((x) => ({ ...x, decidedBy: nm(x.decidedById), requestedBy: nm(x.requestedById) }));
}

r.get('/refunds', async (req, res) => {
  needFinance(req);
  const q = parse(z.object({ status: z.enum(['Pending review', 'Approved', 'Rejected']).optional(), caseId: optId(), q: optStr(100) }), req.query);
  const where: any = { workspace: req.ws, status: q.status, caseId: q.caseId ?? undefined };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { domesticCase: { code: { contains: q.q } } }, { domesticCase: { customer: { contains: q.q } } }];
  const rows = await prisma.refundClaim.findMany({ where, include: refundInclude, orderBy: { code: 'desc' }, take: 2000 });
  if (req.query.format === 'csv') return sendCsv(res, `refund-claims-${localDate()}.csv`, [['Claim', 'Case', 'Sponsor', 'Months served', 'Reason', 'Fee paid (QAR)', 'Government fees (QAR)', 'Estimate (QAR)', 'Rule version', 'Status', 'Decided', 'Decision note'],
    ...rows.map((x) => [x.code, x.domesticCase.code, x.domesticCase.customer, x.monthsServed, x.reason, Number(x.feePaid), Number(x.govFees), x.estimate == null ? 'Review required' : Number(x.estimate), x.ruleVersion, x.status, iso(x.decidedAt), x.decisionNote])]);
  res.json({ items: await withNames(rows), canDecide: can(req.user.role, 'erp.refund.approve'), rule: REFUND_RULE });
});
/** Live estimate for the calculator / claim form: V.refundEstimate, with the case defaults when caseId is given. Nothing is written. */
r.post('/refunds/estimate', async (req, res) => {
  needFinance(req);
  const x = parse(z.object({ caseId: optId(), fee: optNum(0), govFees: optNum(0), monthsServed: z.coerce.number().int().min(0).max(REFUND_RULE.totalMonths).optional(), reason: optStr(60) }), req.body);
  if (x.caseId) {
    const c = await loadCase(req, x.caseId);
    const f = await refundFigures(prisma, c.id, { feePaid: x.fee, govFees: x.govFees, monthsServed: x.monthsServed ?? 0, reason: x.reason ?? '' });
    return res.json({ ...f.est, feePaid: f.feePaid, govFees: f.govFees });
  }
  res.json({ ...V.refundEstimate({ fee: x.fee ?? 0, govFees: x.govFees ?? 0, monthsServed: x.monthsServed ?? 0, reason: x.reason ?? '' }), feePaid: x.fee ?? 0, govFees: x.govFees ?? 0 });
});
r.post('/refunds', async (req, res) => {
  needFinance(req);
  const x = parse(refundBody, req.body);
  refundMonths(x.monthsServed);
  const c = await loadCase(req, x.caseId);
  assertActive(c);
  const claim = await prisma.$transaction(async (tx) => {
    const f = await refundFigures(tx, c.id, x);
    const code = await nextCode(tx, req.ws, 'refund', 'RF', (k) => tx.refundClaim.findUnique({ where: { workspace_code: { workspace: req.ws, code: k } } }), 1, 3);
    const row = await tx.refundClaim.create({ data: { workspace: req.ws, code, caseId: c.id, monthsServed: x.monthsServed, reason: x.reason, evidence: x.evidence, feePaid: f.feePaid, govFees: f.govFees, estimate: f.est.estimate, ruleVersion: REFUND_RULE.version, requestedById: req.user.id } });
    await audit(req, 'REFUND_CLAIM_CREATED', 'refunds', row.id, `Refund claim ${code} for ${c.code}: ${x.reason}, ${x.monthsServed} month(s), estimate ${f.est.estimate ?? 'review required'}`, { code, tx });
    return row;
  });
  changed(c.id);
  res.status(201).json(claim);
});
async function loadClaim(req: Request) {
  const x = await prisma.refundClaim.findFirst({ where: { id: intId(req.params.rid, 'claim id'), workspace: req.ws }, include: refundInclude });
  if (!x) throw notFound('Refund claim not found');
  return x;
}
r.put('/refunds/:rid', async (req, res) => {
  needFinance(req);
  const claim = await loadClaim(req);
  if (claim.status !== 'Pending review') throw conflict('A decided claim cannot be edited. Open a new claim if circumstances changed.');
  const x = parse(refundBody.extend({ caseId: refundBody.shape.caseId.optional() }), req.body);
  refundMonths(x.monthsServed);
  const c = await loadCase(req, x.caseId ?? claim.caseId);
  if (c.id !== claim.caseId) assertActive(c);
  const u = await prisma.$transaction(async (tx) => {
    const fresh = await tx.refundClaim.findUniqueOrThrow({ where: { id: claim.id } });
    if (fresh.status !== 'Pending review') throw conflict('A decided claim cannot be edited. Open a new claim if circumstances changed.');
    const f = await refundFigures(tx, c.id, x);
    const row = await tx.refundClaim.update({ where: { id: claim.id }, data: { caseId: c.id, monthsServed: x.monthsServed, reason: x.reason, evidence: x.evidence, feePaid: f.feePaid, govFees: f.govFees, estimate: f.est.estimate, ruleVersion: REFUND_RULE.version } });
    await audit(req, 'REFUND_CLAIM_UPDATED', 'refunds', claim.id, `Refund claim ${claim.code} updated`, { code: claim.code, tx });
    return row;
  });
  changed(c.id); if (c.id !== claim.caseId) changed(claim.caseId);
  res.json(u);
});
/** Next.js deleteV8('refunds'): finance users may remove a claim that is still pending; decided claims stay in the audit trail. */
r.delete('/refunds/:rid', async (req, res) => {
  needFinance(req);
  const claim = await loadClaim(req);
  if (claim.status !== 'Pending review') throw conflict('A decided refund claim is part of the audit trail and cannot be deleted.');
  await prisma.$transaction(async (tx) => {
    const fresh = await tx.refundClaim.findUniqueOrThrow({ where: { id: claim.id } });
    if (fresh.status !== 'Pending review') throw conflict('A decided refund claim is part of the audit trail and cannot be deleted.');
    await tx.refundClaim.delete({ where: { id: claim.id } });
    await audit(req, 'REFUND_CLAIM_DELETED', 'refunds', claim.id, `Refund claim ${claim.code} for ${claim.domesticCase.code} deleted while pending (estimate ${claim.estimate ?? 'review required'})`, { code: claim.code, tx });
  });
  changed(claim.caseId);
  res.json({ ok: true });
});
/** Records the decision only. Paying the sponsor is a separate, manual "Refund paid" entry — nothing is paid automatically. */
r.post('/refunds/:rid/decision', async (req, res) => {
  if (!can(req.user.role, 'erp.refund.approve')) throw forbidden('Only the Managing Director can approve or reject refunds.');
  const x = parse(z.object({ decision: z.enum(['Approved', 'Rejected'], { message: 'Choose Approved or Rejected.' }), note: z.string().optional() }), req.body);
  const note = (x.note ?? '').trim();
  if (!note) throw badRequest('A decision note is required.', { note: 'A decision note is required.' });
  const claim = await loadClaim(req);
  const u = await prisma.$transaction(async (tx) => {
    const fresh = await tx.refundClaim.findUniqueOrThrow({ where: { id: claim.id } });
    if (fresh.status !== 'Pending review') throw conflict(`Already ${fresh.status.toLowerCase()}.`);
    const row = await tx.refundClaim.update({ where: { id: claim.id }, data: { status: x.decision, decidedById: req.user.id, decidedAt: new Date(), decisionNote: note.slice(0, 500) } });
    await audit(req, x.decision === 'Approved' ? 'REFUND_APPROVED' : 'REFUND_REJECTED', 'refunds', claim.id, `Refund claim ${claim.code} ${x.decision.toLowerCase()} by the Managing Director — no payment made automatically`, { code: claim.code, tx });
    return row;
  });
  changed(claim.caseId);
  res.json(u);
});

// ───────────── sponsor cases: create / read / update ─────────────
const caseBody = z.object({
  sponsorType: enumOf(SPONSOR_TYPES, 'Sponsor type').optional(),
  customer: reqStr(191), qid: optStr(200), mobile: optStr(40), address: optStr(191),
  category: reqStr(40), origin: reqStr(60), status: enumOf(STATUSES, 'Status').optional(), nextAction: optStr(191),
  arrivalDate: optDate(), handoverDate: optDate(), handoverNote: optStr(191),
  workerName: optStr(160), workerPassport: optStr(30), notes: optStr(5000),
});
type CaseInput = Partial<z.infer<typeof caseBody>>;
/** Next.js saveDomestic: handover cannot precede arrival; a blank QID on edit keeps the stored (encrypted) value. */
function caseData(x: CaseInput, raw: Record<string, unknown>, before?: { arrivalDate: Date | null; handoverDate: Date | null }) {
  // A date sent as '' / null clears it; a date not sent keeps the stored one.
  const sent = (k: string) => Object.prototype.hasOwnProperty.call(raw ?? {}, k);
  const dateVal = (k: 'arrivalDate' | 'handoverDate') => (sent(k) ? x[k] || null : before ? iso(before[k]) || null : null);
  const arrival = dateVal('arrivalDate'), handover = dateVal('handoverDate');
  if (arrival && handover && handover < arrival) throw fieldError('handoverDate', 'Handover cannot be before arrival.');
  const qid = (x.qid ?? '').trim();
  const opt = (v: string | undefined) => (v === undefined ? undefined : v || null);
  const data: Record<string, unknown> = {
    sponsorType: x.sponsorType, customer: x.customer, mobile: x.mobile, address: x.address, category: x.category, origin: x.origin, status: x.status, nextAction: x.nextAction,
    arrivalDate: sent('arrivalDate') ? dateOnly(arrival) : undefined, handoverDate: sent('handoverDate') ? dateOnly(handover) : undefined, handoverNote: x.handoverNote,
    workerName: opt(x.workerName), workerPassport: opt(x.workerPassport), notes: opt(x.notes),
    ...(qid ? { qidCipher: encryptText(qid), qidLast: qid.slice(-4) } : {}),
  };
  return Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
}

r.post('/', async (req, res) => {
  const x = parse(caseBody, req.body);
  const data = caseData(x, req.body);
  const c = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, req.ws, 'domestic', 'DW', (k) => tx.domesticCase.findUnique({ where: { workspace_code: { workspace: req.ws, code: k } } }), 1, 3);
    const row = await tx.domesticCase.create({ data: { ...(data as any), workspace: req.ws, code, sponsorType: x.sponsorType ?? 'Qatari Citizen', status: x.status ?? 'Customer Enquiry', createdById: req.user.id, updatedAt: new Date() } });
    await audit(req, 'DOMESTIC_CREATED', ENTITY, row.id, `Domestic case ${code} opened`, { code, tx });
    return row;
  });
  changed(c.id);
  res.status(201).json(publicCase(c));
});

r.get('/:id', async (req, res) => {
  const f = fin(req), t = today();
  const c = await prisma.domesticCase.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: {
    documents: { orderBy: [{ category: 'asc' }, { version: 'desc' }], include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } },
    warrantyCases: { select: { id: true, code: true, status: true, issue: true } },
    ...(f ? { account: true, payments: { orderBy: [{ date: 'desc' }, { id: 'desc' }] }, refunds: { orderBy: { code: 'desc' } } } : {}),
  } });
  if (!c) throw notFound('Sponsor case not found');
  const { documents, account, payments, refunds, ...rest } = c as any;
  const userIds = [...new Set([c.createdById, ...documents.map((d: any) => d.uploadedById)].filter(Boolean))] as number[];
  const users = userIds.length ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }) : [];
  const nm = (id: number | null) => users.find((u) => u.id === id)?.name ?? null;
  const b = await deleteBlockers(c.id);
  res.json({
    ...publicCase(rest, t), createdBy: nm(c.createdById), archivedBy: await archivedByName(c),
    documents: documents.map((d: any) => ({ ...d, uploadedBy: nm(d.uploadedById) })),
    // what stops a hard delete (money counts only for finance users)
    links: { contracts: b.contracts, warrantyCases: b.warrantyCases, documents: b.documents, money: b.account + b.payments + b.refunds > 0 },
    ...(f ? { account, payments, refunds: await withNames(refunds), balance: account ? balanceOf(account.agreedFee, payments) : null } : {}),
  });
});

r.put('/:id', async (req, res) => {
  const c = await loadCase(req);
  const x = parse(caseBody.partial(), req.body);
  if (c.archivedAt && x.status && x.status !== c.status) assertActive(c); // details may be corrected, the workflow stays frozen
  const data = caseData(x, req.body, c);
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.domesticCase.update({ where: { id: c.id }, data: { ...(data as any), updatedAt: new Date() } });
    const extra = [x.status && x.status !== c.status ? `status ${c.status} → ${x.status}` : '', (x.qid ?? '').trim() ? 'QID replaced' : ''].filter(Boolean).join(', ');
    await audit(req, 'DOMESTIC_UPDATED', ENTITY, c.id, `Domestic case ${c.code} updated${extra ? ` (${extra})` : ''}`, { code: c.code, tx });
    return row;
  });
  changed(c.id);
  res.json(publicCase(u));
});

/** Next.js advanceStatus('domestic'): one step along C.domesticStatuses. */
r.post('/:id/advance', async (req, res) => {
  const c = await loadCase(req);
  assertActive(c);
  const u = await prisma.$transaction(async (tx) => {
    const fresh = await tx.domesticCase.findUniqueOrThrow({ where: { id: c.id } });
    const next = nextStatus(fresh.status);
    if (!next) throw conflict('Already at the last step.');
    const row = await tx.domesticCase.update({ where: { id: c.id }, data: { status: next, updatedAt: new Date() } });
    await audit(req, 'DOMESTIC_STATUS', ENTITY, c.id, `${c.code}: ${fresh.status} → ${next}`, { code: c.code, tx });
    return row;
  });
  changed(c.id);
  res.json(publicCase(u));
});

// ───────────── archive / restore / delete (administrators) ─────────────
r.post('/:id/archive', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can archive a sponsor case');
  const c = await loadCase(req);
  if (c.archivedAt) throw conflict('This sponsor case is already archived');
  const { reason } = parse(z.object({ reason: reqStr(190) }), req.body);
  const pending = await prisma.refundClaim.count({ where: { caseId: c.id, status: 'Pending review' } });
  if (pending) throw conflict(`${c.code} cannot be archived yet: ${pending} refund claim(s) waiting for the Managing Director’s decision.`, { blockers: [`${pending} refund claim(s) waiting for a decision`] });
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.domesticCase.update({ where: { id: c.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason, updatedAt: new Date() } });
    await audit(req, 'DOMESTIC_ARCHIVED', ENTITY, c.id, `Domestic case ${c.code} archived: ${reason}`, { code: c.code, tx });
    return row;
  });
  changed(c.id);
  res.json(publicCase(u));
});
r.post('/:id/restore', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can restore a sponsor case');
  const c = await loadCase(req);
  if (!c.archivedAt) throw conflict('This sponsor case is not archived');
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.domesticCase.update({ where: { id: c.id }, data: { archivedAt: null, archivedById: null, archiveReason: null, updatedAt: new Date() } });
    await audit(req, 'DOMESTIC_RESTORED', ENTITY, c.id, `Domestic case ${c.code} restored from the archive (was archived: ${c.archiveReason ?? ''})`, { code: c.code, tx });
    return row;
  });
  changed(c.id);
  res.json(publicCase(u));
});
/** Next.js deleteSimple('domestic'): never cascade-delete money or contract records; the ERP also keeps documents and warranty links. */
r.delete('/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete a sponsor case');
  const c = await loadCase(req);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM domestic_cases WHERE id = ${c.id} FOR UPDATE`;
    const b = await deleteBlockers(c.id, tx);
    if (b.account + b.payments + b.refunds + b.contracts) throw conflict('This sponsor case has a fee agreement, payments, refund claims or contracts. Archive it instead.');
    if (b.documents || b.warrantyCases) throw conflict(`This sponsor case has ${[b.documents && `${b.documents} document(s)`, b.warrantyCases && `${b.warrantyCases} warranty case(s)`].filter(Boolean).join(' and ')} linked. Archive it instead.`);
    await tx.domesticCase.delete({ where: { id: c.id } });
    await audit(req, 'DOMESTIC_DELETED', ENTITY, c.id, `Domestic case ${c.code} deleted`, { code: c.code, tx });
  });
  changed(c.id);
  res.json({ ok: true });
});

// ───────────── fee agreement & payments (erp.finance) ─────────────
r.put('/:id/account', async (req, res) => {
  needFinance(req);
  const c = await loadCase(req);
  const raw = req.body?.agreedFee;
  if (raw === undefined || raw === null || raw === '') throw fieldError('agreedFee', 'Agreed recruitment fee (QAR) is required.');
  const x = parse(z.object({ agreedFee: z.coerce.number({ message: 'Agreed recruitment fee must be a number.' }).min(0, 'Agreed recruitment fee must be at least 0.'), govFees: optNum(0), notes: optStr(191) }), req.body);
  const data = { agreedFee: money(x.agreedFee), govFees: money(x.govFees ?? 0), notes: x.notes ?? '' };
  const acc = await prisma.$transaction(async (tx) => {
    const row = await tx.domesticAccount.upsert({ where: { caseId: c.id }, create: { ...data, workspace: req.ws, caseId: c.id }, update: data });
    await audit(req, 'DOMESTIC_FEE_AGREEMENT', ENTITY, c.id, `Fee agreement for ${c.code}: QAR ${data.agreedFee} (government fees ${data.govFees})`, { code: c.code, tx });
    return row;
  });
  changed(c.id);
  res.json(acc);
});

const paymentBody = z.object({
  direction: z.enum(['Incoming', 'Outgoing'], { message: 'Direction: not an allowed value.' }).default('Incoming'),
  category: enumOf(PAYMENT_CATEGORIES, 'Payment type').default('Advance'),
  date: reqDate(), amount: z.coerce.number({ message: 'Amount (QAR) must be a number.' }).min(0.01, 'Amount (QAR) must be at least 0.01.'),
  account: enumOf(ACCOUNTS, 'Account').default(DEFAULT_ACCOUNT), reference: optStr(191), note: optStr(191),
});
/** Next.js saveDomPayment rules: Outgoing only as "Refund paid"; "Refund paid" only Outgoing; Incoming needs a fee agreement. */
async function checkPayment(db: any, caseId: number, x: z.infer<typeof paymentBody>, excludeId?: number) {
  if (x.direction === 'Outgoing' && x.category !== 'Refund paid') throw fieldError('category', 'Outgoing payments are for refunds — choose “Refund paid”.');
  if (x.direction === 'Incoming' && x.category === 'Refund paid') throw fieldError('category', '“Refund paid” must be an Outgoing payment.');
  if (x.category === 'Refund paid') {
    // A sponsor refund is paid only after the Managing Director has approved a refund claim on this case,
    // and never beyond the approved estimates (when every approved claim has one).
    const approved = await db.refundClaim.findMany({ where: { caseId, status: 'Approved' }, select: { estimate: true } });
    if (!approved.length) throw conflict('A refund can only be recorded after the Managing Director approves a refund claim for this case.', { category: 'No approved refund claim' });
    if (approved.every((a: any) => a.estimate != null)) {
      const limit = approved.reduce((t: number, a: any) => t + Number(a.estimate), 0);
      const paid = await db.receivablePayment.aggregate({ where: { domesticCaseId: caseId, category: 'Refund paid', ...(excludeId ? { id: { not: excludeId } } : {}) }, _sum: { amount: true } });
      const already = Number(paid._sum.amount ?? 0);
      if (already + x.amount > limit + 0.001) throw fieldError('amount', `Refunds paid would exceed the approved amount (QAR ${limit.toFixed(2)}; already paid QAR ${already.toFixed(2)}).`);
    }
  }
  const acct = await db.domesticAccount.findUnique({ where: { caseId } });
  if (x.direction === 'Incoming' && !acct) throw conflict('Record the sponsor’s fee agreement first so the balance can be calculated.', { caseId: 'No fee agreement' });
}
r.post('/:id/payments', async (req, res) => {
  needFinance(req);
  const c = await loadCase(req);
  assertActive(c);
  const x = parse(paymentBody, req.body);
  const pay = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM domestic_cases WHERE id = ${c.id} FOR UPDATE`; // one payment at a time per case: the refund limit holds with simultaneous saves
    await checkPayment(tx, c.id, x);
    const receiptNo = x.direction === 'Incoming' ? await nextCode(tx, req.ws, 'receipt', 'RC', (k) => tx.receivablePayment.findFirst({ where: { workspace: req.ws, receiptNo: k } })) : '';
    const amount = money(x.amount);
    const row = await tx.receivablePayment.create({ data: { workspace: req.ws, domesticCaseId: c.id, direction: x.direction, category: x.category, date: dateOnly(x.date)!, amount, currency: 'QAR', account: x.account, reference: x.reference ?? '', note: x.note ?? '', receiptNo, createdById: req.user.id } });
    await audit(req, 'DOMESTIC_PAYMENT_ADDED', ENTITY, c.id, `${x.direction} QAR ${amount} ${x.category} on ${c.code}${receiptNo ? ' — receipt ' + receiptNo : ''}`, { code: c.code, tx });
    return row;
  });
  changed(c.id);
  res.status(201).json(pay);
});
/** Correction of a recorded payment (Next.js allows editing; the receipt number is kept). There is no delete (A2 pending). */
r.put('/:id/payments/:pid', async (req, res) => {
  needFinance(req);
  const c = await loadCase(req);
  const p = await prisma.receivablePayment.findFirst({ where: { id: intId(req.params.pid, 'payment id'), workspace: req.ws, domesticCaseId: c.id } });
  if (!p) throw notFound('Payment not found');
  assertActive(c); // an archived case's money record is frozen, like new payments (restore the case first)
  const x = parse(paymentBody, req.body);
  const u = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM domestic_cases WHERE id = ${c.id} FOR UPDATE`;
    await checkPayment(tx, c.id, x, p.id);
    const amount = money(x.amount);
    // a correction that turns it into an Incoming payment gets a receipt number (the existing number is always kept)
    const receiptNo = x.direction === 'Incoming' && !p.receiptNo ? await nextCode(tx, req.ws, 'receipt', 'RC', (k) => tx.receivablePayment.findFirst({ where: { workspace: req.ws, receiptNo: k } })) : undefined;
    const row = await tx.receivablePayment.update({ where: { id: p.id }, data: { ...(receiptNo ? { receiptNo } : {}), direction: x.direction, category: x.category, date: dateOnly(x.date)!, amount, account: x.account, reference: x.reference ?? '', note: x.note ?? '' } });
    const was = `${p.direction} QAR ${Number(p.amount)} ${p.category} ${iso(p.date)}`, now = `${x.direction} QAR ${amount} ${x.category} ${x.date}`;
    await audit(req, 'DOMESTIC_PAYMENT_CORRECTED', ENTITY, c.id, `Payment ${p.receiptNo || '#' + p.id} on ${c.code} corrected${was !== now ? ` (${was} → ${now})` : ''}`, { code: c.code, tx });
    return row;
  });
  changed(c.id);
  res.json(u);
});

// ───────────── documents (versioned; owner = the sponsor case) ─────────────
r.post('/:id/documents', upload.single('file'), async (req, res) => {
  const c = await loadCase(req);
  assertActive(c);
  const x = parse(z.object({ category: z.enum(DOC_CATEGORIES.map(([k]) => k) as [string, ...string[]], { message: 'Choose the document type' }), title: optStr(190), note: optStr(190) }), req.body);
  if (!req.file) throw fieldError('file', 'Choose a file');
  const { doc } = await uploadDocumentVersion(req.ws, req.user.id, { domesticCaseId: c.id }, x.category, req.file, { title: x.title, note: x.note });
  await audit(req, 'DOCUMENT_UPLOADED', ENTITY, c.id, `${DOC_CATEGORIES.find(([k]) => k === x.category)![1]} v${doc.version} uploaded for ${c.code}`, { code: c.code });
  changed(c.id);
  res.status(201).json(doc);
});

// ───────────── history (activity_log: this case + its refund claims) ─────────────
r.get('/:id/history', async (req, res) => {
  const c = await loadCase(req);
  const f = fin(req);
  const claimCodes = f ? (await prisma.refundClaim.findMany({ where: { caseId: c.id }, select: { code: true } })).map((x) => x.code) : [];
  const rows = await prisma.activityLog.findMany({
    where: { workspace: req.ws, OR: [{ entity: ENTITY, entityId: String(c.id) }, { entity: ENTITY, entityId: '', recordCode: c.code }, ...(claimCodes.length ? [{ entity: 'refunds', recordCode: { in: claimCodes } }] : [])] },
    orderBy: { at: 'desc' }, take: 500, select: { id: true, at: true, action: true, entity: true, text: true, app: true, user: { select: { name: true } } },
  });
  res.json(rows.filter((l) => f || !isMoneyLog(l)));
});

export default r;
