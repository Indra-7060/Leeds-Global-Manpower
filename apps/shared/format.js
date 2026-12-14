const TZ = 'Asia/Qatar';
/** Non-breaking spaces: a date or amount never splits across two lines in a table cell. */
const nb = (s) => s.replace(/ /g, '\u00a0');
export const fmtDate = (d) => (d ? nb(new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(d))) : '—');
export const fmtDateTime = (d) => (d ? nb(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d))) : '—');
export const fmtTime = (d) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d)) : '—');
export const fmtMoney = (n, cur = 'QAR') => (n === null || n === undefined || n === '' ? '—' : `${cur}\u00a0${Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`);
export const fmtNum = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-US'));
export const todayQatar = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export const isoDate = (d) => (d ? String(typeof d === 'string' ? d : new Date(d).toISOString()).slice(0, 10) : '');
export const minutesBetween = (a, b) => (a && b ? Math.round((new Date(b) - new Date(a)) / 60000) : null);
export const duration = (mins) => (mins === null || mins === undefined ? '—' : mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60} min`);
export function since(d) {
  if (!d) return '';
  const s = Math.round((Date.now() - new Date(d)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(d);
}
