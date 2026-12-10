import { C } from '../../../src/lib/config';
import { warrantyExpiry } from '../../../src/lib/domain/rules';
import { diffDays } from '../../../src/lib/util';
import { localDate, iso } from '../lib/dates';

/**
 * Warranty / replacement cases — rules taken from the Next.js app, nothing added:
 *  • expiry: `warrantyExpiry()` (src/lib/domain/rules.ts) — Labour = start + C.warrantyMonths.Labour (3, "illustrative", OQ-8)
 *    when no expiry is typed; Domestic has NO automatic period (C.warrantyMonths.Domestic = null → entered manually).
 *  • expiry ≥ start (src/lib/repo/mutations-more.ts saveWarranty).
 *  • status list and "next step": C.warrantyStatuses / advanceStatus('warranties') — client question W4.
 *  • expiry badge / alerts: Expired, or ≤ C.warrantyAlertDays (30, ASSUMPTION OQ-21) days left, only while the case is not Closed
 *    (src/app/(app)/warranty/page.tsx, src/lib/domain/alerts.ts).
 * Replacement candidate, claim type, complaint / resolution dates are recorded facts only — no warranty-period, eligibility,
 * replacement-cost or "who pays" rule is implied (client questions W1 / W2).
 */
export const WARRANTY_DIVISIONS = C.warrantyDivisions as readonly string[];
export const WARRANTY_STATUSES = C.warrantyStatuses as readonly string[];
export const WARRANTY_ALERT_DAYS = C.warrantyAlertDays;
export const CLOSED = 'Closed';
/** Claim types listed in ERP_Analysis_And_Documentation/MODULE_WISE_WORKFLOW.md §B step 8 and DATA_DICTIONARY.md (Domestic — Warranty). */
export const CLAIM_TYPES = ['Replacement', 'Refund', 'Other'] as const;
/** V4 attachment type "Warranty Claim" (V4 HTML L134) + Other. */
export const WARRANTY_DOC_CATEGORIES = ['WARRANTY_CLAIM', 'OTHER'] as const;
/** Displayed process of the Next.js warranty page (Flow panel). */
export const WARRANTY_FLOW = ['Client Complaint', 'Check Agreement & Dates', 'Record Evidence', 'Return / Replacement Decision', 'Coordinate Agency', 'Close Case'];
/** Wording of the Next.js page notice / form help (kept verbatim in meaning). */
export const WARRANTY_NOTICE = 'Labour: illustrative 3-month contractual warranty — the expiry is filled automatically from the start date and can be overwritten. Domestic: legal guarantee/refund rules must be verified against current Qatar requirements, so no period is assumed; enter the expiry manually.';
export const EXPIRY_HELP = 'Labour: filled automatically as start + 3 months if left blank (illustrative, OQ-8). Domestic: enter manually after legal check.';

/** Expiry as saved by Next.js: the typed expiry, else Labour start + months, else none. */
export const computeExpiry = (division: string, start: string, expiry: string) => warrantyExpiry(division, start || '', expiry || '');

/** Next status in the workflow (case-insensitive match like advanceStatus), or null at the last step / unknown status. */
export function nextStatus(current: string): string | null {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const i = WARRANTY_STATUSES.findIndex((x) => n(x) === n(current));
  return i < 0 || i >= WARRANTY_STATUSES.length - 1 ? null : WARRANTY_STATUSES[i + 1];
}

/** Expiry badge exactly like the Next.js list: only for cases that are not Closed and have an expiry. */
export function expiryInfo(w: { status: string; warrantyExpiry: Date | null }, todayStr = localDate()) {
  if (!w.warrantyExpiry || w.status === CLOSED) return { daysLeft: null as number | null, state: null as null | 'expired' | 'soon' };
  const left = diffDays(todayStr, iso(w.warrantyExpiry));
  return { daysLeft: left, state: left < 0 ? 'expired' as const : left <= WARRANTY_ALERT_DAYS ? 'soon' as const : null };
}
