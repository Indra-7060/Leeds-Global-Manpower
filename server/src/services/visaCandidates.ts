import ExcelJS from 'exceljs';
import type { Tx } from '../db';
import { badRequest } from '../lib/errors';
import { guard } from '../../../src/lib/io/csv';

/**
 * Candidate Visa Data Management (client request, phase 1): the candidate visa update sheet the client's staff kept in Excel
 * (JAK.xlsx, "Master file" sheet; the JAK-BANGLADESH sheet adds MER) entered through a form instead. Each candidate is an entry of
 * the V6 register below (table v6_records, like every other V6 register — no new table). Company comes from the Overseas
 * Clients, Agency from the Overseas Agencies. "Create Excel" rebuilds the sheet from the saved entries that match the screen's
 * filters (one worksheet per company and agency, as the client's workbook had one sheet per company / agency).
 *
 * The browser keeps its own copy of the choices and the filter (apps/erp/src/v6/vcRules.js); a test checks both filter alike.
 * Phase 2 (uploading the generated sheet to the CRM) is not part of this module.
 */
export const VC = 'Visa Candidates';

export const F = {
  company: 'Company', agency: 'Agency', name: 'Candidate name', passport: 'Passport number', dob: 'Date of birth', visa: 'Visa number',
  nationality: 'Nationality', category: 'Category', iol: 'IOL', sol: 'SOL', apply: 'Apply visa', mer: 'MER', qvcDate: 'QVC date',
  qvcUpdate: 'QVC update', moi: 'MOI details', flightDate: 'Flight date', remarks: 'Remarks', flight: 'Flight status', email: 'Update of email',
} as const;
/** The YES / blank columns of the workbook (blank = pending); NO is allowed for an explicit refusal. */
export const YES_NO = ['YES', 'NO'];
export const MOI = ['VALID TO USE', 'IN QVC', 'RTP'];
export const FLIGHT = ['WAITING FOR TICKET', 'TICKET ISSUED', 'ARRIVED'];
const DATES = [F.dob, F.qvcDate, F.flightDate, F.email] as const;
const TEXT_MAX: Record<string, number> = { [F.name]: 120, [F.nationality]: 60, [F.category]: 80, [F.qvcUpdate]: 60, [F.remarks]: 300 };

const s = (v: unknown) => String(v ?? '').trim();
const up = (v: unknown) => s(v).replace(/\s+/g, ' ').toUpperCase();
export const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
const qatarToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });
type Row = Record<string, unknown>;

/**
 * Company and agency are linked by the id of their master record (Clients / Agencies entry), not by name: production has two
 * Clients entries with the same company name, and agencies are unique only by name + country. The name is stored too (for
 * reading the entry on its own) and is refreshed from the master on every save; screens and the Excel file show the master's
 * current name (resolveVc), so renaming a company or agency in its master shows everywhere.
 */
export const IDS = { company: 'Company ID', agency: 'Agency ID' } as const;
type Master = { id: number; d: Row };
export type VcMasters = { clients: Map<number, Row>; agencies: Map<number, Row> };
export async function vcMasters(tx: Tx, ws: string): Promise<VcMasters> {
  const rows = await tx.v6Record.findMany({ where: { workspace: ws, register: { in: ['Clients', 'Agencies'] }, archivedAt: null, key: null }, select: { id: true, register: true, data: true } });
  const m = (reg: string) => new Map(rows.filter((x) => x.register === reg).map((x) => [x.id, (x.data as Row) ?? {}] as [number, Row]));
  return { clients: m('Clients'), agencies: m('Agencies') };
}
export function resolveVc<T extends Row>(r: T, m: VcMasters): T {
  const c = m.clients.get(Number(r[IDS.company])), a = m.agencies.get(Number(r[IDS.agency]));
  return { ...r, [F.company]: c ? s(c.Company) : s(r[F.company]), [F.agency]: a ? s(a.Agency) : s(r[F.agency]) };
}

/** The field rules of one candidate (no master lookups): tidies `d` in place, throws the message the form shows. Also used by the Excel import. */
export function tidyVcFields(d: Row) {
  d[F.name] = up(d[F.name]);
  d[F.passport] = s(d[F.passport]).replace(/\s+/g, '').toUpperCase();
  d[F.visa] = s(d[F.visa]).replace(/\s+/g, '');
  for (const k of [F.company, F.agency, F.nationality, F.category, F.qvcUpdate, F.remarks]) d[k] = s(d[k]);
  for (const k of [F.iol, F.sol, F.apply, F.mer, F.moi, F.flight]) d[k] = up(d[k]);
  const given = (k: string) => d[k] !== undefined && d[k] !== null && s(d[k]) !== '';

  const missing = [[F.company, 'Company', IDS.company], [F.agency, 'Agency', IDS.agency], [F.name, 'Candidate name'], [F.passport, 'Passport number'], [F.nationality, 'Nationality'], [F.category, 'Category / Trade']]
    .filter(([k, , id]) => !d[k as string] && !(id && given(id))).map(([, l]) => l);
  if (missing.length) throw badRequest(`Enter the ${missing.join(', ')}.`);
  for (const [k, max] of Object.entries(TEXT_MAX)) if (s(d[k]).length > max) throw badRequest(`${k} is too long (at most ${max} characters).`);
  if (!/^[A-Z0-9]{6,12}$/.test(String(d[F.passport]))) throw badRequest('Passport number: 6 to 12 letters and digits, no spaces or symbols.');
  if (d[F.visa] && !/^\d{6,20}$/.test(String(d[F.visa]))) throw badRequest('Visa number: digits only (6 to 20).');
  for (const k of [F.iol, F.sol, F.apply, F.mer]) if (d[k] && !YES_NO.includes(String(d[k]))) throw badRequest(`${k}: choose Yes, No or Pending.`);
  if (d[F.moi] && !MOI.includes(String(d[F.moi]))) throw badRequest('MOI details: choose a value from the list.');
  if (d[F.flight] && !FLIGHT.includes(String(d[F.flight]))) throw badRequest('Flight status: choose a value from the list.');
  for (const k of DATES) {
    d[k] = s(d[k]);
    if (d[k] && !isDate(String(d[k]))) throw badRequest(`${k}: enter a valid date.`);
  }
  if (d[F.dob] && (String(d[F.dob]) >= qatarToday() || String(d[F.dob]) < '1940-01-01')) throw badRequest('Date of birth must be a past date (after 1940).');
  if (d[F.flight] === 'ARRIVED' && !d[F.flightDate]) throw badRequest('Enter the flight date for an arrived candidate.');
}

/** Checks and tidies one candidate before it is saved (create or edit). Throws a message the form shows. Reads the masters; writes nothing. */
export async function checkVisaCandidate(tx: Tx, ws: string, d: Row, exceptId?: number, earlier?: Row | null) {
  tidyVcFields(d);
  const given = (k: string) => d[k] !== undefined && d[k] !== null && s(d[k]) !== '';

  // Company and agency: existing Overseas master records, chosen by id (a name alone only when exactly one record has it)
  const rows = await tx.v6Record.findMany({ where: { workspace: ws, register: { in: ['Clients', 'Agencies', VC] }, archivedAt: null, key: null }, select: { id: true, register: true, data: true } });
  const of = (reg: string) => rows.filter((x) => x.register === reg).map((x) => ({ id: x.id, d: (x.data as Row) ?? {} }));
  const pick = (list: Master[], idKey: string, nameKey: string, label: string, where: string): Master => {
    if (given(idKey)) {
      const id = Number(d[idKey]);
      if (!Number.isInteger(id) || id <= 0) throw badRequest(`Select a valid ${label}.`);
      const m = list.find((x) => x.id === id);
      if (m) return m;
      // its master was removed since: an entry edited without changing it keeps it as it was
      if (earlier && Number(earlier[idKey]) === id) return { id, d: { [label === 'company' ? 'Company' : 'Agency']: earlier[nameKey] } };
      throw badRequest(`The selected ${label} is not in ${where} any more. Choose another ${label} from the list.`);
    }
    const m = list.filter((x) => s(x.d[label === 'company' ? 'Company' : 'Agency']).toLowerCase() === s(d[nameKey]).toLowerCase());
    if (m.length === 1) return m[0];
    if (m.length > 1) throw badRequest(`More than one ${label} is named "${s(d[nameKey])}". Choose the right one from the list.`);
    throw badRequest(`"${s(d[nameKey])}" is not an overseas ${label}. Choose a ${label} from the list (${where}).`);
  };
  const company = pick(of('Clients'), IDS.company, F.company, 'company', 'Overseas Recruitment → Clients');
  const agency = pick(of('Agencies').filter((x) => x.d.Division !== 'Domestic'), IDS.agency, F.agency, 'agency', 'Overseas Recruitment → Agencies');
  d[IDS.company] = company.id; d[F.company] = s(company.d.Company);
  d[IDS.agency] = agency.id; d[F.agency] = s(agency.d.Agency);

  const dup = of(VC).find((x) => x.id !== exceptId && s(x.d[F.passport]).toUpperCase() === d[F.passport]);
  if (dup) throw badRequest(`Passport ${String(d[F.passport])} is already saved for ${s(dup.d[F.name])} (${s(dup.d[F.company])}). Edit that record instead of adding it again.`);
}

/* ── Filters (the same rules as the screen) ── */
export type VcFilters = Partial<Record<'q' | 'company' | 'agency' | 'nationality' | 'category' | 'name' | 'passport' | 'iol' | 'sol' | 'apply' | 'qvc' | 'flight' | 'flightFrom' | 'flightTo', string>>;
export const PENDING = 'PENDING', NOT_BOOKED = 'NOT BOOKED', QVC_DATED = 'QVC DATED', QVC_NONE = 'NO QVC DATE';
const yn = (want: string, v: unknown) => (want === PENDING ? !s(v) : up(v) === want);
export function matchVc(r: Row, f: VcFilters): boolean {
  const has = (k: keyof VcFilters) => s(f[k]) !== '';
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
export function sortVc<T extends Row>(rows: T[], k: string, dir: number): T[] {
  return [...rows].sort((a, b) => dir * s(a[k]).localeCompare(s(b[k]), undefined, { numeric: true }) || Number(a.id) - Number(b.id));
}

/* ── Excel (layout of the client's "Master file" sheet) ── */
type Col = { h: string; k?: string; w: number; kind?: 'sn' | 'text' | 'date'; fmt?: string; left?: boolean };
const COLS: Col[] = [
  { h: 'SN', w: 5, kind: 'sn' }, { h: 'NAME', k: F.name, w: 35, left: true }, { h: 'PP NO', k: F.passport, w: 11, kind: 'text' },
  { h: 'I.O.L', k: F.iol, w: 11 }, { h: 'S.O.L', k: F.sol, w: 11 }, { h: 'APPLY VISA', k: F.apply, w: 11 },
  { h: 'DOB', k: F.dob, w: 14, kind: 'date', fmt: 'dd-mm-yyyy' }, { h: 'visa num', k: F.visa, w: 15, kind: 'text' },
  { h: 'NATIONALITY', k: F.nationality, w: 16 }, { h: 'CATEGORY', k: F.category, w: 25 },
  { h: 'QVC DATE', k: F.qvcDate, w: 14, kind: 'date', fmt: 'd-mmm-yy' }, { h: 'QVC UPDATE', k: F.qvcUpdate, w: 15 },
  { h: 'MER', k: F.mer, w: 8.73 } /* as JAK-BANGLADESH; 9 would be dropped by ExcelJS as the default width */, { h: 'MOI DETAILS', k: F.moi, w: 13 }, { h: 'FLIGHT DATE', k: F.flightDate, w: 15, kind: 'date', fmt: 'd-mmm-yy' },
  { h: 'REMARKS', k: F.remarks, w: 49 }, { h: 'FLIGHT', k: F.flight, w: 20 }, { h: 'AGENCY', k: F.agency, w: 17 },
  { h: 'UPDATE OF EMAIL', k: F.email, w: 18, kind: 'date', fmt: 'd-mmm-yy' },
];
/** The MER column (JAK-BANGLADESH sheet) is included only when a candidate in the export has MER filled; otherwise the Master file columns. */
export const excelColumns = (rows: Row[]) => COLS.filter((c) => c.k !== F.mer || rows.some((r) => s(r[F.mer])));
/** The workbook's REPORT block (counts of the exported candidates). */
export function reportOf(rows: Row[]): [string, number][] {
  const n = (p: (r: Row) => boolean) => rows.filter(p).length;
  return [
    ['TOTAL CANDIDATE', rows.length], ['S.O.L', n((r) => up(r[F.sol]) === 'YES')], ['VISA APPLY', n((r) => up(r[F.apply]) === 'YES')],
    ['QVC DATED', n((r) => up(r[F.moi]) === 'IN QVC')], ['RTP', n((r) => up(r[F.moi]) === 'RTP')],
    ['WAITING FOR TICKET', n((r) => up(r[F.flight]) === 'WAITING FOR TICKET' || up(r[F.remarks]) === 'WAITING FOR TICKET')],
    ['TICKET SCHEDULE', n((r) => up(r[F.flight]) === 'TICKET ISSUED' || up(r[F.remarks]) === 'TICKET ISSUED')],
    ['ARRIVED', n((r) => up(r[F.flight]) === 'ARRIVED')], ['IOL', n((r) => up(r[F.iol]) === 'YES')],
  ];
}
const thin = { style: 'thin' as const };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const xlDate = (v: string) => { const [y, m, d] = v.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const sheetName = (name: string, used: Set<string>) => {
  const base = name.replace(/[[\]:*?/\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet';
  let n = base, i = 2;
  while (used.has(n.toLowerCase())) { const tag = ` (${i++})`; n = base.slice(0, 31 - tag.length) + tag; }
  used.add(n.toLowerCase());
  return n;
};

/** One worksheet per company + agency of the rows (rows already filtered and sorted). */
export async function visaExcel(rows: Row[], meta: { by: string }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Leads Global ERP'; wb.lastModifiedBy = meta.by; wb.created = new Date();
  const groups = new Map<string, Row[]>();
  // grouped by company name (two Clients entries of one company, e.g. two divisions, share a sheet) and agency record
  for (const r of rows) { const k = `${s(r[F.company]).toLowerCase()}\u0000${s(r[IDS.agency]) || s(r[F.agency]).toLowerCase()}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const used = new Set<string>();
  const oneCompany = new Set(rows.map((r) => s(r[F.company]).toLowerCase())).size === 1;
  for (const list of groups.values()) {
    const company = s(list[0][F.company]), agency = s(list[0][F.agency]);
    const cols = excelColumns(list), last = cols.length;
    // sheet names (Excel: 31 characters at most): the agency when the file has one company, else "Company… - Agency…"; full names are in the title
    const tidy = (x: string) => x.replace(/[\s(\-–,.]+$/, '');
    const full = `${company} - ${agency}`;
    const co = tidy(company.slice(0, Math.max(12, 28 - agency.length))), ag = tidy(agency.slice(0, 28 - co.length));
    const ws = wb.addWorksheet(sheetName(oneCompany || !company ? agency : full.length <= 31 ? full : `${co} - ${ag}`, used), { views: [{ state: 'frozen', ySplit: 3, zoomScale: 85 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 } });
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = c.w; });
    // Row 1: title across the data columns, as "VISA UPDATE OF JAK CONSTRUCTION ,  AGENCY - BLUELINK NPL"
    ws.mergeCells(1, 1, 1, last);
    const t = ws.getCell(1, 1);
    t.value = String(guard(`VISA UPDATE OF ${company.toUpperCase()} ,  AGENCY - ${agency.toUpperCase()}`));
    t.font = { name: 'Calibri', size: 16, bold: true }; t.alignment = { horizontal: 'center', vertical: 'middle' }; t.border = box;
    ws.getRow(1).height = 24;
    // Row 3: column headings; rows 4…: candidates
    const head = ws.getRow(3);
    cols.forEach((c, i) => { const x = head.getCell(i + 1); x.value = c.h; x.font = { name: 'Cambria', size: 9, bold: true }; x.alignment = { horizontal: c.left ? 'left' : 'center', vertical: 'middle', wrapText: true }; x.border = box; x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDDEBF7' } }; });
    head.height = 18;
    list.forEach((r, n) => {
      const row = ws.getRow(4 + n);
      cols.forEach((c, i) => {
        const x = row.getCell(i + 1), v = c.k ? s(r[c.k]) : '';
        if (c.kind === 'sn') x.value = n + 1;
        else if (c.kind === 'date') { if (isDate(v)) { x.value = xlDate(v); x.numFmt = c.fmt!; } }
        else if (c.kind === 'text') { x.value = v || null; x.numFmt = '@'; } // passport / visa numbers stay text (no 3.82E+11)
        else x.value = v ? String(guard(v)) : null;
        x.font = { name: 'Cambria', size: 9 }; x.alignment = { horizontal: c.left ? 'left' : 'center', vertical: 'middle' }; x.border = box;
      });
    });
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + list.length, column: last } };
    // REPORT block one column right of the data, as in the workbook (T:U on the Master file)
    const L = last + 2, V = last + 3;
    ws.getColumn(L).width = 22; ws.getColumn(V).width = 12;
    ws.mergeCells(2, L, 2, V);
    const rep = ws.getCell(2, L); rep.value = 'REPORT'; rep.font = { name: 'Cambria', size: 14, bold: true }; rep.alignment = { horizontal: 'center' }; rep.border = box;
    reportOf(list).forEach(([label, count], i) => {
      const a = ws.getCell(3 + i, L), b = ws.getCell(3 + i, V);
      a.value = label; b.value = count;
      for (const x of [a, b]) { x.font = { name: 'Cambria', size: 11, bold: i === 0 }; x.border = box; }
      b.alignment = { horizontal: 'center' };
    });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
