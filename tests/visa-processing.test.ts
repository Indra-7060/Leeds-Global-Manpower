import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { F, IDS, visaExcel } from '../server/src/services/visaCandidates';
import { applyVpRules, companyCode, orderLines, previewImport, qvcUpdateOf, readVisaWorkbook, type Regs } from '../server/src/services/visaProcessing';
import { computeReminders } from '../server/src/services/visaReminders';

/** Corporate → Visa Processing: order lines, Candidate IDs, Excel import and the reminders — fictional data only. */
const rec = (id: number, d: Record<string, unknown>) => ({ id, d });
const base = (): Regs => ({
  Agencies: [rec(21, { Agency: 'SAYEM DUMMY', Country: 'Bangladesh', Division: 'Construction' }), rec(22, { Agency: 'INTRALINK DUMMY', Country: 'Bangladesh', Division: 'Construction' })],
  Clients: [rec(11, { Company: 'Al Noor Construction (Dummy)', Division: 'Construction' })],
  'Job Orders': [
    rec(101, { Company: 'Al Noor Construction (Dummy)', Division: 'Construction', 'Order ID': 'JO-AN-1 (Dummy)', Trade: 'Mason', Nationality: 'Bangladesh', Quantity: '5', Agency: 'SAYEM DUMMY', 'Agency ID': 21, Salary: '1400' }),
    rec(102, { Company: 'Al Noor Construction (Dummy)', Division: 'Construction', 'Order ID': 'JO-AN-1 (Dummy)', Trade: 'Labour', Nationality: 'Bangladesh', Quantity: '6', Agency: 'SAYEM DUMMY', 'Agency ID': 21 }),
  ],
  'Agency Allocations': [
    rec(201, { Company: 'Al Noor Construction (Dummy)', 'Order ID': 'JO-AN-1 (Dummy)', Trade: 'Labour', Nationality: 'Bangladesh', Agency: 'SAYEM DUMMY', 'Allocated quantity': '2' }),
    rec(202, { Company: 'Al Noor Construction (Dummy)', 'Order ID': 'JO-AN-1 (Dummy)', Trade: 'Labour', Nationality: 'Bangladesh', Agency: 'INTRALINK DUMMY', 'Allocated quantity': '4' }),
  ],
  'Visa Processing': [rec(301, { 'Candidate ID': 'CND-AN-0001', Name: 'A', Company: 'Al Noor Construction (Dummy)', 'Order ID': 'JO-AN-1 (Dummy)', Trade: 'Labour', Nationality: 'Bangladesh', Agency: 'INTRALINK DUMMY', 'Agency ID': 22, 'Job Order Line ID': 102, Passport: 'P1' })],
  'Visa Candidates': [], 'Flight & Deployment': [], 'QVC Appointments': [], Warranty: [],
});

describe('order lines', () => {
  it('one line per trade, agencies from the allocations, never the first agency for every trade', () => {
    const lines = orderLines(base());
    expect(lines.map((l) => [l.trade, l.agencies.map((a) => [a.agency, a.allocated, a.processed, a.remaining])])).toEqual([
      ['Mason', [['SAYEM DUMMY', 5, 0, 5]]],
      ['Labour', [['SAYEM DUMMY', 2, 0, 2], ['INTRALINK DUMMY', 4, 1, 3]]],
    ]);
    expect(lines[0].details.Salary).toBe('1400');
  });
  it('a linked entry takes the line fields and refuses an agency of another line', () => {
    const g = base(), lines = orderLines(g);
    const d: Record<string, unknown> = { Name: 'B', 'Job Order Line ID': 101, 'Agency ID': 21, Company: 'Wrong Co' };
    applyVpRules(g, lines, d);
    expect([d.Company, d.Trade, d['Order ID'], d.Agency]).toEqual(['Al Noor Construction (Dummy)', 'Mason', 'JO-AN-1 (Dummy)', 'SAYEM DUMMY']);
    expect(() => applyVpRules(g, lines, { Name: 'C', 'Job Order Line ID': 101, 'Agency ID': 22 })).toThrow(/agency/i);
    expect(() => applyVpRules(g, lines, { Name: 'D', 'Job Order Line ID': 102, 'Agency ID': 21, Passport: 'p1' })).toThrow(/passport/i);
  });
  it('Candidate ID code follows JO-GH / CND-GH', () => {
    expect(companyCode('Gulf Horizon Contracting (Dummy)')).toBe('GH');
    expect(companyCode('Doha Facility Services Co. (Dummy)')).toBe('DF');
    expect(companyCode('Al Noor Construction (Dummy)')).toBe('AN');
  });
});

describe('Excel import', () => {
  const vc = (i: number, extra: Record<string, unknown> = {}) => ({ id: i, [IDS.company]: 11, [F.company]: 'Al Noor Construction (Dummy)', [IDS.agency]: 21, [F.agency]: 'SAYEM DUMMY', [F.name]: `DUMMY PERSON ${i}`, [F.passport]: `A000000${i}`, [F.visa]: `00${i}77001`, [F.nationality]: 'Bangladesh', [F.category]: 'Mason', [F.iol]: 'YES', [F.qvcDate]: '2026-12-29', [F.dob]: '1990-01-0' + i, ...extra });
  it('reads a generated workbook back: every sheet, leading zeros, dates; duplicates across sheets marked', async () => {
    const one = await visaExcel([vc(1), vc(2), vc(3, { [IDS.agency]: 22, [F.agency]: 'INTRALINK DUMMY', [F.category]: 'Labour' })], { by: 'test' });
    // a second copy of the first sheet (like a Master File + agency sheet) and report rows must not create duplicates
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(one as unknown as ArrayBuffer);
    const src = wb.worksheets[0], copy = wb.addWorksheet('Master File');
    src.eachRow((row, n) => { copy.getRow(n).values = row.values as ExcelJS.CellValue[]; });
    copy.addRow([]); copy.addRow(['TOTAL', 2]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { rows, sheets } = await readVisaWorkbook(buf);
    expect(sheets.length).toBe(3);
    const p = rows.find((r) => r.data[F.passport] === "A0000001")!;
    expect(p.data[F.visa]).toBe('00177001');
    expect(p.data[F.qvcDate]).toBe('2026-12-29');
    expect(p.data[F.dob]).toBe('1990-01-01');
    const pv = previewImport(base(), orderLines(base()), rows);
    expect(pv.rows.filter((r) => !r.duplicate && !r.error).length).toBe(3);
    expect(pv.rows.filter((r) => r.duplicate).length).toBe(2);
    const mason = pv.groups.find((x) => /mason/i.test(x.category))!;
    expect(mason.auto).toEqual({ lineId: 101, agencyId: 21 });
    const labour = pv.groups.find((x) => /labour/i.test(x.category))!;
    expect(labour.auto).toEqual({ lineId: 102, agencyId: 22 });
  });
});

describe('reminders (Qatar dates)', () => {
  const today = '2026-12-25';
  const regs = (fd: Record<string, unknown>[] = [], vp: Record<string, unknown> = {}, extra: Partial<Regs> = {}): Regs => ({ ...base(), 'Visa Processing': [rec(301, { 'Candidate ID': 'CND-AN-0001', Name: 'A', Status: 'Visa applied', ...vp })], 'Flight & Deployment': fd.map((d, i) => rec(400 + i, { 'Candidate ID': 'CND-AN-0001', ...d })), ...extra });
  const of = (g: Regs, type: string) => computeReminders(g, new Set(), today).filter((r) => r.type === type);
  it('flight on 30 Dec reminds on 29 Dec', () => {
    const r = of(regs([{ Departure: '2026-12-30', Status: 'Ticket booked' }]), 'Flight');
    expect(r.map((x) => [x.remindOn, x.bucket])).toEqual([['2026-12-29', 'upcoming']]);
    expect(computeReminders(regs([{ Departure: '2026-12-30', Status: 'Ticket booked' }]), new Set(), '2026-12-29').find((x) => x.type === 'Flight')?.bucket).toBe('today');
    expect(computeReminders(regs([{ Departure: '2026-12-30', Status: 'Ticket booked' }]), new Set(), '2026-12-31').find((x) => x.type === 'Flight')?.bucket).toBe('overdue');
    expect(of(regs([{ Departure: '2026-12-30', Status: 'Cancelled' }]), 'Flight')).toEqual([]);
    expect(of(regs([{ Departure: '2026-12-30', Status: 'Arrived' }]), 'Flight')).toEqual([]);
    expect(of(regs([{ Departure: '', Status: 'Ticket booked' }]), 'Flight')).toEqual([]);
  });
  it('expiry thresholds give one current reminder; an upcoming document is not overdue', () => {
    const v = of(regs([], { 'Visa expiry': '2027-01-05' }), 'Visa Expiry');
    expect(v.map((x) => [x.bucket, x.note])).toEqual([['today', '15-day visa expiry reminder']]);
    expect(of(regs([], { 'Passport expiry': '2027-06-01' }), 'Passport Expiry').map((x) => x.bucket)).toEqual(['today']);
    expect(of(regs([], { 'Passport expiry': '2028-06-01' }), 'Passport Expiry')).toEqual([]);
    expect(of(regs([], { 'Visa expiry': '2026-12-20' }), 'Visa Expiry').map((x) => x.bucket)).toEqual(['overdue']);
    expect(of(regs([], { 'Visa expiry': '2027-01-05', Status: 'Deployed' }), 'Visa Expiry')).toEqual([]);
  });
  it('QVC 1 day before, RTP immediately, warranty 30/7, mark done', () => {
    const g = regs([], { Status: 'Ready to print', 'RTP date': '2026-12-24' }, { 'QVC Appointments': [rec(500, { 'Candidate ID': 'CND-AN-0002', 'Appointment date': '2026-12-26' })], Warranty: [rec(600, { Department: 'Corporate', 'Candidate ID': 'CND-AN-0001', 'Expiry date': '2027-01-01', Status: 'Active' }), rec(601, { Department: 'Domestic', 'Expiry date': '2027-01-01' })] });
    const all = computeReminders(g, new Set(), today);
    expect(all.filter((x) => x.type === 'QVC Appointment').map((x) => x.bucket)).toEqual(['today']);
    expect(all.filter((x) => x.type === 'Ready to Print').map((x) => x.bucket)).toEqual(['today']);
    const w = all.filter((x) => x.type === 'Warranty Expiry');
    expect(w.map((x) => x.note)).toEqual(['7-day warranty expiry reminder']);
    expect(computeReminders(g, new Set([w[0].key]), today).some((x) => x.type === 'Warranty Expiry')).toBe(false);
    g['QVC Appointments'][0].d['Medical status'] = 'Fit';
    expect(computeReminders(g, new Set(), today).some((x) => x.type === 'QVC Appointment')).toBe(false);
  });
});

describe('QVC UPDATE from QVC Appointments', () => {
  it('maps the medical status', () => {
    expect(qvcUpdateOf({ 'Medical status': 'Fit' })).toBe('Attended');
    expect(qvcUpdateOf({ 'Medical status': 'Unfit' })).toBe('Attended');
    expect(qvcUpdateOf({ 'Medical status': 'Cancelled' })).toBe('N/A');
    expect(qvcUpdateOf({ 'Medical status': 'Missed' })).toBe('Missed');
    expect(qvcUpdateOf({ 'Medical status': '', 'Appointment date': '2026-12-29' })).toBe('Scheduled');
    expect(qvcUpdateOf({ 'Medical status': 'Pending review' })).toBe('');
  });
});
