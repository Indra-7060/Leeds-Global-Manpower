import { prisma, type Tx } from '../db';
import { iso, localDate } from '../lib/dates';
import { norm } from '../lib/http';
import { C } from '../../../src/lib/config';
import * as V from '../../../src/lib/domain/v8';

/**
 * Corporate placements – shared helpers for the Express routes (routes/erp/corporate.ts).
 * All business rules come from the Next.js V8 implementation: C.v8 lists (src/lib/config.ts) and the pure functions in
 * src/lib/domain/v8.ts (placementFeeAmount, placementFeeSummary). Nothing here decides a fee rule of its own.
 */
export const n = (v: unknown) => Number(v ?? 0);

/** Placement document types (taken from the V4 attachment-type list that applies to a corporate placement). */
export const PLACEMENT_DOC_CATEGORIES = ['CORPORATE_CONTRACT', 'CV', 'PASSPORT', 'OFFER_LETTER', 'QUOTATION', 'OTHER'];
/** Fee statuses exactly as produced by V.placementFeeSummary (Next.js fees page filter list). */
export const FEE_STATUSES = ['Awaiting joining', 'Not yet due', 'Due today', 'Overdue', 'Partial', 'Partial — overdue', 'Paid', 'Credited in full'];
export const OVERDUE_STATUSES = ['Overdue', 'Partial — overdue'];

type FeeRow = { feeAmount: unknown; creditNote: unknown; dueMonths: number; invoiceDate: Date | null; payments: { direction: string; amount: unknown }[] };
/** Incoming receipts only (same as Next.js `paid()` / fees page). */
export const paidOf = (payments: { direction: string; amount: unknown }[]) => V.round2(payments.filter((p) => p.direction === 'Incoming').reduce((s, p) => s + n(p.amount), 0));
/** V.placementFeeSummary for a fee row and its placement's confirmed joining date. */
export function feeSummary(f: FeeRow, joiningDate: Date | null, today = localDate()) {
  return V.placementFeeSummary({ feeAmount: n(f.feeAmount), creditNote: n(f.creditNote), joining: iso(joiningDate), dueMonths: f.dueMonths, invoiceDate: iso(f.invoiceDate), paid: paidOf(f.payments), today });
}

/** Activity-log rows that carry money (fee set/changed, receipts) – hidden from users without erp.finance. */
export const MONEY_ACTIONS = ['PLACEMENT_FEE_SET', 'PLACEMENT_FEE_DELETED', 'PLACEMENT_RECEIPT_ADDED'];
const NEXT_MONEY_TEXT = /^(Placement fee for |Received QAR )/; // Next.js savePlacementFee / savePlacementPayment log texts

/** History of one vacancy / placement: rows written here (entityId) and by the Next.js app (recordCode), newest first. */
export async function history(ws: string, entity: 'vacancies' | 'placements', id: number, code: string, finance: boolean) {
  const rows = await prisma.activityLog.findMany({
    where: { workspace: ws, entity, OR: [{ entityId: String(id), app: { not: '' } }, { recordCode: code }] },
    orderBy: { at: 'desc' }, take: 200, select: { id: true, at: true, action: true, text: true, app: true, user: { select: { name: true } } },
  });
  return finance ? rows : rows.filter((r) => !MONEY_ACTIONS.includes(r.action) && !NEXT_MONEY_TEXT.test(r.text));
}

/** Job categories: the V8 base list plus the editable list items (Next.js lookups-v8 `jobCategories`). */
export async function jobCategories(ws: string) {
  const items = await prisma.listItem.findMany({ where: { workspace: ws, kind: 'jobCategory' }, orderBy: { value: 'asc' }, select: { value: true } });
  const seen = new Set<string>();
  return [...C.v8.jobCategories, ...items.map((i) => i.value)].filter((x) => x && !seen.has(norm(x)) && seen.add(norm(x)));
}

/** Row lock so two receipts at the same moment cannot both pass the "amount ≤ outstanding" check. */
export const lockFee = (tx: Tx, id: number) => tx.$queryRaw`SELECT id FROM placement_fees WHERE id = ${id} FOR UPDATE`;
