import { FOLLOW_TYPES } from '../lib/constants';
import { localDate, addDaysStr, addMonthsStr, localToUtc } from '../lib/dates';
import { badRequest } from '../lib/errors';

/** Due instant for a follow-up option (10:00 Qatar time on the target day). CUSTOM needs an explicit date/time. */
export function dueFor(type: string, custom?: string | null, from = new Date()): Date {
  const f: any = FOLLOW_TYPES.find((x) => x.key === type);
  if (!f) throw badRequest('Unknown follow-up schedule', { 'followUp.type': 'Invalid' });
  if (type === 'CUSTOM') {
    const m = String(custom || '').match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
    if (!m) throw badRequest('Choose the custom follow-up date and time', { 'followUp.dueAt': 'Required' });
    const d = localToUtc(m[1], m[2]);
    if (d.getTime() < Date.now() - 60_000) throw badRequest('Custom follow-up must be in the future', { 'followUp.dueAt': 'In the past' });
    return d;
  }
  const base = localDate(from);
  return localToUtc(f.months ? addMonthsStr(base, f.months) : addDaysStr(base, f.days), '10:00');
}
export const followLabel = (k: string) => FOLLOW_TYPES.find((f) => f.key === k)?.label || k;
