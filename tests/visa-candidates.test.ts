import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import * as server from '../server/src/services/visaCandidates';
import * as vcRules from '../apps/erp/src/v6/vcRules.js';

// plain JS module of the ERP screen (typed loosely here)
const screen = vcRules as unknown as { matchVc: (r: object, f: object) => boolean; checkForm: (v: object, others: object[], today: string) => Record<string, string> };

/** Candidate Visa Data Management: the screen and the server filter alike, company / agency by record id, Create Excel keeps the Master file layout. */
const F = server.F, ID = server.IDS;
// fictional data; agency 21 and 23 share no name; 24 has the same name as 21 in another country
const rows = [
  { id: 1, [ID.company]: 11, [F.company]: 'Al Noor Construction (Dummy)', [ID.agency]: 21, [F.agency]: 'Dhaka Skilled Manpower (Dummy)', [F.name]: 'RAHIM UDDIN', [F.passport]: 'A12345678', [F.visa]: '382026000101', [F.nationality]: 'Bangladesh', [F.category]: 'Mason', [F.iol]: 'YES', [F.sol]: 'YES', [F.apply]: 'YES', [F.mer]: 'YES', [F.qvcDate]: '2026-12-02', [F.qvcUpdate]: 'Attended', [F.moi]: 'IN QVC', [F.flight]: '', [F.dob]: '1995-05-02', [F.email]: '2026-12-14' },
  { id: 2, [ID.company]: 11, [F.company]: 'Al Noor Construction (Dummy)', [ID.agency]: 22, [F.agency]: 'Himal Link Manpower (Dummy)', [F.name]: 'SURESH TAMANG', [F.passport]: '00PA00001', [F.visa]: '0382026000102', [F.nationality]: 'Nepal', [F.category]: 'LABOUR', [F.iol]: 'YES', [F.sol]: '', [F.apply]: '', [F.flight]: 'ARRIVED', [F.flightDate]: '2026-11-20', [F.remarks]: 'TICKET ISSUED' },
  { id: 3, [ID.company]: 12, [F.company]: 'Gulf Horizon Contracting (Dummy)', [ID.agency]: 23, [F.agency]: 'Chattogram Overseas Recruiting (Dummy)', [F.name]: 'KARIM HOSSAIN', [F.passport]: 'B98765432', [F.nationality]: 'SAYEM', [F.category]: 'labour', [F.iol]: 'NO', [F.flight]: 'WAITING FOR TICKET', [F.qvcUpdate]: 'Missed' },
  { id: 4, [ID.company]: 12, [F.company]: 'Gulf Horizon Contracting (Dummy)', [ID.agency]: 24, [F.agency]: 'Dhaka Skilled Manpower (Dummy)', [F.name]: 'ARJUN KC', [F.passport]: 'N55500011', [F.nationality]: 'INTRALINK', [F.category]: 'Plumber' },
];
const cases: Record<string, string>[] = [
  {}, { company: 'Al Noor Construction (Dummy)' }, { agency: '23' }, { agency: '21' }, { company: 'Al Noor Construction (Dummy)', agency: '21' }, { nationality: 'Bangladesh' }, { nationality: 'SAYEM' },
  { category: 'LABOUR' }, { name: 'tam' }, { passport: 'a123' }, { iol: 'NO' }, { sol: 'PENDING' }, { apply: 'YES' }, { qvc: 'QVC DATED' }, { qvc: 'NO QVC DATE' },
  { qvc: 'missed' }, { flight: 'NOT BOOKED' }, { flight: 'ARRIVED' }, { flightFrom: '2026-11-01', flightTo: '2026-11-30' }, { q: '0382026000102' }, { q: 'gulf' }, { q: 'intralink' },
];

describe('candidate visa filters', () => {
  it('screen and server give the same records', () => {
    for (const f of cases) expect(rows.filter((r) => screen.matchVc(r, f)).map((r) => r.id), JSON.stringify(f)).toEqual(rows.filter((r) => server.matchVc(r, f)).map((r) => r.id));
  });
  it('filters as expected', () => {
    const ids = (f: Record<string, string>) => rows.filter((r) => server.matchVc(r, f)).map((r) => r.id);
    expect(ids({ company: 'Al Noor Construction (Dummy)' })).toEqual([1, 2]);
    expect(ids({ agency: '21' })).toEqual([1]); // by agency record: id 24 has the same name in another country and is not included
    expect(ids({ company: 'Al Noor Construction (Dummy)', agency: '21' })).toEqual([1]);
    expect(ids({ company: 'Gulf Horizon Contracting (Dummy)', agency: '21' })).toEqual([]);
    expect(ids({ nationality: 'SAYEM' })).toEqual([3]);
    expect(ids({ nationality: 'INTRALINK' })).toEqual([4]);
    expect(ids({ category: 'LABOUR' })).toEqual([2, 3]);
    expect(ids({ flight: 'NOT BOOKED' })).toEqual([1, 4]);
    expect(ids({ flightFrom: '2026-11-01', flightTo: '2026-11-30' })).toEqual([2]);
  });
  it('form checks match the server rules for passport and visa numbers', () => {
    expect(screen.checkForm({ [F.passport]: 'a1 2345678' }, rows, '2026-12-24')[F.passport]).toMatch(/Already saved/);
    expect(screen.checkForm({ [F.passport]: 'AB-12' }, [], '2026-12-24')[F.passport]).toMatch(/6 to 12/);
    expect(screen.checkForm({ [F.visa]: '38E11' }, [], '2026-12-24')[F.visa]).toMatch(/Digits/);
    expect(screen.checkForm({}, [], '2026-12-24')[ID.company]).toMatch(/company/);
  });
});

/** checkVisaCandidate against a fake transaction holding these masters (reads only; the fake has no write methods). */
const masters = [
  { id: 101, register: 'Clients', data: { Company: 'Elegancia', Division: 'FM' } },
  { id: 102, register: 'Clients', data: { Company: 'Elegancia', Division: 'HR' } },
  { id: 103, register: 'Clients', data: { Company: 'Al Noor Construction (Dummy)' } },
  { id: 201, register: 'Agencies', data: { Agency: 'Sayem Overseas', Country: 'Bangladesh', Division: 'Corporate' } },
  { id: 202, register: 'Agencies', data: { Agency: 'Twin Star (Dummy)', Country: 'Nepal', Division: 'Corporate' } },
  { id: 203, register: 'Agencies', data: { Agency: 'Twin Star (Dummy)', Country: 'India', Division: 'Corporate' } },
  { id: 204, register: 'Agencies', data: { Agency: 'Demo Agency A', Country: 'Philippines', Division: 'Domestic' } },
  { id: 301, register: 'Visa Candidates', data: { [F.passport]: 'Z1234567', [F.name]: 'SAVED ONE', [F.company]: 'Elegancia' } },
];
const tx = { v6Record: { findMany: async () => masters } } as unknown as Parameters<typeof server.checkVisaCandidate>[0];
const base = { [F.name]: 'test person', [F.passport]: 'q 7654321', [F.nationality]: 'Bangladesh', [F.category]: 'Mason' };
const check = async (d: Record<string, unknown>, exceptId?: number, earlier?: Record<string, unknown>) => { const x: Record<string, unknown> = { ...base, ...d }; await server.checkVisaCandidate(tx, 'ws', x, exceptId, earlier); return x; };

describe('company and agency are existing master records, by id', () => {
  it('stores the record ids and the master spelling', async () => {
    const x = await check({ [ID.company]: 102, [ID.agency]: 201 });
    expect([x[ID.company], x[F.company], x[ID.agency], x[F.agency], x[F.name], x[F.passport]]).toEqual([102, 'Elegancia', 201, 'Sayem Overseas', 'TEST PERSON', 'Q7654321']);
  });
  it('the same company name twice: the id decides, a name alone is refused', async () => {
    expect((await check({ [ID.company]: 101, [ID.agency]: 201 }))[ID.company]).toBe(101);
    await expect(check({ [F.company]: 'Elegancia', [ID.agency]: 201 })).rejects.toThrow(/More than one company/);
    await expect(check({ [F.company]: 'al noor construction (dummy)', [F.agency]: 'sayem overseas' })).resolves.toMatchObject({ [ID.company]: 103, [ID.agency]: 201 });
    await expect(check({ [ID.company]: 103, [F.agency]: 'Twin Star (Dummy)' })).rejects.toThrow(/More than one agency/);
    expect((await check({ [ID.company]: 103, [ID.agency]: 203 }))[ID.agency]).toBe(203);
  });
  it('refuses unknown, removed, domestic or made-up records', async () => {
    await expect(check({ [ID.company]: 999, [ID.agency]: 201 })).rejects.toThrow(/not in Overseas Recruitment → Clients/);
    await expect(check({ [ID.company]: 201, [ID.agency]: 201 })).rejects.toThrow(/company/); // an agency id given as company
    await expect(check({ [ID.company]: 103, [ID.agency]: 204 })).rejects.toThrow(/agency/); // domestic agency
    await expect(check({ [ID.company]: 103, [F.agency]: 'SAYEM' })).rejects.toThrow(/not an overseas agency/); // nothing is created
    await expect(check({ [ID.company]: 'abc', [ID.agency]: 201 })).rejects.toThrow(/valid company/);
    // an entry whose agency master was removed later can still be edited without choosing another
    await expect(check({ [ID.company]: 103, [ID.agency]: 299 }, 5, { [ID.agency]: 299, [F.agency]: 'Old Agency' })).resolves.toMatchObject({ [F.agency]: 'Old Agency' });
  });
  it('nationality is free text: SAYEM / INTRALINK are kept as entered; duplicate passports refused', async () => {
    expect((await check({ [ID.company]: 103, [ID.agency]: 201, [F.nationality]: 'SAYEM' }))[F.nationality]).toBe('SAYEM');
    await expect(check({ [ID.company]: 103, [ID.agency]: 201, [F.passport]: 'z1234567' })).rejects.toThrow(/already saved for SAVED ONE/);
    await expect(check({ [ID.company]: 103, [ID.agency]: 201, [F.passport]: 'z1234567' }, 301)).resolves.toBeTruthy();
  });
  it('shows the current master names (rename in Clients / Agencies shows everywhere)', () => {
    const m = { clients: new Map([[11, { Company: 'Renamed Co' }]]), agencies: new Map<number, Record<string, unknown>>() };
    expect(server.resolveVc(rows[0], m)[F.company]).toBe('Renamed Co');
    expect(server.resolveVc(rows[0], m)[F.agency]).toBe('Dhaka Skilled Manpower (Dummy)'); // master gone: stored name
  });
});

describe('Create Excel', () => {
  it('one sheet per company + agency record, Master file columns, text numbers, real dates, report counts', async () => {
    const buf = await server.visaExcel(rows, { by: 'test' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const names = wb.worksheets.map((w) => w.name);
    expect(names.length).toBe(4); // agency 21 and 24 share a name but are different records: separate sheets
    expect(names.every((n) => n.length <= 31)).toBe(true);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(4);
    expect(names[0]).toBe('Al Noor Cons - Dhaka Skilled Ma');
    const one = new ExcelJS.Workbook();
    await one.xlsx.load((await server.visaExcel(rows.slice(0, 2), { by: 'test' })) as unknown as ArrayBuffer);
    expect(one.worksheets.map((w) => w.name)).toEqual(['Dhaka Skilled Manpower (Dummy)', 'Himal Link Manpower (Dummy)']); // one company: named by agency
    const bd = wb.worksheets[0], np = wb.worksheets[1];
    expect(bd.getCell('A1').value).toBe('VISA UPDATE OF AL NOOR CONSTRUCTION (DUMMY) ,  AGENCY - DHAKA SKILLED MANPOWER (DUMMY)');
    expect((bd.getRow(3).values as unknown[]).slice(1, 20)).toEqual(['SN', 'NAME', 'PP NO', 'I.O.L', 'S.O.L', 'APPLY VISA', 'DOB', 'visa num', 'NATIONALITY', 'CATEGORY', 'QVC DATE', 'QVC UPDATE', 'MER', 'MOI DETAILS', 'FLIGHT DATE', 'REMARKS', 'FLIGHT', 'AGENCY', 'UPDATE OF EMAIL']);
    expect((np.getRow(3).values as unknown[]).slice(1, 19)).toEqual(['SN', 'NAME', 'PP NO', 'I.O.L', 'S.O.L', 'APPLY VISA', 'DOB', 'visa num', 'NATIONALITY', 'CATEGORY', 'QVC DATE', 'QVC UPDATE', 'MOI DETAILS', 'FLIGHT DATE', 'REMARKS', 'FLIGHT', 'AGENCY', 'UPDATE OF EMAIL']);
    const r = bd.getRow(4);
    expect(r.getCell(1).value).toBe(1);
    expect(r.getCell(3).value).toBe('A12345678');
    expect(r.getCell(8).value).toBe('382026000101');
    expect(r.getCell(8).numFmt).toBe('@');
    expect((r.getCell(7).value as Date).toISOString().slice(0, 10)).toBe('1995-05-02');
    expect((r.getCell(11).value as Date).toISOString().slice(0, 10)).toBe('2026-12-02');
    expect(r.getCell(18).value).toBe('Dhaka Skilled Manpower (Dummy)');
    // leading zeros kept (text cells)
    expect(np.getRow(4).getCell(3).value).toBe('00PA00001');
    expect(np.getRow(4).getCell(8).value).toBe('0382026000102');
    expect(np.getRow(4).getCell(3).numFmt).toBe('@');
    // nationality as entered
    expect(wb.worksheets[2].getRow(4).getCell(9).value).toBe('SAYEM');
    // REPORT block two columns right of the data
    expect(np.getCell(3, 20).value).toBe('TOTAL CANDIDATE');
    expect(np.getCell(3, 21).value).toBe(1);
    expect(np.getCell(10, 20).value).toBe('ARRIVED');
    expect(np.getCell(10, 21).value).toBe(1);
    expect(np.getCell(9, 21).value).toBe(1); // TICKET SCHEDULE from the remarks, as in the workbook
  });
});

describe('who can use Candidate Visa Data Management', async () => {
  const { v6Access } = await import('../server/src/services/v6Access');
  const { allowedPages } = await import('../apps/erp/src/v6/schema.js');
  it('Corporate and Management only (server rights and menu)', () => {
    const can = (role: string) => { const a = v6Access({ id: 1, role })!; return [a.canRead('Visa Candidates'), a.canWrite('Visa Candidates')]; };
    for (const r of ['md', 'nitija', 'staff', 'rec_admin', 'rec_team']) expect(can(r), r).toEqual([true, true]);
    for (const r of ['mkt_admin', 'mkt_exec', 'dom_team', 'fin_team']) expect(can(r), r).toEqual([false, false]);
    for (const r of ['Management', 'Corporate']) expect(allowedPages(r)).toContain('Candidate Visa Data Management');
    for (const r of ['Sales', 'Domestic', 'Finance']) expect(allowedPages(r)).not.toContain('Candidate Visa Data Management');
  });
});
