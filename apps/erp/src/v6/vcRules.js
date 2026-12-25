/**
 * Candidate Visa Data Management — fields, choices and the filter of the screen. The server keeps the same rules
 * (server/src/services/visaCandidates.ts, which checks every save and builds the Excel file); tests/visa-candidates.test.ts checks
 * that both filters give the same result.
 */
export const VCM = 'Candidate Visa Data Management';
export const VC = 'Visa Candidates';
export const F = {
  company: 'Company', agency: 'Agency', name: 'Candidate name', passport: 'Passport number', dob: 'Date of birth', visa: 'Visa number',
  nationality: 'Nationality', category: 'Category', iol: 'IOL', sol: 'SOL', apply: 'Apply visa', mer: 'MER', qvcDate: 'QVC date',
  qvcUpdate: 'QVC update', moi: 'MOI details', flightDate: 'Flight date', remarks: 'Remarks', flight: 'Flight status', email: 'Update of email',
};
/** Company / agency master record ids (Clients / Agencies entries); names are shown from the master (see resolveVc). */
export const IDS = { company: 'Company ID', agency: 'Agency ID' };
export const YES_NO = ['YES', 'NO'];
export const MOI = ['VALID TO USE', 'IN QVC', 'RTP'];
export const FLIGHT = ['WAITING FOR TICKET', 'TICKET ISSUED', 'ARRIVED'];
/** Suggestions only (the field accepts other text): the values used in the client's workbook. */
export const QVC_UPDATES = ['Scheduled', 'Attended', 'Missed', 'N/A'];
export const REMARKS = ['Document send to client', 'OFFER LETTER SEND TO AGENCY', 'SIGNED OFFER LETTER SEND TO CLIENT', 'WAITING FOR CONFIRMATION FROM CANDIDATE OFFER SEND',
  'MEDICAL EXAMINATION REQUIRED', 'HAS PREVIOUS VISA', 'Candidate decline for qvc', 'WAITING FOR TICKET', 'TICKET ISSUED'];
export const PENDING = 'PENDING', NOT_BOOKED = 'NOT BOOKED', QVC_DATED = 'QVC DATED', QVC_NONE = 'NO QVC DATE';
export const BLANK_FILTERS = { q: '', company: '', agency: '', nationality: '', category: '', name: '', passport: '', iol: '', sol: '', apply: '', qvc: '', flight: '', flightFrom: '', flightTo: '' };

const s = (v) => String(v ?? '').trim();
const up = (v) => s(v).replace(/\s+/g, ' ').toUpperCase();
const yn = (want, v) => (want === PENDING ? !s(v) : up(v) === want);
export const ynLabel = (v) => (up(v) === 'YES' ? 'Yes' : up(v) === 'NO' ? 'No' : 'Pending');
/** Arrived = completed; every other candidate is still pending. */
export const isPending = (r) => up(r[F.flight]) !== 'ARRIVED';

export function matchVc(r, f) {
  const has = (k) => s(f[k]) !== '';
  const q = s(f.q).toLowerCase();
  if (q && ![F.name, F.passport, F.visa, F.company, F.agency, F.nationality, F.category, F.remarks].map((k) => s(r[k])).join(' ').toLowerCase().includes(q)) return false;
  if (has('company') && s(r[F.company]) !== s(f.company)) return false;
  if (has('agency') && s(r[IDS.agency]) !== s(f.agency)) return false; // by agency record id (names repeat across countries)
  if (has('nationality') && s(r[F.nationality]) !== s(f.nationality)) return false;
  if (has('category') && up(r[F.category]) !== up(f.category)) return false;
  if (has('name') && !s(r[F.name]).toLowerCase().includes(s(f.name).toLowerCase())) return false;
  if (has('passport') && !s(r[F.passport]).toUpperCase().includes(s(f.passport).toUpperCase())) return false;
  if (has('iol') && !yn(s(f.iol), r[F.iol])) return false;
  if (has('sol') && !yn(s(f.sol), r[F.sol])) return false;
  if (has('apply') && !yn(s(f.apply), r[F.apply])) return false;
  if (has('qvc')) {
    const w = s(f.qvc);
    if (w === QVC_DATED ? !s(r[F.qvcDate]) : w === QVC_NONE ? !!s(r[F.qvcDate]) : up(r[F.qvcUpdate]) !== up(w)) return false;
  }
  if (has('flight') && (s(f.flight) === NOT_BOOKED ? !!s(r[F.flight]) : up(r[F.flight]) !== up(f.flight))) return false;
  if (has('flightFrom') && !(s(r[F.flightDate]) && s(r[F.flightDate]) >= s(f.flightFrom))) return false;
  if (has('flightTo') && !(s(r[F.flightDate]) && s(r[F.flightDate]) <= s(f.flightTo))) return false;
  return true;
}
/** The entry with the current names of its company and agency masters (kept as stored if the master was removed). */
export function resolveVc(r, clientsById, agenciesById) {
  const c = clientsById.get(Number(r[IDS.company])), a = agenciesById.get(Number(r[IDS.agency]));
  return { ...r, [F.company]: c ? s(c.Company) : s(r[F.company]), [F.agency]: a ? s(a.Agency) : s(r[F.agency]) };
}
export const sortVc = (rows, k, dir) => [...rows].sort((a, b) => dir * s(a[k]).localeCompare(s(b[k]), undefined, { numeric: true }) || Number(a.id) - Number(b.id));

/** Form checks before saving (the server checks again, including the company / agency masters). Returns { field: message }. */
export function checkForm(v, others, today) {
  const e = {};
  const need = [[IDS.company, 'Choose the company'], [IDS.agency, 'Choose the agency'], [F.name, 'Enter the candidate name'], [F.passport, 'Enter the passport number'], [F.nationality, 'Enter the nationality'], [F.category, 'Enter the category / trade']];
  for (const [k, m] of need) if (!s(v[k])) e[k] = m;
  const pp = s(v[F.passport]).replace(/\s+/g, '').toUpperCase();
  if (pp && !/^[A-Z0-9]{6,12}$/.test(pp)) e[F.passport] = '6 to 12 letters and digits, no spaces or symbols';
  else if (pp) { const d = others.find((r) => s(r[F.passport]).toUpperCase() === pp); if (d) e[F.passport] = `Already saved for ${s(d[F.name])} (${s(d[F.company])})`; }
  const visa = s(v[F.visa]).replace(/\s+/g, '');
  if (visa && !/^\d{6,20}$/.test(visa)) e[F.visa] = 'Digits only (6 to 20)';
  if (s(v[F.dob]) && (s(v[F.dob]) >= today || s(v[F.dob]) < '1940-01-01')) e[F.dob] = 'Must be a past date';
  if (up(v[F.flight]) === 'ARRIVED' && !s(v[F.flightDate])) e[F.flightDate] = 'Enter the flight date for an arrived candidate';
  return e;
}
