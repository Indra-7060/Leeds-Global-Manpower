import { C } from '../../../src/lib/config';
import { inSet } from '../../../src/lib/domain/lifecycle';
import { norm } from '../../../src/lib/util';
import { addDaysStr, iso, localDate } from '../lib/dates';

/**
 * Tickets & arrival (air tickets, flights and arrivals — not support tickets).
 * Rules mirrored from the Next.js app:
 *  • TRAVEL_STAGES — src/lib/repo/mutations-more.ts:11 (also src/lib/lookups.ts:6): a candidate may have a travel record from Visa Printed onward.
 *  • C.ticketSteps / C.ticketBy — src/lib/config.ts:92-93; stepRank — src/lib/domain/metrics.ts:10.
 *  • Alerts — src/lib/domain/alerts.ts:15-18 (evaluated for the "Flight Pending" stage set, C.stageSets, config.ts:53).
 *  • V4 dashboard alert (V4 html L311): flight departing within 14 days with no arrival recorded.
 */
export const TRAVEL_STAGES = ['Visa Printed', 'Deployment Ready', 'Arrived', 'Joined', 'Warranty'];
export const TICKET_STEPS = C.ticketSteps as readonly string[];
export const TICKET_BY = C.ticketBy as readonly string[];
/** V4: "flights departing within 14 days with no arrival". */
export const DEPARTURE_ALERT_DAYS = 14;

export const stepRank = (step: string | null | undefined) => Math.max(0, TICKET_STEPS.indexOf(step ?? ''));
/** Next.js select validation: case/spacing-insensitive match against the allowed list, returns the canonical value. */
export const canonicalStep = (v: string) => TICKET_STEPS.find((s) => norm(s) === norm(v));
export const canonicalTicketBy = (v: string) => TICKET_BY.find((s) => norm(s) === norm(v));
export const nextStep = (step: string | null | undefined) => {
  const i = TICKET_STEPS.findIndex((s) => norm(s) === norm(step ?? ''));
  return i < 0 || i >= TICKET_STEPS.length - 1 ? null : TICKET_STEPS[i + 1];
};

export const ALERTS = [
  { id: 'ticket-responsibility', action: 'Confirm who books the ticket (client or agency)', assigned: 'Operations', source: 'Next.js' },
  { id: 'ticket-request', action: 'Request flight ticket from client', assigned: 'Operations', source: 'Next.js' },
  { id: 'ticket-date', action: 'Ticket date / flight details missing', assigned: 'Operations', source: 'Next.js' },
  { id: 'driver', action: 'Collect arrival driver name & phone', assigned: 'Operations', source: 'Next.js' },
  { id: 'no-arrival', action: `Flight departing within ${DEPARTURE_ALERT_DAYS} days with no arrival recorded`, assigned: 'Operations', source: 'V4' },
] as const;
export type AlertId = (typeof ALERTS)[number]['id'];

export type TravelLike = { ticketBy: string; step: string; driverName: string; driverPhone: string; arrivalDate: Date | null } | null;
export type CandidateLike = { status: string; flightDate: Date | null; process?: { arrivalDate: Date | null } | null; travel?: TravelLike };

/** "Arrival recorded" = an arrival date on the travel record or on the nine-step tracker (both hold V4's arrivalDate). */
export const arrivalRecorded = (c: CandidateLike) => !!(c.travel?.arrivalDate || c.process?.arrivalDate);

export function alertsFor(c: CandidateLike, today = localDate()): AlertId[] {
  const out: AlertId[] = [];
  const t = c.travel ?? null;
  if (inSet(c.status, 'Flight Pending')) {
    if (!t || !t.ticketBy) out.push('ticket-responsibility');
    if (t && t.ticketBy === 'Client' && stepRank(t.step) < 1) out.push('ticket-request');
    if (t && stepRank(t.step) >= 1 && !c.flightDate) out.push('ticket-date');
    if (!t || !t.driverName || !t.driverPhone) out.push('driver');
  }
  const dep = iso(c.flightDate);
  if (dep && dep >= today && dep <= addDaysStr(today, DEPARTURE_ALERT_DAYS) && !arrivalRecorded(c)) out.push('no-arrival');
  return out;
}
