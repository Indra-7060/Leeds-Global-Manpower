import { F as VF, VC, isDate } from './visaCandidates';
import { FD, LINK, QVC, VISA_STATUSES, VP, WR, s, same, type Regs } from './visaProcessing';

/**
 * Visa & Deployment Reminders (Corporate and Management dashboards): worked out from the saved registers on every request — never
 * stored — so they follow every change of a date or status, removed entries drop out and restored ones come back. Dates are Qatar
 * calendar dates. Only "Mark done" is stored (keyed register `reminderDone`, one key per reminder and date), so a rescheduled flight
 * or appointment, a renewed document or the next expiry threshold gives a new reminder.
 *
 *   Flight             1 day before departure (Flight & Deployment → Departure; the visa update sheet's flight date when no flight entry)
 *   QVC Appointment    1 day before the appointment (QVC Appointments; else Visa Processing → QVC appointment date; else the sheet's QVC date)
 *   Visa Expiry        30, 15 and 7 days before Visa Processing → Visa expiry (one reminder: the latest threshold reached)
 *   Passport Expiry    180 and 90 days before Visa Processing → Passport expiry
 *   Ready to Print     as soon as Visa Processing → Status is "Ready to print"
 *   Warranty Expiry    30 and 7 days before Warranty → Expiry date (Corporate warranties; Domestic warranties keep their own reminder)
 *
 * Buckets: Upcoming = the reminder date is within the next 7 days; Due Today = the reminder date has come and the event date has
 * not passed; Overdue = the event date has passed and it is still open (a flight not departed / arrived / cancelled, an
 * appointment not completed, an expired document or warranty). Ready to Print stays Due until the visa is printed.
 */
export const DONE = 'reminderDone';
export const TYPES = ['Flight', 'QVC Appointment', 'Visa Expiry', 'Passport Expiry', 'Ready to Print', 'Warranty Expiry'] as const;
export type Bucket = 'upcoming' | 'today' | 'overdue';
export type Reminder = {
  key: string; type: (typeof TYPES)[number]; bucket: Bucket; date: string; remindOn: string; days: number | null; note: string; status: string;
  candidateId: string; name: string; company: string; agency: string; orderId: string; trade: string; register: string; recordId: number;
};
type Row = Record<string, unknown>;
const UPCOMING_DAYS = 7;
const addDays = (date: string, n: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diff = (a: string, b: string) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
const rank = (st: unknown) => VISA_STATUSES.indexOf(s(st));
const pp = (v: unknown) => s(v).replace(/\s+/g, '').toUpperCase();

/** Event date with a reminder `before` days ahead (flight, appointment). */
function oneDay(date: string, today: string): { bucket: Bucket; remindOn: string } | null {
  const remindOn = addDays(date, -1);
  if (today > date) return { bucket: 'overdue', remindOn };
  if (today >= remindOn) return { bucket: 'today', remindOn };
  return diff(remindOn, today) <= UPCOMING_DAYS ? { bucket: 'upcoming', remindOn } : null;
}
/** Expiry with thresholds (days before): the current one, or the next within 7 days, or Overdue once expired. */
function threshold(date: string, today: string, ths: number[]): { bucket: Bucket; remindOn: string; th: string } | null {
  const left = diff(date, today), sorted = [...ths].sort((a, b) => a - b);
  if (left < 0) return { bucket: 'overdue', remindOn: date, th: 'expired' };
  const reached = sorted.find((t) => left <= t);
  if (reached !== undefined) return { bucket: 'today', remindOn: addDays(date, -reached), th: String(reached) };
  const first = sorted[sorted.length - 1], remindOn = addDays(date, -first);
  return diff(remindOn, today) <= UPCOMING_DAYS ? { bucket: 'upcoming', remindOn, th: String(first) } : null;
}

export function computeReminders(g: Regs, done: Set<string>, today: string): Reminder[] {
  const out: Reminder[] = [];
  const vps = g[VP] ?? [], fds = g[FD] ?? [], qvcs = g[QVC] ?? [], vcs = g[VC] ?? [];
  const vpOf = (cid: unknown) => (s(cid) ? vps.find((v) => same(v.d['Candidate ID'], cid)) : undefined);
  const flightsOf = (cid: unknown) => (s(cid) ? fds.filter((f) => same(f.d['Candidate ID'], cid)) : []);
  const arrived = (cid: unknown) => flightsOf(cid).some((f) => ['Arrived', 'Handed over'].includes(s(f.d.Status)));
  const who = (v: Row | undefined, fallback: Row = {}) => ({
    candidateId: s(v?.['Candidate ID'] ?? fallback['Candidate ID']), name: s(v?.Name ?? fallback.Name), company: s(v?.Company ?? fallback.Company), agency: s(v?.Agency ?? fallback.Agency),
    orderId: s(v?.['Order ID'] ?? fallback['Order ID']), trade: s(v?.Trade ?? fallback.Trade),
  });
  const OVERDUE_NOTE: Partial<Record<Reminder['type'], string>> = { Flight: 'Departure date passed — flight not marked departed, arrived or cancelled', 'QVC Appointment': 'Appointment date passed — not marked completed or cancelled' };
  const add = (r: Omit<Reminder, 'days'> & { days?: number | null }) => {
    if (done.has(r.key)) return;
    const note = r.bucket === 'overdue' ? OVERDUE_NOTE[r.type] ?? r.note : r.bucket === 'today' && r.date === today && r.type === 'Flight' ? 'Flight today' : r.bucket === 'today' && r.date === today && r.type === 'QVC Appointment' ? 'QVC appointment today' : r.note;
    out.push({ ...r, note, days: r.days === undefined ? diff(r.date, today) : r.days });
  };
  const rejected = (v?: { d: Row }) => s(v?.d.Status) === 'Rejected';
  const vcOfVp = (v: { d: Row }) => vcs.find((c) => c.id === Number(v.d[LINK.candidate])) ?? vcs.find((c) => s(v.d.Passport) && pp(c.d[VF.passport]) === pp(v.d.Passport));
  const vpOfVc = (c: { id: number; d: Row }) => vps.find((v) => Number(v.d[LINK.candidate]) === c.id) ?? vps.find((v) => s(v.d.Passport) && pp(v.d.Passport) === pp(c.d[VF.passport]));

  // Flight — Flight & Deployment entries
  for (const f of fds) {
    const date = s(f.d.Departure), v = vpOf(f.d['Candidate ID']);
    if (!isDate(date) || ['Departed', 'Arrived', 'Handed over', 'Cancelled'].includes(s(f.d.Status)) || rejected(v) || s(v?.d.Status) === 'Deployed') continue;
    const vc = v && vcOfVp(v);
    if (vc && s(vc.d[VF.flight]).toUpperCase() === 'ARRIVED') continue;
    const b = oneDay(date, today);
    if (b) add({ key: `flight|FD:${f.id}|${date}`, type: 'Flight', ...b, date, note: 'Flight tomorrow — 1 day before departure', status: s(f.d.Status) || 'Flight booked', ...who(v?.d, f.d), register: FD, recordId: f.id });
  }
  // Flight — the visa update sheet's flight date, for candidates with no flight entry
  for (const c of vcs) {
    const date = s(c.d[VF.flightDate]), v = vpOfVc(c);
    if (!isDate(date) || s(c.d[VF.flight]).toUpperCase() === 'ARRIVED' || rejected(v) || s(v?.d.Status) === 'Deployed' || (v && flightsOf(v.d['Candidate ID']).length)) continue;
    const b = oneDay(date, today);
    if (b) add({ key: `flight|VC:${c.id}|${date}`, type: 'Flight', ...b, date, note: 'Flight tomorrow — 1 day before departure', status: s(c.d[VF.flight]) || 'Flight date set', ...who(v?.d, { Name: c.d[VF.name], Company: c.d[VF.company], Agency: c.d[VF.agency], Trade: c.d[VF.category] }), register: v ? VP : VC, recordId: v?.id ?? c.id });
  }

  // QVC Appointment
  const qvcDone = (v?: { d: Row }) => !!v && (rank(v.d.Status) >= rank('Ready to print') || s(v.d.Status) === 'Rejected');
  const qvcClosed = (d: Row) => [d['Medical status'], d.Biometrics].map((x) => s(x).toLowerCase());
  for (const q of qvcs) {
    const date = s(q.d['Appointment date']), v = vpOf(q.d['Candidate ID']);
    const st = qvcClosed(q.d);
    if (!isDate(date) || qvcDone(v) || st.some((x) => x.includes('cancel')) || ['fit', 'unfit', 'completed', 'done', 'attended'].includes(st[0])) continue;
    const b = oneDay(date, today);
    if (b) add({ key: `qvc|QVC:${q.id}|${date}`, type: 'QVC Appointment', ...b, date, note: `QVC appointment${s(q.d.Centre) ? ' at ' + s(q.d.Centre) : ''} — 1 day before`, status: s(v?.d.Status) || s(q.d['QVC status']) || 'Appointment booked', ...who(v?.d, q.d), register: QVC, recordId: q.id });
  }
  for (const v of vps) {
    const date = s(v.d['QVC appointment date']);
    if (!isDate(date) || qvcDone(v) || qvcs.some((q) => same(q.d['Candidate ID'], v.d['Candidate ID']))) continue;
    const b = oneDay(date, today);
    if (b) add({ key: `qvc|VP:${v.id}|${date}`, type: 'QVC Appointment', ...b, date, note: 'QVC appointment — 1 day before', status: s(v.d.Status), ...who(v.d), register: VP, recordId: v.id });
  }
  for (const c of vcs) {
    const date = s(c.d[VF.qvcDate]);
    if (!isDate(date) || vpOfVc(c) || ['RTP'].includes(s(c.d[VF.moi]).toUpperCase()) || s(c.d[VF.flight]) || ['attended', 'completed', 'done', 'fit', 'cancelled'].includes(s(c.d[VF.qvcUpdate]).toLowerCase())) continue;
    const b = oneDay(date, today);
    if (b) add({ key: `qvc|VC:${c.id}|${date}`, type: 'QVC Appointment', ...b, date, note: 'QVC appointment — 1 day before', status: s(c.d[VF.qvcUpdate]) || s(c.d[VF.moi]) || 'QVC date set', ...who(undefined, { Name: c.d[VF.name], Company: c.d[VF.company], Agency: c.d[VF.agency], Trade: c.d[VF.category] }), register: VC, recordId: c.id });
  }

  for (const v of vps) {
    if (rejected(v)) continue;
    // Visa expiry: until the candidate has arrived / been deployed
    const visa = s(v.d['Visa expiry']);
    if (isDate(visa) && s(v.d.Status) !== 'Deployed' && !arrived(v.d['Candidate ID'])) {
      const b = threshold(visa, today, [30, 15, 7]);
      if (b) add({ key: `visa|VP:${v.id}|${visa}|${b.th}`, type: 'Visa Expiry', bucket: b.bucket, remindOn: b.remindOn, date: visa, note: b.th === 'expired' ? 'Visa expired' : `${b.th}-day visa expiry reminder`, status: s(v.d.Status), ...who(v.d), register: VP, recordId: v.id });
    }
    const passport = s(v.d['Passport expiry']);
    if (isDate(passport)) {
      const b = threshold(passport, today, [180, 90]);
      if (b) add({ key: `passport|VP:${v.id}|${passport}|${b.th}`, type: 'Passport Expiry', bucket: b.bucket, remindOn: b.remindOn, date: passport, note: b.th === 'expired' ? 'Passport expired' : `${b.th}-day passport expiry reminder`, status: s(v.d.Status), ...who(v.d), register: VP, recordId: v.id });
    }
    if (s(v.d.Status) === 'Ready to print') {
      const since = [v.d['RTP date'], v.d['Status date']].map(s).find(isDate) ?? '';
      add({ key: `rtp|VP:${v.id}|${since}`, type: 'Ready to Print', bucket: 'today', remindOn: since, date: since, days: null, note: 'Visa is ready to print', status: 'Ready to print', ...who(v.d), register: VP, recordId: v.id });
    }
  }

  // Warranty expiry (Corporate warranties)
  for (const w of g[WR] ?? []) {
    const date = s(w.d['Expiry date']);
    if (!isDate(date) || (s(w.d.Department) && s(w.d.Department) !== 'Corporate') || /complet|closed|cancel|resolved/i.test(s(w.d.Status))) continue;
    const b = threshold(date, today, [30, 7]);
    const v = vpOf(w.d['Candidate ID']);
    if (b) add({ key: `warranty|WR:${w.id}|${date}|${b.th}`, type: 'Warranty Expiry', bucket: b.bucket, remindOn: b.remindOn, date, note: b.th === 'expired' ? 'Warranty expired' : `${b.th}-day warranty expiry reminder`, status: s(w.d.Status), ...who(v?.d, { 'Candidate ID': w.d['Candidate ID'], Company: w.d['Company or sponsor'] }), register: WR, recordId: w.id });
  }
  const order: Record<Bucket, number> = { overdue: 0, today: 1, upcoming: 2 };
  return out.sort((a, b) => order[a.bucket] - order[b.bucket] || (a.remindOn || a.date).localeCompare(b.remindOn || b.date) || a.key.localeCompare(b.key));
}
