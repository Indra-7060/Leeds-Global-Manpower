/**
 * Which finance entries the Next.js cashbook may still change (edit / delete).
 * The rules mirror the Recruitment ERP (server/src/routes/erp/finance.ts):
 *  • a CANCELLED entry is kept for the audit trail and is read-only;
 *  • a payment linked to an ERP agency order is managed only through the ERP agency-payment workflow
 *    (cancelling it there also updates the agency order's paid status);
 *  • a deposit with proposed or approved allocations cannot change underneath those allocations.
 * The same function drives the page (labels, hidden buttons) and the server mutations (refusals).
 * Totals, reports and exports are NOT affected here (client decisions A1 / A2 are still open).
 */
export const OPEN_ALLOCATION_STATUSES = ['Proposed', 'Approved'] as const;

export interface FinanceLockInput {
  status?: string | null;
  cancelReason?: string | null;
  agencyOrderId?: number | null;
  agencyOrderCode?: string | null;
  openAllocations?: number;
}
export interface FinanceLock { kind: 'cancelled' | 'agency' | 'allocated'; label: string; message: string }

export const isCancelledEntry = (e: { status?: string | null }) => e.status === 'CANCELLED';

export function financeLock(e: FinanceLockInput): FinanceLock | null {
  if (isCancelledEntry(e)) {
    return { kind: 'cancelled', label: 'Cancelled', message: `This entry is cancelled${e.cancelReason ? ` (reason: ${e.cancelReason})` : ''} and is kept read-only for the audit trail.` };
  }
  if (e.agencyOrderId != null) {
    const code = e.agencyOrderCode || `#${e.agencyOrderId}`;
    return { kind: 'agency', label: `Agency order ${code}`, message: `This payment belongs to agency order ${code}. It is managed in the Recruitment ERP (agency order → payments) and cannot be edited or deleted here.` };
  }
  const n = e.openAllocations ?? 0;
  if (n > 0) {
    return { kind: 'allocated', label: 'Allocated', message: `This deposit has ${n} proposed or approved allocation${n === 1 ? '' : 's'}, so it cannot be edited or deleted. A proposed allocation can be rejected by the Managing Director first.` };
  }
  return null;
}
