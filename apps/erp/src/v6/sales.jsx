/**
 * Change #4 / #5 — Sales CRM screens. The rules (validation, duplicates, assignment by user id, linked contacts / reminders,
 * conversion approval) run on the server (server/src/services/v6Sales.ts); this file only holds display helpers.
 */
import { today, val } from './util';

export const SALES_PAGES = ['Sales CRM', 'Sales Contacts', 'Follow-up Reminders', 'Converted Clients', 'Sales Team'];
export const FOLLOWUP_STATUSES = ['Open', 'Done', 'Cancelled'];
export const TEAM_STATUSES = ['Active', 'Inactive'];
/** Choices of Sales fields that the V6.14 prototype left as free text. */
export const SALES_OPTIONS = { 'Follow-up Reminders': { Status: FOLLOWUP_STATUSES }, 'Sales Team': { Status: TEAM_STATUSES } };

/** Open follow-ups due today or earlier (each visit's reminder date is a Follow-up Reminders entry). */
export const followUpsDue = (db, day = today()) => db['Follow-up Reminders'].filter((x) => (x.Status || 'Open') === 'Open' && x.Reminder && x.Reminder <= day).length;
/** Today / Upcoming / Overdue of an open reminder ('' when done / cancelled). */
export function dueOf(r, day = today()) {
  if ((r.Status || 'Open') !== 'Open' || !r.Reminder) return '';
  return r.Reminder < day ? 'Overdue' : r.Reminder === day ? 'Today' : 'Upcoming';
}
export const pendingCount = (db) => db['Converted Clients'].filter((r) => (r.Approval || 'Pending') === 'Pending').length;
/** The Daily Visit an entry came from ("Visit ID", else the shared "Visit ref"). */
export const visitOf = (db, r) => db['Sales CRM'].find((v) => v.id === Number(r['Visit ID'])) ?? (r['Visit ref'] ? db['Sales CRM'].find((v) => v['Visit ref'] === r['Visit ref']) : undefined);
/** Companies already known (visits, contacts, recruitment clients), for reuse in the forms. */
export const knownCompanies = (db) => [...new Set([...db['Sales CRM'], ...db['Sales Contacts'], ...db.Clients].map((r) => val(r, 'Company').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
export const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Qatar', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

/** Colour-coded approval status. */
export function ApprovalBadge({ value }) {
  const v = value || 'Pending';
  return <span className={'appr appr-' + v.toLowerCase()}>{v}</span>;
}
