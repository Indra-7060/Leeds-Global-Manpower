import ExcelJS from 'exceljs';
import type { Prisma, Tx } from '../db';
import { badRequest } from '../lib/errors';
import { nextNumber } from './numbering';
import { VC, F as VF, IDS as VIDS, isDate, tidyVcFields } from './visaCandidates';

/**
 * Corporate → Visa Processing workflow (client request "Complete Workflow Automation"):
 *  • Add Record starts from the Order ID: the order's trade lines (Job Orders entries) with the agencies allocated to each line
 *    (Agency Allocations, linked by the Agencies record id). A Visa Processing entry keeps the ids of its job order line, agency and
 *    — when it came from Candidate Visa Data Management — its candidate record; company, order, trade, nationality and agency are
 *    copied from the line on every save, so a wrong combination cannot be saved.
 *  • Candidate IDs are given by the server ("CND-<company initials>-0001", the style of the existing records and order IDs).
 *  • Candidates are added in one operation (selected from Candidate Visa Data Management or typed in), and the visa update
 *    workbook made by Candidate Visa Data Management can be imported (preview first, then import).
 * Everything is stored in the existing V6 registers (table v6_records); no new table.
 */
export const VP = 'Visa Processing', JO = 'Job Orders', AA = 'Agency Allocations', QVC = 'QVC Appointments', FD = 'Flight & Deployment', WR = 'Warranty';
export const LINK = { line: 'Job Order Line ID', agency: 'Agency ID', candidate: 'Visa Candidate ID' } as const;
export const VISA_STATUSES = ['Selected', 'Documents pending', 'Sent to client', 'Visa applied', 'Ready for QVC', 'QVC fees paid', 'QVC processing', 'Ready to print', 'Visa printed', 'Flight booked', 'Deployed', 'On hold', 'Rejected'];
export const FLIGHT_STATUSES = ['Ticket requested', 'Ticket booked', 'Departed', 'Arrived', 'Handed over', 'Cancelled'];
const VP_DATES = ['Passport expiry', 'Date of birth', 'Selection date', 'Client submission date', 'QVC appointment date', 'RTP date', 'Visa issue date', 'Visa expiry', 'Status date'];
/** Recruitment details of a line shown in the Order Summary (the Job Orders fields, in the form's order). */
export const LINE_DETAILS = ['Selection method', 'Approval number', 'Approval date', 'Sponsor ID', 'Salary', 'Food', 'Accommodation', 'Transport', 'Experience', 'Age range', 'Gender',
  'Food allowance', 'Duty hours', 'Overtime', 'Confirmation date', 'Contract period', 'Trade test', 'Expected deployment'];

type Row = Record<string, unknown>;
export type Rec = { id: number; d: Row };
export const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim());
const low = (v: unknown) => s(v).toLowerCase().replace(/\s+/g, ' ');
export const same = (a: unknown, b: unknown) => low(a) === low(b);
const num = (v: unknown) => Number(v) || 0;
const pp = (v: unknown) => s(v).replace(/\s+/g, '').toUpperCase();
const sameTrade = (a: unknown, b: unknown) => { const x = low(a).replace(/s$/, ''), y = low(b).replace(/s$/, ''); return !!x && (x === y || (['labor', 'labour'].includes(x) && ['labor', 'labour'].includes(y))); };
export const qatarToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });

export type Regs = Record<string, Rec[]>;
export async function loadRegs(tx: Tx, ws: string, regs: string[]): Promise<Regs> {
  const rows = await tx.v6Record.findMany({ where: { workspace: ws, register: { in: regs }, archivedAt: null, key: null }, orderBy: { id: 'asc' }, select: { id: true, register: true, data: true } });
  const out: Regs = Object.fromEntries(regs.map((r) => [r, []]));
  for (const x of rows) out[x.register].push({ id: x.id, d: (x.data as Row) ?? {} });
  return out;
}

/* ── Job order lines ── */
export type LineAgency = { agencyId: number; agency: string; allocated: number; processed: number; remaining: number };
export type OrderLine = { lineId: number; company: string; division: string; orderId: string; trade: string; nationality: string; quantity: number; processed: number; remaining: number; details: Record<string, string>; agencies: LineAgency[] };

/** A Visa Processing entry belongs to a line by its saved line id; older entries (no id) by company, order, trade and nationality. */
const onLine = (v: Row, l: OrderLine) => (s(v[LINK.line]) ? Number(v[LINK.line]) === l.lineId
  : same(v.Company, l.company) && same(v['Order ID'], l.orderId) && same(v.Trade, l.trade) && same(v.Nationality, l.nationality));
const onAgency = (v: Row, a: LineAgency) => (s(v[LINK.agency]) ? Number(v[LINK.agency]) === a.agencyId : same(v.Agency, a.agency));

/**
 * Every trade line (Job Orders entry) with the agencies allocated to it: the line's Agency Allocations (company, order, trade and
 * nationality alike), else the line's own agency. Agencies are matched to their Agencies record (name + the line's nationality);
 * an allocation whose agency is not an overseas agency for that nationality is not offered.
 */
export function orderLines(g: Regs): OrderLine[] {
  const overseas = (g.Agencies ?? []).filter((a) => a.d.Division !== 'Domestic');
  const byName = (name: unknown, country: unknown) => { const m = overseas.filter((a) => same(a.d.Agency, name) && (!s(country) || same(a.d.Country, country))); return m.length === 1 ? m[0] : null; };
  const vps = g[VP] ?? [];
  return (g[JO] ?? []).filter((j) => s(j.d['Order ID']) && s(j.d.Company)).map((j) => {
    const d = j.d;
    const line: OrderLine = { lineId: j.id, company: s(d.Company), division: s(d.Division), orderId: s(d['Order ID']), trade: s(d.Trade), nationality: s(d.Nationality), quantity: num(d.Quantity), processed: 0, remaining: 0, details: Object.fromEntries(LINE_DETAILS.map((k) => [k, s(d[k])])), agencies: [] };
    const list = new Map<number, LineAgency>();
    const add = (ag: Rec | null | undefined, qty: number) => {
      if (!ag) return;
      const cur = list.get(ag.id);
      if (cur) cur.allocated += qty; else list.set(ag.id, { agencyId: ag.id, agency: s(ag.d.Agency), allocated: qty, processed: 0, remaining: 0 });
    };
    const allocs = (g[AA] ?? []).filter((a) => same(a.d.Company, d.Company) && same(a.d['Order ID'], d['Order ID']) && same(a.d.Trade, d.Trade) && same(a.d.Nationality, d.Nationality));
    for (const a of allocs) add(byName(a.d.Agency, d.Nationality), num(a.d['Allocated quantity']));
    const own = s(d[LINK.agency]) ? overseas.find((a) => a.id === Number(d[LINK.agency])) : s(d.Agency) ? byName(d.Agency, d.Nationality) : null;
    if (own && !list.has(own.id)) add(own, allocs.length ? 0 : line.quantity);
    line.agencies = [...list.values()];
    const mine = vps.filter((v) => onLine(v.d, line));
    line.processed = mine.length;
    line.remaining = Math.max(0, line.quantity - line.processed);
    for (const a of line.agencies) { a.processed = mine.filter((v) => onAgency(v.d, a)).length; a.remaining = Math.max(0, a.allocated - a.processed); }
    return line;
  });
}

/* ── Candidate IDs ── */
/** Company initials of the existing IDs (JO-GH-… / CND-GH-… for "Gulf Horizon Contracting"): first letters of the first two words. */
export function companyCode(company: string) {
  const words = company.replace(/\([^)]*\)/g, ' ').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  const code = words.length >= 2 ? words[0][0] + words[1][0] : (words[0] ?? 'XX').slice(0, 2);
  return code.toUpperCase().padEnd(2, 'X');
}
const ID_REGS = [VP, 'Candidate Sourcing', FD, QVC, WR, 'Client Submissions'];
/** Hands out Candidate IDs for one transaction: the next free number per company code (counter row, skips numbers already used). */
export function candidateIds(tx: Tx, ws: string, g: Regs) {
  const used = new Set<string>();
  for (const r of ID_REGS) for (const x of g[r] ?? []) if (s(x.d['Candidate ID'])) used.add(s(x.d['Candidate ID']).toUpperCase());
  const maxOf = (code: string) => {
    let m = 0;
    const re = new RegExp(`^CND-${code}-(\\d+)`);
    for (const id of used) { const x = re.exec(id); if (x) m = Math.max(m, Number(x[1])); }
    return m;
  };
  return async (company: string) => {
    const code = companyCode(company), kind = `v6-candidate-${code}`, max = maxOf(code);
    let n = await nextNumber(tx, ws, kind, max + 1);
    if (n <= max) { n = max + 1; await tx.counter.update({ where: { workspace_kind: { workspace: ws, kind } }, data: { next: n + 1 } }); }
    const id = `CND-${code}-${String(n).padStart(4, '0')}`;
    used.add(id);
    return id;
  };
}

/* ── One Visa Processing entry ── */
/**
 * Tidies and checks a Visa Processing entry against the registers in `g` (create: no exceptId). With a job order line id the line's
 * company / division / order / trade / nationality and the chosen agency are copied onto the entry; without one, an Order ID that
 * exists in Job Orders must be used with its own company, trade and allocated agency (the entry is then linked). Duplicate
 * Candidate IDs and passports are refused. Throws the message the form shows.
 */
export function applyVpRules(g: Regs, lines: OrderLine[], d: Row, exceptId?: number, earlier?: Row | null) {
  for (const k of ['Candidate ID', 'Name', 'Company', 'Division', 'Order ID', 'Trade', 'Nationality', 'Agency', 'Visa number', 'Status', 'Remarks']) if (typeof d[k] === 'string' || d[k] === undefined) d[k] = s(d[k]);
  d.Passport = pp(d.Passport);
  const changed = (k: string) => !earlier || s(earlier[k]) !== s(d[k]);
  for (const k of VP_DATES) if (s(d[k]) && changed(k) && !isDate(s(d[k]))) throw badRequest(`${k}: enter a valid date.`);
  if (s(d.Status) && changed('Status') && !VISA_STATUSES.includes(s(d.Status))) throw badRequest('Status: choose a status from the list.');
  if (s(d.Passport) && changed('Passport') && !/^[A-Z0-9]{6,12}$/.test(s(d.Passport))) throw badRequest('Passport: 6 to 12 letters and digits, no spaces or symbols.');

  const given = (k: string) => s(d[k]) !== '';
  if (given(LINK.line)) {
    const id = Number(d[LINK.line]), agencyId = Number(d[LINK.agency]);
    const line = lines.find((l) => l.lineId === id);
    const unchanged = earlier && Number(earlier[LINK.line]) === id && Number(earlier[LINK.agency]) === agencyId;
    if (!line) { if (unchanged) return; throw badRequest('The selected job order line is not in Job Orders any more. Select the order again.'); }
    const ag = line.agencies.find((a) => a.agencyId === agencyId);
    if (!ag && !unchanged) throw badRequest(`Select an agency allocated to the ${line.trade} line of order ${line.orderId}.`);
    Object.assign(d, { [LINK.line]: line.lineId, Company: line.company, Division: line.division, 'Order ID': line.orderId, Trade: line.trade, Nationality: line.nationality });
    if (ag) Object.assign(d, { [LINK.agency]: ag.agencyId, Agency: ag.agency });
    for (const k of ['Selection method', 'Approval number', 'Sponsor ID']) if (!given(k)) d[k] = line.details[k] ?? '';
  } else if (!earlier || ['Company', 'Order ID', 'Trade', 'Nationality', 'Agency'].some((k) => !same(d[k], earlier[k]))) {
    const ofOrder = lines.filter((l) => same(l.orderId, d['Order ID']));
    if (given('Order ID') && ofOrder.length) {
      const co = ofOrder.filter((l) => same(l.company, d.Company));
      if (!co.length) throw badRequest(`Order ${s(d['Order ID'])} belongs to ${ofOrder[0].company}, not ${s(d.Company) || 'this company'}.`);
      const tr = co.filter((l) => (!given('Trade') || same(l.trade, d.Trade)) && (!given('Nationality') || same(l.nationality, d.Nationality)));
      if (!tr.length) throw badRequest(`Order ${s(d['Order ID'])} has no ${s(d.Trade)}${given('Nationality') ? ` (${s(d.Nationality)})` : ''} line.`);
      if (tr.length === 1 && given('Agency')) {
        const ag = tr[0].agencies.find((a) => same(a.agency, d.Agency));
        if (!ag) throw badRequest(`${s(d.Agency)} is not allocated to the ${tr[0].trade} line of order ${tr[0].orderId}.`);
        Object.assign(d, { [LINK.line]: tr[0].lineId, [LINK.agency]: ag.agencyId, Division: s(d.Division) || tr[0].division, Nationality: tr[0].nationality, Trade: tr[0].trade, Agency: ag.agency });
      }
    }
  }
  if (given(LINK.candidate) && (!earlier || Number(earlier[LINK.candidate]) !== Number(d[LINK.candidate])) && !(g[VC] ?? []).some((x) => x.id === Number(d[LINK.candidate]))) throw badRequest('The linked candidate is not in Candidate Visa Data Management any more.');
  const others = (g[VP] ?? []).filter((x) => x.id !== exceptId);
  if (given('Candidate ID')) {
    const dup = others.find((x) => same(x.d['Candidate ID'], d['Candidate ID']));
    if (dup) throw badRequest(`Candidate ID ${s(d['Candidate ID'])} is already used for ${s(dup.d.Name) || 'another candidate'}.`);
  }
  if (given('Passport')) {
    const dup = others.find((x) => pp(x.d.Passport) === d.Passport);
    if (dup) throw badRequest(`Passport ${s(d.Passport)} is already in Visa Processing (${s(dup.d['Candidate ID'])} ${s(dup.d.Name)}).`);
  }
}

/** /commit hook: create or edit of a Visa Processing entry (the Candidate ID is given here when left blank). */
export async function checkVisaProcessing(tx: Tx, ws: string, d: Row, exceptId?: number, earlier?: Row | null) {
  const g = await loadRegs(tx, ws, [...new Set([...ID_REGS, JO, AA, 'Agencies', VC])]);
  applyVpRules(g, orderLines(g), d, exceptId, earlier);
  if (!s(d['Candidate ID'])) {
    if (earlier && s(earlier['Candidate ID'])) throw badRequest('Candidate ID cannot be cleared.');
    d['Candidate ID'] = await candidateIds(tx, ws, g)(s(d.Company));
  }
}

/* ── Candidate Visa Data → Visa Processing / QVC / Flight ── */
const rank = (st: string) => VISA_STATUSES.indexOf(st);
/** Stage the visa update sheet shows for a candidate (never moves an entry back, never changes On hold / Rejected). */
export function stageFromVc(vc: Row): string {
  if (['TICKET ISSUED', 'ARRIVED'].includes(s(vc[VF.flight]).toUpperCase())) return 'Flight booked';
  if (s(vc[VF.moi]).toUpperCase() === 'RTP') return 'Ready to print';
  if (s(vc[VF.moi]).toUpperCase() === 'IN QVC') return 'QVC processing';
  if (s(vc[VF.apply]).toUpperCase() === 'YES') return 'Visa applied';
  return 'Selected';
}
const raised = (cur: string, next: string) => (!cur ? next : ['On hold', 'Rejected'].includes(cur) || rank(next) <= rank(cur) ? cur : next);
export const FLIGHT_OF: Record<string, string> = { 'WAITING FOR TICKET': 'Ticket requested', 'TICKET ISSUED': 'Ticket booked', ARRIVED: 'Arrived' };

type Plan = { creates: { register: string; data: Row; ref?: string }[]; updates: Map<number, Row> };
const put = (plan: Plan, rec: Rec, patch: Row) => {
  if (rec.id < 0) { Object.assign(rec.d, patch); return; } // made earlier in this plan: its data goes in with the create
  const next = { ...(plan.updates.get(rec.id) ?? rec.d), ...patch };
  if (JSON.stringify(next) !== JSON.stringify(rec.d)) { plan.updates.set(rec.id, next); rec.d = next; }
};
/** Fills only what the sheet has (an empty cell never clears a saved value). */
const filled = (patch: Row) => Object.fromEntries(Object.entries(patch).filter(([, v]) => s(v) !== ''));

/** QVC appointment and flight of a candidate from its visa update values (existing entries updated, new ones made). */
function syncQvcFlight(g: Regs, plan: Plan, vp: Row, vc: Row) {
  const cid = s(vp['Candidate ID']);
  if (!cid) return;
  const base = { Company: s(vp.Company), 'Candidate ID': cid, Agency: s(vp.Agency), Nationality: s(vp.Nationality) };
  if (s(vc[VF.qvcDate])) {
    const q = (g[QVC] ?? []).find((x) => same(x.d['Candidate ID'], cid));
    if (q) put(plan, q, filled({ 'Appointment date': vc[VF.qvcDate] }));
    else { const data = { ...base, 'QVC payer': s(vp['QVC payer']) || 'Client', 'QVC status': 'Pending', 'Payment date': '', Reference: '', 'Appointment date': s(vc[VF.qvcDate]), Centre: '', 'Medical status': '', Biometrics: '', 'Contract status': '', Documents: '' }; plan.creates.push({ register: QVC, data }); (g[QVC] ??= []).push({ id: -1, d: data }); }
  }
  const status = FLIGHT_OF[s(vc[VF.flight]).toUpperCase()] ?? '';
  if (s(vc[VF.flightDate]) || status) {
    const f = (g[FD] ?? []).find((x) => same(x.d['Candidate ID'], cid));
    if (f) {
      const keep = ['Departed', 'Handed over', 'Cancelled'].includes(s(f.d.Status)) && status !== 'Arrived'; // a later stage typed in the register stays
      put(plan, f, filled({ Departure: vc[VF.flightDate], Status: keep ? '' : status }));
    } else {
      const data = { ...base, Airline: '', 'Flight number': '', PNR: '', Departure: s(vc[VF.flightDate]), Arrival: '', Status: status || 'Ticket requested', 'Ticket cost': '', Division: s(vp.Division), 'Order ID': s(vp['Order ID']), 'Departure airport': '', 'Arrival airport': '', 'Departure time': '', 'Arrival time': '', 'Handover date': '', 'Pickup contact': '', Documents: '' };
      plan.creates.push({ register: FD, data }); (g[FD] ??= []).push({ id: -1, d: data });
    }
  }
}

/** The Visa Processing values a candidate brings (only filled ones, so a re-import never clears what was typed in the register). */
const vpFromVc = (vc: Row) => filled({ Name: vc[VF.name], Passport: vc[VF.passport], 'Date of birth': vc[VF.dob], 'Visa number': vc[VF.visa], 'QVC appointment date': vc[VF.qvcDate], Remarks: vc[VF.remarks] });

function newVp(line: OrderLine, ag: LineAgency, today: string, extra: Row): Row {
  return {
    'Candidate ID': '', Name: '', Company: line.company, Division: line.division, 'Order ID': line.orderId, Trade: line.trade, Nationality: line.nationality, Agency: ag.agency, Passport: '',
    'Selection method': line.details['Selection method'] ?? '', 'Approval number': line.details['Approval number'] ?? '', 'Sponsor ID': line.details['Sponsor ID'] ?? '', 'Application number': '', 'Visa number': '',
    Status: 'Selected', 'Status date': today, 'QVC payer': 'Client', 'QVC status': 'Pending', 'Visa payer': 'Client', 'Visa payment': 'Pending', 'Passport expiry': '', 'Date of birth': '', 'Selection date': today,
    'Client submission date': '', 'QVC reference': '', 'QVC appointment date': '', 'RTP date': '', 'Visa issue date': '', 'Visa expiry': '', Remarks: '', Documents: '',
    [LINK.line]: line.lineId, [LINK.agency]: ag.agencyId, ...extra,
  };
}

/** Writes a plan: new Candidate Visa Data entries first (their ids go on the Visa Processing entries), then the rest. */
async function writePlan(tx: Tx, ws: string, userId: number, plan: Plan, vcRefs: Map<string, Row>) {
  const vcNew = plan.creates.filter((c) => c.register === VC);
  if (vcNew.length) {
    await tx.v6Record.createMany({ data: vcNew.map((c) => ({ workspace: ws, register: VC, data: c.data as Prisma.InputJsonValue, createdById: userId })) });
    const saved = await tx.v6Record.findMany({ where: { workspace: ws, register: VC, archivedAt: null, key: null }, select: { id: true, data: true } });
    const byPp = new Map(saved.map((x) => [pp((x.data as Row)?.[VF.passport]), x.id]));
    for (const [ref, vp] of vcRefs) vp[LINK.candidate] = byPp.get(ref);
  }
  const rest = plan.creates.filter((c) => c.register !== VC);
  if (rest.length) await tx.v6Record.createMany({ data: rest.map((c) => ({ workspace: ws, register: c.register, data: c.data as Prisma.InputJsonValue, createdById: userId })) });
  for (const [id, data] of plan.updates) await tx.v6Record.update({ where: { id }, data: { data: data as Prisma.InputJsonValue } });
}

/* ── Add candidates to an order line in one operation ── */
export type AddInput = { lineId: number; agencyId: number; status?: string; candidateIds?: number[]; manual?: Row[] };
export type AddResult = { created: { id: string; name: string }[]; skipped: { name: string; reason: string }[] };
export async function addCandidates(tx: Tx, ws: string, userId: number, input: AddInput): Promise<AddResult> {
  const g = await loadRegs(tx, ws, [...new Set([...ID_REGS, JO, AA, 'Agencies', 'Clients', VC])]);
  const lines = orderLines(g), today = qatarToday();
  const line = lines.find((l) => l.lineId === input.lineId);
  if (!line) throw badRequest('Select an order and its trade line.');
  const ag = line.agencies.find((a) => a.agencyId === input.agencyId);
  if (!ag) throw badRequest(`Select an agency allocated to the ${line.trade} line.`);
  const status = s(input.status) || 'Selected';
  if (!VISA_STATUSES.includes(status)) throw badRequest('Status: choose a status from the list.');
  const nextId = candidateIds(tx, ws, g);
  const plan: Plan = { creates: [], updates: new Map() }, out: AddResult = { created: [], skipped: [] }, vcRefs = new Map<string, Row>();
  const take = async (vc: Row | null, typed: Row, label: string, newVc?: Row) => {
    const d = newVp(line, ag, today, { ...typed, Status: status });
    try { applyVpRules(g, lines, d); } catch (e) { out.skipped.push({ name: label, reason: (e as Error).message }); return; }
    d['Candidate ID'] = await nextId(line.company);
    plan.creates.push({ register: VP, data: d });
    (g[VP] ??= []).push({ id: -1, d });
    if (vc) syncQvcFlight(g, plan, d, vc);
    // a manual entry also goes to Candidate Visa Data Management (the client's visa update sheet), linked by passport
    if (newVc) { plan.creates.push({ register: VC, data: newVc }); (g[VC] ??= []).push({ id: -2, d: newVc }); vcRefs.set(pp(newVc[VF.passport]), d); }
    out.created.push({ id: s(d['Candidate ID']), name: s(d.Name) });
  };
  const clients = (g.Clients ?? []).filter((c) => same(c.d.Company, line.company));
  const client = clients.length === 1 ? clients[0] : clients.find((c) => same(c.d.Division, line.division)) ?? null;
  for (const id of [...new Set(input.candidateIds ?? [])]) {
    const vc = (g[VC] ?? []).find((x) => x.id === id);
    if (!vc) { out.skipped.push({ name: `#${id}`, reason: 'Not in Candidate Visa Data Management any more.' }); continue; }
    if (Number(vc.d[VIDS.agency]) !== ag.agencyId) { out.skipped.push({ name: s(vc.d[VF.name]), reason: `Saved under agency ${s(vc.d[VF.agency])}, not ${ag.agency}.` }); continue; }
    if (s(vc.d[VF.nationality]) && !same(vc.d[VF.nationality], line.nationality)) { out.skipped.push({ name: s(vc.d[VF.name]), reason: `Nationality ${s(vc.d[VF.nationality])} does not match the ${line.nationality} line.` }); continue; }
    if ((g[VP] ?? []).some((x) => Number(x.d[LINK.candidate]) === id)) { out.skipped.push({ name: s(vc.d[VF.name]), reason: 'Already in Visa Processing.' }); continue; }
    await take(vc.d, { ...vpFromVc(vc.d), [LINK.candidate]: id, Status: raised(status, stageFromVc(vc.d)) }, s(vc.d[VF.name]));
  }
  for (const m of input.manual ?? []) {
    const typed = filled({ Name: s(m.Name).toUpperCase(), Passport: m.Passport, 'Date of birth': m['Date of birth'], 'Passport expiry': m['Passport expiry'], 'Visa number': m['Visa number'], 'Visa expiry': m['Visa expiry'], Remarks: m.Remarks });
    if (!s(typed.Name)) { out.skipped.push({ name: '(no name)', reason: 'Enter the candidate name.' }); continue; }
    const passport = pp(typed.Passport);
    const vc = passport ? (g[VC] ?? []).find((x) => pp(x.d[VF.passport]) === passport) : undefined;
    if (vc) {
      // already in Candidate Visa Data Management: link to it as if it had been ticked in the list
      if (Number(vc.d[VIDS.agency]) !== ag.agencyId) { out.skipped.push({ name: s(typed.Name), reason: `Passport ${passport} is saved for agency ${s(vc.d[VF.agency])} in Candidate Visa Data Management, not ${ag.agency}.` }); continue; }
      if ((g[VP] ?? []).some((x) => Number(x.d[LINK.candidate]) === vc.id)) { out.skipped.push({ name: s(typed.Name), reason: `Passport ${passport} is already in Visa Processing.` }); continue; }
      await take(vc.d, { ...vpFromVc(vc.d), ...typed, [LINK.candidate]: vc.id, Status: raised(status, stageFromVc(vc.d)) }, s(typed.Name));
      continue;
    }
    let newVc: Row | undefined;
    if (passport && client) {
      newVc = filled({ [VF.name]: typed.Name, [VF.passport]: passport, [VF.dob]: typed['Date of birth'], [VF.visa]: typed['Visa number'], [VF.remarks]: typed.Remarks,
        [VF.company]: line.company, [VIDS.company]: client.id, [VF.agency]: ag.agency, [VIDS.agency]: ag.agencyId, [VF.nationality]: line.nationality, [VF.category]: line.trade });
      try { tidyVcFields(newVc); } catch { newVc = undefined; }
    }
    await take(null, typed, s(typed.Name), newVc);
  }
  await writePlan(tx, ws, userId, plan, vcRefs);
  return out;
}

/* ── Excel import (the visa update workbook made by Candidate Visa Data Management) ── */
const HEADERS: Record<string, string> = {
  NAME: VF.name, CANDIDATENAME: VF.name, PPNO: VF.passport, PASSPORT: VF.passport, PASSPORTNO: VF.passport, PASSPORTNUMBER: VF.passport, IOL: VF.iol, SOL: VF.sol, APPLYVISA: VF.apply,
  DOB: VF.dob, DATEOFBIRTH: VF.dob, VISANUM: VF.visa, VISANO: VF.visa, VISANUMBER: VF.visa, NATIONALITY: VF.nationality, CATEGORY: VF.category, TRADE: VF.category, CATEGORYTRADE: VF.category,
  QVCDATE: VF.qvcDate, QVCUPDATE: VF.qvcUpdate, MER: VF.mer, MOIDETAILS: VF.moi, MOI: VF.moi, FLIGHTDATE: VF.flightDate, REMARKS: VF.remarks, FLIGHT: VF.flight, FLIGHTSTATUS: VF.flight,
  AGENCY: VF.agency, UPDATEOFEMAIL: VF.email, COMPANY: VF.company,
};
const DATE_KEYS: string[] = [VF.dob, VF.qvcDate, VF.flightDate, VF.email];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const hkey = (v: unknown) => s(v).toUpperCase().replace(/[^A-Z0-9]/g, '');
const iso = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : ''; };
/** Date text of a cell as YYYY-MM-DD (Excel dates, 2026-12-30, 30-12-2026, 30/12/2026, 30-Dec-26, 30 Dec 2026); other text is kept as it is. */
export function dateText(v: string): string {
  const t = v.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return iso(+m[1], +m[2], +m[3]) || t;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(t);
  if (m) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return iso(y, +m[2], +m[1]) || t; }
  m = /^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{2,4})$/.exec(t);
  if (m && MONTHS.includes(m[2].toLowerCase())) { const y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; return iso(y, MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]) || t; }
  return t;
}
function cellText(c: ExcelJS.Cell, key: string): string {
  const v = c.value as unknown;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as { richText?: { text: string }[]; result?: unknown; text?: string; error?: string };
    if (o.richText) return o.richText.map((x) => x.text).join('').trim();
    if (o.result instanceof Date) return o.result.toISOString().slice(0, 10);
    if (o.result !== undefined) return s(o.result);
    if (o.text !== undefined) return s(o.text);
    return '';
  }
  if (typeof v === 'number' && DATE_KEYS.includes(key) && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10); // a date stored as a serial number
  if (typeof v === 'number' && (key === VF.passport || key === VF.visa)) return s(c.text) || String(v); // the cell's number format keeps leading zeros (e.g. 00000)
  return s(v);
}
const YN = (v: string) => { const u = v.toUpperCase(); return u === 'Y' ? 'YES' : u === 'N' ? 'NO' : ['PENDING', '-', 'NA', 'N/A'].includes(u) ? '' : u; };

export type ImportRow = { key: string; sheet: string; row: number; data: Row };
/** Candidate rows of every worksheet: headings found by name, title "VISA UPDATE OF <company> , AGENCY - <agency>" for missing columns; totals, the REPORT block, repeated headings, serial numbers and empty rows are left out. */
export async function readVisaWorkbook(buf: Buffer): Promise<{ rows: ImportRow[]; sheets: string[] }> {
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw badRequest('Choose an Excel workbook (.xlsx).');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw badRequest('The file could not be read as an Excel workbook (.xlsx).'); }
  const rows: ImportRow[] = [], sheets: string[] = [];
  for (const ws of wb.worksheets.slice(0, 60)) {
    let headRow = 0, cols: [number, string][] = [], title = { company: '', agency: '' };
    for (let r = 1; r <= Math.min(ws.rowCount, 15) && !headRow; r++) {
      const row = ws.getRow(r), found: [number, string][] = [];
      row.eachCell({ includeEmpty: false }, (c, col) => {
        const k = HEADERS[hkey(c.value)];
        if (k && !found.some((x) => x[1] === k)) found.push([col, k]);
        const m = /VISA UPDATE OF\s+(.+?)\s*,\s*AGENCY\s*[-–]\s*(.+)$/i.exec(s(c.value));
        if (m) title = { company: /^ALL COMPANIES$/i.test(m[1].trim()) ? '' : m[1].trim(), agency: /^ALL AGENCIES$/i.test(m[2].trim()) ? '' : m[2].trim() };
      });
      if (found.some((x) => x[1] === VF.name) && found.some((x) => x[1] === VF.passport)) { headRow = r; cols = found; }
    }
    if (!headRow) continue;
    sheets.push(ws.name);
    for (let r = headRow + 1; r <= Math.min(ws.rowCount, headRow + 5000); r++) {
      const row = ws.getRow(r), d: Row = {};
      for (const [col, k] of cols) d[k] = cellText(row.getCell(col), k);
      const name = s(d[VF.name]);
      const texts: string[] = []; row.eachCell({ includeEmpty: false }, (c) => { texts.push(s(c.text ?? c.value)); });
      // empty, repeated heading, report summary / total row or a title repeated further down
      if (!name || hkey(name) === 'NAME' || /^\d+([.,]\d+)?$/.test(name) || texts.some((x) => /^(TOTAL|GRAND TOTAL|SUB ?TOTAL|SUMMARY|TOTAL CANDIDATES|COUNT)\b/i.test(x) || /VISA UPDATE OF/i.test(x))) continue;
      for (const k of DATE_KEYS) if (s(d[k])) d[k] = dateText(s(d[k]));
      for (const k of [VF.iol, VF.sol, VF.apply, VF.mer]) d[k] = YN(s(d[k]));
      for (const k of [VF.moi, VF.flight]) d[k] = s(d[k]).replace(/\s+/g, ' ').toUpperCase();
      if (!s(d[VF.company])) d[VF.company] = title.company;
      if (!s(d[VF.agency])) d[VF.agency] = title.agency;
      rows.push({ key: `${ws.name}!${r}`, sheet: ws.name, row: r, data: d });
    }
  }
  if (!sheets.length) throw badRequest('No candidate sheet found: the workbook needs the NAME and PP NO headings (as in the Candidate Visa Data Management Excel).');
  return { rows, sheets };
}

export const groupKey = (d: Row) => [low(d[VF.company]), low(d[VF.agency]), low(d[VF.category])].join('|');
export type Combo = { lineId: number; agencyId: number };
export type PreviewRow = { key: string; sheet: string; row: number; data: Row; group: string; error: string; duplicate: boolean; vcId: number | null; vpId: number | null };
export type PreviewGroup = { key: string; company: string; agency: string; category: string; rows: number; auto: Combo | null; suggestions: Combo[] };

/** Field check of a sheet row (company / agency / nationality / trade come from the chosen order line when the sheet leaves them blank). */
function rowError(d: Row): string {
  const x = { ...d, [VF.company]: s(d[VF.company]) || '-', [VF.agency]: s(d[VF.agency]) || '-', [VF.nationality]: s(d[VF.nationality]) || '-', [VF.category]: s(d[VF.category]) || '-' };
  try { tidyVcFields(x); return ''; } catch (e) { return (e as Error).message; }
}

/** Preview: each row checked and matched (existing candidate / Visa Processing entry by passport), rows grouped by company + agency + trade with the order line(s) that fit. */
export function previewImport(g: Regs, lines: OrderLine[], rows: ImportRow[]): { rows: PreviewRow[]; groups: PreviewGroup[] } {
  const seen = new Set<string>(), groups = new Map<string, PreviewGroup>();
  const out = rows.map((r) => {
    const passport = pp(r.data[VF.passport]), group = groupKey(r.data);
    const duplicate = !!passport && seen.has(passport);
    if (passport) seen.add(passport);
    const vc = (g[VC] ?? []).find((x) => pp(x.d[VF.passport]) === passport), vp = (g[VP] ?? []).find((x) => passport && pp(x.d.Passport) === passport);
    if (!groups.has(group)) {
      const d = r.data;
      const fits: Combo[] = lines.filter((l) => same(l.company, d[VF.company]) && (!s(d[VF.category]) || sameTrade(l.trade, d[VF.category])) && (!s(d[VF.nationality]) || same(l.nationality, d[VF.nationality])))
        .flatMap((l) => l.agencies.filter((a) => same(a.agency, d[VF.agency])).map((a) => ({ lineId: l.lineId, agencyId: a.agencyId })));
      const ofCompany: Combo[] = fits.length ? fits : lines.filter((l) => same(l.company, d[VF.company])).flatMap((l) => l.agencies.map((a) => ({ lineId: l.lineId, agencyId: a.agencyId })));
      groups.set(group, { key: group, company: s(d[VF.company]), agency: s(d[VF.agency]), category: s(d[VF.category]), rows: 0, auto: fits.length === 1 ? fits[0] : null, suggestions: ofCompany });
    }
    groups.get(group)!.rows++;
    return { ...r, group, error: rowError(r.data), duplicate, vcId: vc?.id ?? null, vpId: vp?.id ?? null };
  });
  return { rows: out, groups: [...groups.values()] };
}

export type ImportInput = { rows: { key: string; data: Row }[]; mapping: Record<string, Combo>; existing: 'update' | 'skip'; file?: string };
export type ImportResult = { candidatesCreated: number; candidatesUpdated: number; created: number; updated: number; skipped: { key: string; reason: string }[] };
const VC_KEYS = Object.values(VF) as string[];

/**
 * Import: every row checked again here; a row is saved only with an order line chosen for its group. Candidate Visa Data
 * Management gets the full row (new candidate, or the filled cells of an existing one), Visa Processing the entry linked to it
 * (new, or updated / skipped as chosen), QVC Appointments and Flight & Deployment the appointment and flight. Nothing is
 * created for an unknown company or agency; the same workbook imported again updates (or skips) instead of adding twice.
 */
export async function importRows(tx: Tx, ws: string, userId: number, input: ImportInput): Promise<ImportResult> {
  const g = await loadRegs(tx, ws, [...new Set([...ID_REGS, JO, AA, 'Agencies', 'Clients', VC])]);
  const lines = orderLines(g), today = qatarToday(), nextId = candidateIds(tx, ws, g);
  const plan: Plan = { creates: [], updates: new Map() }, vcRefs = new Map<string, Row>();
  const res: ImportResult = { candidatesCreated: 0, candidatesUpdated: 0, created: 0, updated: 0, skipped: [] };
  const seen = new Set<string>();
  for (const r of input.rows) {
    const skip = (reason: string) => res.skipped.push({ key: r.key, reason });
    const d: Row = Object.fromEntries(VC_KEYS.map((k) => [k, s(r.data?.[k])]));
    const passport = pp(d[VF.passport]);
    if (!passport || !s(d[VF.name])) { skip('Candidate name and passport number are needed.'); continue; }
    if (seen.has(passport)) { skip(`Passport ${passport} appears more than once in the workbook (first row kept).`); continue; }
    seen.add(passport);
    const combo = input.mapping[groupKey(d)];
    const line = combo && lines.find((l) => l.lineId === Number(combo.lineId));
    const ag = line && line.agencies.find((a) => a.agencyId === Number(combo.agencyId));
    if (!line || !ag) { skip('No order line chosen for this company / agency / trade.'); continue; }
    if (s(d[VF.nationality]) && !same(d[VF.nationality], line.nationality)) { skip(`Nationality ${s(d[VF.nationality])} does not match the ${line.trade} (${line.nationality}) line of order ${line.orderId}.`); continue; }
    if (s(d[VF.company]) && !same(d[VF.company], line.company)) { skip(`Company ${s(d[VF.company])} is not the company of order ${line.orderId} (${line.company}).`); continue; }
    if (s(d[VF.agency]) && !same(d[VF.agency], ag.agency)) { skip(`Agency ${s(d[VF.agency])} is not the agency chosen (${ag.agency}) for the ${line.trade} line of order ${line.orderId}.`); continue; }
    const clients = (g.Clients ?? []).filter((c) => same(c.d.Company, line.company));
    const client = clients.length === 1 ? clients[0] : clients.find((c) => same(c.d.Division, line.division)) ?? null;
    if (!client) { skip(`${line.company} is ${clients.length ? 'saved more than once' : 'not saved'} in Overseas Recruitment → Clients. Add or correct it there first.`); continue; }
    // Candidate Visa Data Management entry (full sheet row)
    const vc = (g[VC] ?? []).find((x) => pp(x.d[VF.passport]) === passport);
    if (vc && (Number(vc.d[VIDS.agency]) !== ag.agencyId)) { skip(`Passport ${passport} is saved for agency ${s(vc.d[VF.agency])} in Candidate Visa Data Management, not ${ag.agency}.`); continue; }
    const vp = (g[VP] ?? []).find((x) => pp(x.d.Passport) === passport || (vc && Number(x.d[LINK.candidate]) === vc.id));
    if (vp && input.existing === 'skip') { skip(`Already in Visa Processing (${s(vp.d['Candidate ID'])}) — skipped as chosen.`); continue; }
    if (vp && s(vp.d[LINK.line]) && Number(vp.d[LINK.line]) !== line.lineId) { skip(`Already in Visa Processing under another order line (${s(vp.d['Order ID'])} / ${s(vp.d.Trade)}).`); continue; }
    if (vp && !s(vp.d[LINK.line]) && !same(vp.d.Company, line.company)) { skip(`Already in Visa Processing for ${s(vp.d.Company)}.`); continue; }
    const vcData: Row = { ...(vc?.d ?? {}), ...filled(d), [VF.company]: line.company, [VIDS.company]: client.id, [VF.agency]: ag.agency, [VIDS.agency]: ag.agencyId,
      [VF.nationality]: s(d[VF.nationality]) || s(vc?.d[VF.nationality]) || line.nationality, [VF.category]: s(d[VF.category]) || s(vc?.d[VF.category]) || line.trade };
    try { tidyVcFields(vcData); } catch (e) { skip((e as Error).message); continue; }
    // Visa Processing entry linked to it
    const vpData: Row = vp ? { ...vp.d, ...vpFromVc(vcData), Status: raised(s(vp.d.Status), stageFromVc(vcData)), [LINK.line]: line.lineId, [LINK.agency]: ag.agencyId, ...(vc ? { [LINK.candidate]: vc.id } : {}) }
      : newVp(line, ag, today, { ...vpFromVc(vcData), Status: stageFromVc(vcData), ...(vc ? { [LINK.candidate]: vc.id } : {}) });
    try { applyVpRules(g, lines, vpData, vp?.id, vp?.d); } catch (e) { skip((e as Error).message); continue; }
    if (vc) { put(plan, vc, vcData); res.candidatesUpdated++; }
    else { plan.creates.push({ register: VC, data: vcData }); (g[VC] ??= []).push({ id: -2, d: vcData }); vcRefs.set(passport, vpData); res.candidatesCreated++; }
    if (vp) { put(plan, vp, vpData); res.updated++; }
    else { vpData['Candidate ID'] = await nextId(line.company); plan.creates.push({ register: VP, data: vpData }); (g[VP] ??= []).push({ id: -1, d: vpData }); res.created++; }
    syncQvcFlight(g, plan, vpData, vcData);
  }
  await writePlan(tx, ws, userId, plan, vcRefs);
  return res;
}

/* ── Keeping the linked registers in step after a save (/commit) ── */
/** Same value under two names: QVC Appointments ↔ Visa Processing. */
const QVC_VP: [string, string][] = [['Appointment date', 'QVC appointment date'], ['QVC status', 'QVC status'], ['QVC payer', 'QVC payer'], ['Reference', 'QVC reference']];
/** Flight & Deployment status → the visa update sheet's FLIGHT value. */
const FLIGHT_TO_VC: Record<string, string> = { 'Ticket requested': 'WAITING FOR TICKET', 'Ticket booked': 'TICKET ISSUED', Departed: 'TICKET ISSUED', Arrived: 'ARRIVED', 'Handed over': 'ARRIVED' };
/** Flight & Deployment status → the Visa Processing stage it means (raised only, never moved back). */
const FLIGHT_STAGE: Record<string, string> = { 'Ticket booked': 'Flight booked', Departed: 'Flight booked', Arrived: 'Flight booked', 'Handed over': 'Deployed' };
export type Saved = { register: string; id: number; before: Row | null; after: Row };
/** QVC Appointments → the visa update sheet's QVC UPDATE (Scheduled / Attended / Missed / N/A). */
export function qvcUpdateOf(q: Row): string {
  const m = s(q['Medical status']).toLowerCase();
  if (/cancel/.test(m)) return 'N/A';
  if (/miss|absent|no.?show/.test(m)) return 'Missed';
  if (/\b(un)?fit\b|complet|done|attend/.test(m)) return 'Attended';
  if (!m && isDate(s(q['Appointment date']))) return 'Scheduled';
  return '';
}
/** QVC UPDATE → QVC Appointments medical status, only while that is still empty (a typed Fit / Unfit is never replaced). */
const MEDICAL_OF: Record<string, string> = { ATTENDED: 'Attended', MISSED: 'Missed' };

/**
 * After the entries of one save are written: a QVC appointment, flight or visa update typed in one register is copied to the
 * same candidate's entries in the others (Visa Processing ↔ QVC Appointments ↔ Flight & Deployment ↔ Candidate Visa Data
 * Management), matched by Candidate ID (and the candidate link / passport for Candidate Visa Data). Only the values changed in
 * this save are copied; a value the same save also typed in the other entry is left as typed; empty values never clear the other side.
 */
export async function syncLinked(tx: Tx, ws: string, userId: number, saved: Saved[]) {
  const mine = saved.filter((x) => [VP, QVC, FD, VC].includes(x.register));
  if (!mine.length) return 0;
  const g = await loadRegs(tx, ws, [VP, QVC, FD, VC]);
  const typed = new Map<number, Set<string>>();
  for (const x of mine) typed.set(x.id, new Set([...new Set([...Object.keys(x.after), ...Object.keys(x.before ?? {})])].filter((k) => s(x.before?.[k]) !== s(x.after[k]))));
  const plan: Plan = { creates: [], updates: new Map() };
  const patch = (rec: Rec | undefined, p: Row) => {
    if (!rec) return;
    const keep = typed.get(rec.id);
    const q = Object.fromEntries(Object.entries(p).filter(([k, v]) => s(v) !== '' && !keep?.has(k) && s(rec.d[k]) !== s(v)));
    if (Object.keys(q).length) put(plan, rec, q);
  };
  const byCid = (reg: string, cid: unknown) => (s(cid) ? (g[reg] ?? []).find((x) => same(x.d['Candidate ID'], cid)) : undefined);
  const vcOfVp = (v?: Rec) => v && ((g[VC] ?? []).find((c) => c.id === Number(v.d[LINK.candidate])) ?? (s(v.d.Passport) ? (g[VC] ?? []).find((c) => pp(c.d[VF.passport]) === pp(v.d.Passport)) : undefined));
  const vpOfVc = (c: Rec) => (g[VP] ?? []).find((v) => Number(v.d[LINK.candidate]) === c.id) ?? (s(c.d[VF.passport]) ? (g[VP] ?? []).find((v) => pp(v.d.Passport) === pp(c.d[VF.passport])) : undefined);
  for (const x of mine) {
    const rec = (g[x.register] ?? []).find((r) => r.id === x.id);
    if (!rec) continue;
    const ch = typed.get(x.id)!, d = rec.d;
    if (x.register === QVC) {
      const vp = byCid(VP, d['Candidate ID']);
      patch(vp, Object.fromEntries(QVC_VP.filter(([q]) => ch.has(q)).map(([q, v]) => [v, d[q]])));
      if (ch.has('Appointment date')) patch(vcOfVp(vp), { [VF.qvcDate]: d['Appointment date'] });
      if (ch.has('Appointment date') || ch.has('Medical status')) patch(vcOfVp(vp), { [VF.qvcUpdate]: qvcUpdateOf(d) });
    } else if (x.register === VP) {
      const p = Object.fromEntries(QVC_VP.filter(([, v]) => ch.has(v)).map(([q, v]) => [q, d[v]]));
      const q = byCid(QVC, d['Candidate ID']);
      let qRow: Row | null = q ? { ...q.d, ...filled(p) } : null;
      if (q) patch(q, p);
      else if (ch.has('QVC appointment date') && isDate(s(d['QVC appointment date'])) && s(d['Candidate ID'])) {
        const data = { Company: s(d.Company), 'Candidate ID': s(d['Candidate ID']), Agency: s(d.Agency), Nationality: s(d.Nationality), 'QVC payer': s(d['QVC payer']) || 'Client', 'QVC status': s(d['QVC status']) || 'Pending', 'Payment date': '', Reference: s(d['QVC reference']), 'Appointment date': s(d['QVC appointment date']), Centre: '', 'Medical status': '', Biometrics: '', 'Contract status': '', Documents: '' };
        plan.creates.push({ register: QVC, data }); (g[QVC] ??= []).push({ id: -1, d: data }); qRow = data;
      }
      if (ch.has('QVC appointment date')) patch(vcOfVp(rec), { [VF.qvcDate]: d['QVC appointment date'], [VF.qvcUpdate]: qRow ? qvcUpdateOf(qRow) : '' });
    } else if (x.register === FD) {
      const vp = byCid(VP, d['Candidate ID']), vc = vcOfVp(vp);
      if (ch.has('Departure')) patch(vc, { [VF.flightDate]: d.Departure });
      if (ch.has('Status') && FLIGHT_TO_VC[s(d.Status)]) patch(vc, { [VF.flight]: FLIGHT_TO_VC[s(d.Status)] });
      if (vp && ch.has('Status') && FLIGHT_STAGE[s(d.Status)]) patch(vp, { Status: raised(s(vp.d.Status), FLIGHT_STAGE[s(d.Status)]) });
    } else if (x.register === VC) {
      const vp = vpOfVc(rec);
      if (!vp) continue;
      if (ch.has(VF.qvcDate)) patch(vp, { 'QVC appointment date': d[VF.qvcDate] });
      const part: Row = {};
      for (const k of [VF.qvcDate, VF.flight, VF.flightDate]) if (ch.has(k)) part[k] = d[k];
      if (Object.keys(part).length) {
        // existing QVC / flight entries follow; new ones are made as when the candidate was added
        const cid = s(vp.d['Candidate ID']);
        const q = byCid(QVC, cid), f = byCid(FD, cid);
        if (q && part[VF.qvcDate] !== undefined) { patch(q, { 'Appointment date': part[VF.qvcDate] }); delete part[VF.qvcDate]; }
        if (f && (part[VF.flight] !== undefined || part[VF.flightDate] !== undefined)) {
          const status = FLIGHT_OF[s(part[VF.flight]).toUpperCase()] ?? '';
          const keep = ['Departed', 'Handed over', 'Cancelled'].includes(s(f.d.Status)) && status !== 'Arrived';
          patch(f, { Departure: part[VF.flightDate] ?? '', Status: keep ? '' : status });
          delete part[VF.flight]; delete part[VF.flightDate];
        }
        if (Object.keys(part).length) syncQvcFlight(g, plan, vp.d, part);
      }
      if (ch.has(VF.qvcUpdate)) {
        const q = byCid(QVC, vp.d['Candidate ID']), med = MEDICAL_OF[s(d[VF.qvcUpdate]).toUpperCase()];
        if (q && med && !s(q.d['Medical status'])) patch(q, { 'Medical status': med });
      }
      if (ch.has(VF.flight) || ch.has(VF.moi) || ch.has(VF.apply)) patch(vp, { Status: raised(s(vp.d.Status), stageFromVc(d)) });
    }
  }
  await writePlan(tx, ws, userId, plan, new Map());
  return plan.updates.size + plan.creates.length;
}
