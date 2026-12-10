import { prisma, type Tx } from '../db';
import { iso, localDate } from '../lib/dates';
import { mask } from '../lib/crypto';
import { C } from '../../../src/lib/config';
import * as V from '../../../src/lib/domain/v8';

/**
 * Domestic Workers (sponsor cases) – helpers shared by routes/erp/domestic.ts.
 * Every rule comes from the Next.js V8 implementation (src/lib/domain/v8.ts, src/lib/config.ts, src/lib/repo/mutations-*.ts);
 * nothing here adds a business rule of its own.
 */
export const STATUSES = C.domesticStatuses as readonly string[];
export const SPONSOR_TYPES = C.v8.sponsorTypes as readonly string[];
export const PAYMENT_CATEGORIES = C.v8.domesticPaymentCategories as readonly string[];
export const ACCOUNTS = C.financeAccounts as readonly string[];
export const DEFAULT_ACCOUNT = C.financeDefaultAccount.domestic;
export const REFUND_REASONS = C.v8.refundReasons as readonly string[];
export const REFUND_RULE = C.v8.refundRule;
/** Sponsor document types – the domestic-relevant entries of the V4 attachment-type list (V4 `attachmentTypes`). */
export const DOC_CATEGORIES: [string, string][] = [
  ['DOMESTIC_CONTRACT', 'Domestic contract'], ['PASSPORT', 'Passport'], ['PHOTO', 'Photo'], ['MEDICAL_QVC', 'Medical / QVC'],
  ['VISA', 'Visa'], ['TICKET', 'Ticket'], ['WARRANTY_CLAIM', 'Warranty claim'], ['OTHER', 'Other'],
];

/** Same texts / log formats as Next.js; used to keep money lines out of the history for users without finance access. */
export const MONEY_ACTIONS = ['DOMESTIC_FEE_AGREEMENT', 'DOMESTIC_PAYMENT_ADDED', 'DOMESTIC_PAYMENT_CORRECTED'];
const NEXT_MONEY_TEXT = /^(Fee agreement for |Incoming QAR |Outgoing QAR |Payment )/;
export const isMoneyLog = (l: { action: string; text: string }) => MONEY_ACTIONS.includes(l.action) || (!l.action && NEXT_MONEY_TEXT.test(l.text));

const n = (x: unknown) => Number(x ?? 0);
export const today = () => localDate();

/** V.domesticBalance on database rows (Decimal amounts). */
export function balanceOf(agreedFee: unknown, payments: { direction: string; category: string; amount: unknown }[]) {
  return V.domesticBalance(n(agreedFee), payments.map((p) => ({ direction: p.direction, category: p.category, amount: n(p.amount) })));
}
/** V.warrantyWindow – nine months from handover (ASSUMPTION V8-Q3), "Expiring soon" within C.warrantyAlertDays. */
export const guaranteeOf = (handoverDate: Date | null, t = today()) => V.warrantyWindow(iso(handoverDate), t);

export const nextStatus = (status: string) => {
  const i = STATUSES.indexOf(status);
  return i >= 0 && i < STATUSES.length - 1 ? STATUSES[i + 1] : null;
};

/** Public shape of a case: the QID cipher never leaves the server – only the masked last characters. */
export function publicCase<T extends { qidCipher?: string | null; qidLast: string; handoverDate: Date | null; status: string }>(c: T, t = today()) {
  const { qidCipher: _q, ...rest } = c;
  return { ...rest, qidMasked: mask(c.qidLast), hasQid: !!c.qidLast, guarantee: guaranteeOf(c.handoverDate, t), nextStatus: nextStatus(c.status) };
}

/** Domestic worker categories: the V8 list plus any added under Settings → Editable lists (ListItem kind domesticCategory). */
export async function categoryList(ws: string) {
  const extra = await prisma.listItem.findMany({ where: { workspace: ws, kind: 'domesticCategory' }, orderBy: { value: 'asc' } });
  const seen = new Set<string>();
  return [...C.v8.domesticCategories, ...extra.map((i) => i.value)].filter((x) => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
}

/** Records that stop a hard delete: Next.js refuses fee agreement / payments / refund claims / contracts; the ERP adds documents and warranty links. */
export async function deleteBlockers(id: number, db: Tx | typeof prisma = prisma) {
  const [acc, pay, ref, con, docs, war] = await Promise.all([
    db.domesticAccount.count({ where: { caseId: id } }), db.receivablePayment.count({ where: { domesticCaseId: id } }),
    db.refundClaim.count({ where: { caseId: id } }), db.contract.count({ where: { domesticCaseId: id } }),
    db.document.count({ where: { domesticCaseId: id } }), db.warrantyCase.count({ where: { domesticCaseId: id } }),
  ]);
  return { account: acc, payments: pay, refunds: ref, contracts: con, documents: docs, warrantyCases: war };
}
