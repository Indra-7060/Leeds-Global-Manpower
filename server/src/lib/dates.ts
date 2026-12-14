import { env } from '../env';

const tz = () => env.APP_TIMEZONE;
/** 'YYYY-MM-DD' of instant d in the business time zone (Asia/Qatar). */
export function localDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function offsetMinutes(d: Date): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - d.getTime()) / 60000);
}
/** Local business date + 'HH:MM' → UTC instant. */
export function localToUtc(dateStr: string, time = '09:00'): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm));
  return new Date(guess.getTime() - offsetMinutes(guess) * 60000);
}
/** DATE column value (UTC midnight, as the Next.js app stores it) from 'YYYY-MM-DD'. */
export function dateOnly(s: string | Date | null | undefined): Date | null {
  if (!s) return null;
  if (s instanceof Date) return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()));
  const [y, m, d] = String(s).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export const today = () => dateOnly(localDate())!;
export function addDaysStr(dateStr: string, n: number): string {
  const d = dateOnly(dateStr)!; d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
}
export function addMonthsStr(dateStr: string, n: number): string {
  const d = dateOnly(dateStr)!; const day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString().slice(0, 10);
}
export const iso = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : '');
export function monthRange(ym: string) {
  const [y, m] = ym.split('-').map(Number);
  return { from: new Date(Date.UTC(y, m - 1, 1)), to: new Date(Date.UTC(y, m, 0)) };
}

/** 'YYYY-MM-DD HH:MM' of an instant in the business time zone (Asia/Qatar), for CSV exports. */
export function qatarStamp(d: Date | null | undefined): string {
  if (!d) return '';
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: tz(), hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return `${localDate(d)} ${t}`;
}
