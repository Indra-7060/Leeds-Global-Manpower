import { badRequest } from '../lib/errors';
import type { Tx } from '../db';

/**
 * Professional Recruitment (client change: Local Requirements → Local Placements → Payment Tracker).
 *
 * Stored in the existing V6 registers (no new tables):
 *   • Local Requirements: the prototype fields plus Food, "Fee basis details", "Expected joining date", "Recruiter ID"
 *     (an Employees entry of category "Professional Recruiter"), "Qualification certificates" and "Requirement files".
 *     "Payment days" holds the number of days (30 / 60 / 90 or any positive whole number).
 *   • Local Placements: the prototype fields plus "Requirement ID" (the Local Requirements entry), candidate name and contact,
 *     the requirement terms copied when the placement is made (so later changes to the requirement do not change it) and
 *     "Placement fee" (the agreed fee in QAR). "Joining date" is the Actual Joining Date.
 *   • Payments received: Finance → Money Received saves a cash69 entry with module "Professional" and allocations to payment
 *     references ("PR-<placement id>"). Older Local Collections entries count against the placement with the same company and
 *     candidate ID. The Payment Tracker is calculated from these records each time — there is no second ledger.
 *
 * Payment Due Date = Actual Joining Date + Payment Days (calendar days), per placement. Placements without an actual joining
 * date, cancelled placements and placements without payment days are not tracked. A placement without an agreed fee is shown
 * as "Fee required" and left out of every amount (never counted as zero).
 */
export const LR = 'Local Requirements';
export const LP = 'Local Placements';
export const EMP = 'Employees';
export const RECRUITER = 'Professional Recruiter';
export const EMP_CATEGORIES = ['Sales', 'Corporate', RECRUITER, 'Domestic', 'Finance', 'Management'] as const;
export const FEE_BASIS = ['Half-basis', 'Full-basis', 'Other'] as const;
export const LR_DOCS = 'Requirement files';
export const LR_DOC_TYPES = ['Computer Card', 'Sponsor ID', 'Visa Approval Copy', 'CR (Commercial Registration)', 'Signed Contract (Company / Agency)'] as const;
export const LR_CERTS = 'Qualification certificates';
export const MAX_CERTS = 5;
export const PLACEMENT_STATUS = ['Selected', 'Joined', 'Cancelled'] as const;
export const PR_METHODS = ['Cash', 'Bank transfer', 'Cheque'] as const;
export const refOf = (placementId: number) => `PR-${placementId}`;

type D = Record<string, unknown>;
const s = (v: unknown) => String(v ?? '').trim();
const same = (a: unknown, b: unknown) => s(a).toLowerCase() === s(b).toLowerCase();
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
const money = (v: unknown) => { const t = s(v).replace(/,/g, ''); if (!t) return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
/** Positive whole number of days, or null ("30", "30 days", 45). */
export const daysOf = (v: unknown) => { const m = /^(\d+)(\s*days?)?$/i.exec(s(v)); const n = m ? Number(m[1]) : NaN; return Number.isInteger(n) && n > 0 && n <= 3650 ? n : null; };
/** Today in the company's business timezone (Qatar). */
export const qatarToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' });
export const addDays = (date: string, n: number) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const diffDays = (a: string, b: string) => Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** The agreed fee of a placement: "Placement fee", else the prototype's Salary basis amount × Fee multiplier; null = unknown. */
export function feeOf(p: D): number | null {
  const fee = money(p['Placement fee']);
  if (fee !== null) return fee;
  const amount = money(p['Salary basis amount']), mult = money(p['Fee multiplier']);
  return amount !== null && mult !== null && amount > 0 && mult > 0 ? r2(amount * mult) : null;
}

type Rec = { id: number; data: unknown; createdAt?: Date };
export type Receipt = { date: string; amount: number; ref: string; method: string; remarks: string; source: 'Money Received' | 'Local Collections'; receiptId: number };
export type TrackerRow = {
  ref: string; placementId: number; requirementId: number | null; requirementRef: string; company: string; candidate: string; candidateId: string;
  position: string; recruiter: string; joiningDate: string; paymentDays: number; terms: string; dueDate: string; feeBasis: string;
  fee: number | null; received: number; outstanding: number | null; status: 'Pending' | 'Partially Paid' | 'Paid' | 'Overdue' | 'Fee required';
  partial: boolean; bucket: 'upcoming' | 'today' | 'overdue' | 'later' | null; days: number; remarks: string; history: Receipt[];
};

/** Payment tracking rows, from placements, requirements and receipts (each placement once). */
export function trackerRows(input: { placements: Rec[]; requirements: Rec[]; receipts: Rec[]; collections: Rec[] }, today = qatarToday()): TrackerRow[] {
  const reqs = new Map(input.requirements.map((x) => [x.id, (x.data as D) ?? {}]));
  const byRef = new Map<string, Receipt[]>();
  for (const x of input.receipts) {
    const d = (x.data as D) ?? {};
    if (d.kind !== 'Received' || d.module !== 'Professional') continue;
    for (const a of (Array.isArray(d.alloc) ? d.alloc : []) as D[]) {
      const amount = money(a.amount);
      if (!a.receivable || !amount) continue;
      (byRef.get(String(a.receivable)) ?? byRef.set(String(a.receivable), []).get(String(a.receivable))!)
        .push({ date: s(d.date), amount, ref: s(d.ref), method: s(d.method), remarks: s(d.remarks), source: 'Money Received', receiptId: x.id });
    }
  }
  const rows: TrackerRow[] = [];
  for (const x of input.placements) {
    const p = (x.data as D) ?? {};
    const joining = s(p['Joining date']), days = daysOf(p['Payment days']);
    if (!isDate(joining) || !days || same(p.Status, 'Cancelled')) continue;
    const reqId = Number(p['Requirement ID']) || null, req = reqId ? reqs.get(reqId) ?? {} : {};
    const ref = refOf(x.id), fee = feeOf(p);
    const history = [...(byRef.get(ref) ?? [])];
    for (const c of input.collections) { // older Local Collections against the same company and candidate
      const d = (c.data as D) ?? {}, amount = money(d.Amount);
      if (amount && s(p['Candidate ID']) && same(d.Company, p.Company) && same(d['Candidate ID'], p['Candidate ID'])) history.push({ date: s(d.Date), amount, ref: s(d.Reference), method: s(d.Method), remarks: '', source: 'Local Collections', receiptId: c.id });
    }
    history.sort((a, b) => a.date.localeCompare(b.date) || a.receiptId - b.receiptId);
    const received = r2(history.reduce((t, h) => t + h.amount, 0));
    const dueDate = addDays(joining, days), left = diffDays(dueDate, today);
    const outstanding = fee === null ? null : r2(Math.max(fee - received, 0));
    const open = outstanding !== null && outstanding > 0;
    const status = fee === null ? 'Fee required' : !open ? 'Paid' : left < 0 ? 'Overdue' : received > 0 ? 'Partially Paid' : 'Pending';
    const bucket = !open ? null : left < 0 ? 'overdue' : left === 0 ? 'today' : left <= 7 ? 'upcoming' : 'later';
    const feeBasis = s(p['Fee basis']) === 'Other' ? `Other — ${s(p['Fee basis details'])}` : s(p['Fee basis']);
    rows.push({
      ref, placementId: x.id, requirementId: reqId, requirementRef: s(p['Order ID']) || s(req['Order ID']), company: s(p.Company),
      candidate: s(p['Candidate name']) || s(p['Candidate ID']), candidateId: s(p['Candidate ID']), position: s(p.Position) || s(req.Position),
      recruiter: s(p.Recruiter) || s(req.Recruiter), joiningDate: joining, paymentDays: days, terms: [30, 60, 90].includes(days) ? `${days} Days` : `Other (${days} days)`,
      dueDate, feeBasis, fee, received, outstanding, status, partial: open && received > 0, bucket, days: left, remarks: s(p.Remarks), history,
    });
  }
  return rows;
}

export async function loadTracker(tx: Tx, ws: string) {
  const get = (register: string) => tx.v6Record.findMany({ where: { workspace: ws, register, archivedAt: null, key: null }, select: { id: true, data: true } });
  const [placements, requirements, receipts, collections] = await Promise.all([get(LP), get(LR), get('cash69'), get('Local Collections')]);
  return trackerRows({ placements, requirements, receipts, collections });
}

const fileList = (v: unknown, max: number, what: string) => {
  if (v === undefined) return;
  if (!Array.isArray(v) || v.length > max || v.some((x) => !x || typeof x !== 'object' || !Number.isInteger((x as D).id) || typeof (x as D).name !== 'string')) throw badRequest(`Up to ${max} ${what}.`);
};
const docMap = (v: unknown) => {
  if (v === undefined) return;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw badRequest('Invalid requirement documents.');
  for (const [k, x] of Object.entries(v as D)) {
    if (!(LR_DOC_TYPES as readonly string[]).includes(k)) throw badRequest(`Unknown document type: ${k}`);
    if (x !== undefined && (!x || typeof x !== 'object' || !Number.isInteger((x as D).id))) throw badRequest(`Invalid ${k} document.`);
  }
};
const kept = (d: D, earlier: D | null | undefined, k: string) => !!earlier && s(earlier[k]) === s(d[k]);

async function recruiterOf(tx: Tx, ws: string, d: D, earlier: D | null | undefined) {
  const raw = d['Recruiter ID'];
  if (raw === undefined || raw === '' || raw === null) return;
  const id = Number(raw);
  const e = Number.isInteger(id) ? await tx.v6Record.findFirst({ where: { id, workspace: ws, register: EMP } }) : null;
  const ed = (e?.data as D) ?? {};
  if (!e || !same(ed.Category, RECRUITER)) throw badRequest('Select a recruiter from the list.');
  if ((e.archivedAt || !same(ed.Status, 'Active')) && !kept(d, earlier, 'Recruiter ID')) throw badRequest(`${s(ed.Employee)} is not an active recruiter. Select an active recruiter.`);
  d['Recruiter ID'] = id; d.Recruiter = s(ed.Employee);
}

/** Local Requirements add / edit: fee basis, payment days, dates, status, recruiter and files (older values may stay as they were). */
export async function checkRequirement(tx: Tx, ws: string, d: D, earlier?: D | null) {
  if (!s(d.Company)) throw badRequest('Enter the company.');
  if (!s(d.Position)) throw badRequest('Enter the job position.');
  if (!(FEE_BASIS as readonly string[]).includes(s(d['Fee basis'])) && s(d['Fee basis']) && !kept(d, earlier, 'Fee basis')) throw badRequest('Select a fee basis: Half-basis, Full-basis or Other.');
  if (s(d['Fee basis']) === 'Other' && !s(d['Fee basis details'])) throw badRequest('Specify the fee basis.');
  if (s(d['Fee basis']) !== 'Other') d['Fee basis details'] = '';
  if (s(d['Payment days']) && !kept(d, earlier, 'Payment days')) { const n = daysOf(d['Payment days']); if (!n) throw badRequest('Enter payment days as a positive whole number.'); d['Payment days'] = String(n); }
  for (const k of ['Expected joining date', 'Deadline']) if (s(d[k]) && !isDate(s(d[k])) && !kept(d, earlier, k)) throw badRequest(`Enter a valid ${k.toLowerCase()}.`);
  if (!['Active', 'Inactive'].includes(s(d.Status)) && !kept(d, earlier, 'Status')) throw badRequest('Select the status: Active or Inactive.');
  if (s(d.Quantity) && !kept(d, earlier, 'Quantity') && !(Number.isInteger(Number(d.Quantity)) && Number(d.Quantity) > 0)) throw badRequest('Enter the quantity as a positive whole number.');
  fileList(d[LR_CERTS], MAX_CERTS, 'qualification certificates');
  docMap(d[LR_DOCS]);
  await recruiterOf(tx, ws, d, earlier);
}

const activePlacement = (d: D) => !same(d.Status, 'Cancelled');

/** Local Placements add / edit: the requirement (active, not already filled), dates, payment days and the agreed fee. */
export async function checkPlacement(tx: Tx, ws: string, d: D, earlier?: D | null, selfId?: number) {
  const reqId = Number(d['Requirement ID']);
  const changedReq = !earlier || Number(earlier['Requirement ID']) !== reqId;
  if (!earlier && !reqId) throw badRequest('Select the local requirement for this placement.');
  if (reqId) {
    const req = await tx.v6Record.findFirst({ where: { id: reqId, workspace: ws, register: LR } });
    const rd = (req?.data as D) ?? {};
    if (!req || (req.archivedAt && changedReq)) throw badRequest('The selected requirement no longer exists. Select another requirement.');
    if (changedReq && !same(rd.Status, 'Active')) throw badRequest(`Requirement ${s(rd['Order ID']) || reqId} is inactive. Select an active requirement.`);
    const qty = Number(rd.Quantity);
    const becameActive = activePlacement(d) && (changedReq || !earlier || !activePlacement(earlier));
    if (becameActive && Number.isInteger(qty) && qty > 0) {
      const all = await tx.v6Record.findMany({ where: { workspace: ws, register: LP, archivedAt: null }, select: { id: true, data: true } });
      const filled = all.filter((x) => x.id !== selfId && Number((x.data as D)?.['Requirement ID']) === reqId && activePlacement((x.data as D) ?? {})).length;
      if (filled >= qty) throw badRequest(`Requirement ${s(rd['Order ID']) || reqId} is already filled (${filled} of ${qty}).`);
    }
    if (!s(d.Company)) d.Company = s(rd.Company);
  }
  if (!s(d['Candidate name']) && !s(d['Candidate ID'])) throw badRequest('Enter the candidate name.');
  const joining = s(d['Joining date']);
  if (joining && !kept(d, earlier, 'Joining date')) {
    if (!isDate(joining)) throw badRequest('Enter a valid actual joining date.');
    if (joining > qatarToday()) throw badRequest('The actual joining date cannot be in the future. Enter it once the candidate has joined.');
  }
  if (s(d['Payment days']) && !kept(d, earlier, 'Payment days')) { const n = daysOf(d['Payment days']); if (!n) throw badRequest('Enter payment days as a positive whole number.'); d['Payment days'] = String(n); }
  if (s(d['Placement fee']) && !kept(d, earlier, 'Placement fee')) { const f = money(d['Placement fee']); if (f === null || f < 0) throw badRequest('Enter the placement fee as an amount in QAR.'); d['Placement fee'] = String(r2(f)); }
  if (s(d.Status) && !(PLACEMENT_STATUS as readonly string[]).includes(s(d.Status)) && !kept(d, earlier, 'Status')) throw badRequest('Select the placement status.');
  if (s(d['Fee basis']) === 'Other' && !s(d['Fee basis details']) && !kept(d, earlier, 'Fee basis details')) throw badRequest('Specify the fee basis.');
  await recruiterOf(tx, ws, d, earlier);
}

/** A placement with payments recorded keeps its company, fee and joining date unless the payments are reversed first. */
export async function checkPlacementPayments(tx: Tx, ws: string, id: number, d: D) {
  const row = (await loadTracker(tx, ws)).find((x) => x.placementId === id);
  if (!row || !row.received) return;
  if (same(d.Status, 'Cancelled')) throw badRequest(`Payments of QAR ${row.received} are recorded for ${row.ref}. Reverse them in Finance before cancelling the placement.`);
  const fee = feeOf(d);
  if (fee !== null && fee < row.received) throw badRequest(`QAR ${row.received} is already received for ${row.ref}; the fee cannot be lower than that.`);
}

/** Employees (Management): name and category required, no duplicates, the last active Management profile stays. */
export async function checkEmployee(tx: Tx, ws: string, d: D, earlier?: D | null, selfId?: number) {
  if (!s(d.Employee)) throw badRequest('Enter the employee name.');
  if (!(EMP_CATEGORIES as readonly string[]).includes(s(d.Category))) throw badRequest('Select the role / category.');
  if (!['Active', 'Inactive'].includes(s(d.Status))) throw badRequest('Select the status: Active or Inactive.');
  if (s(d.Email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s(d.Email))) throw badRequest('Enter a valid email address.');
  const all = await tx.v6Record.findMany({ where: { workspace: ws, register: EMP, archivedAt: null }, select: { id: true, data: true } });
  const others = all.filter((x) => x.id !== selfId).map((x) => (x.data as D) ?? {});
  if (others.some((o) => same(o.Employee, d.Employee) && same(o.Category, d.Category))) throw badRequest(`${s(d.Employee)} already has a ${s(d.Category)} profile.`);
  if (s(d.Email) && others.some((o) => same(o.Email, d.Email))) throw badRequest(`Another employee already uses ${s(d.Email)}.`);
  if (earlier && isManager(earlier) && !isManager(d) && !others.some(isManager)) throw badRequest('This is the last active Management profile. Add or activate another Management profile first.');
}
const isManager = (d: D) => same(d.Category, 'Management') && same(d.Status, 'Active');
export async function checkEmployeeRemoval(tx: Tx, ws: string, x: { id: number; data: unknown }) {
  if (!isManager((x.data as D) ?? {})) return;
  const all = await tx.v6Record.findMany({ where: { workspace: ws, register: EMP, archivedAt: null }, select: { id: true, data: true } });
  if (!all.some((o) => o.id !== x.id && isManager((o.data as D) ?? {}))) throw badRequest('This is the last active Management profile and cannot be removed.');
}

/** Finance → Money Received for Professional Recruitment: allocations to open payment references of the paying company only. */
export async function checkPrReceipt(tx: Tx, ws: string, d: D) {
  const amount = money(d.amount), party = s(d.party), ref = s(d.ref);
  if (d.kind !== 'Received') throw badRequest('Professional Recruitment entries are payments received.');
  if (!party) throw badRequest('Select the company.');
  if (!isDate(s(d.date)) || s(d.date) > qatarToday()) throw badRequest('Enter the payment date (today or earlier).');
  if (amount === null || amount <= 0) throw badRequest('Enter the amount received.');
  if (!(PR_METHODS as readonly string[]).includes(s(d.method))) throw badRequest('Select the payment method.');
  const alloc = (Array.isArray(d.alloc) ? d.alloc : []) as D[];
  if (!alloc.length) throw badRequest('Allocate the payment to a payment reference.');
  const rows = await loadTracker(tx, ws);
  const seen = new Set<string>();
  let total = 0;
  for (const a of alloc) {
    const k = s(a.receivable), x = rows.find((r) => r.ref === k), part = money(a.amount);
    if (!x) throw badRequest(`Unknown payment reference ${k}.`);
    if (seen.has(k)) throw badRequest(`${k} is allocated twice in this payment.`);
    seen.add(k);
    if (!same(x.company, party)) throw badRequest(`${k} belongs to ${x.company}, not ${party}.`);
    if (x.fee === null) throw badRequest(`${k} has no agreed placement fee yet. Ask Corporate to enter the fee first.`);
    if (part === null || part <= 0) throw badRequest(`Enter the amount allocated to ${k}.`);
    if (part > (x.outstanding ?? 0) + 0.001) throw badRequest(`${k} has QAR ${x.outstanding} outstanding; QAR ${part} cannot be allocated.`);
    a.company = x.company; a.amount = r2(part); total += part;
  }
  if (Math.abs(total - amount) > 0.001) throw badRequest(`The allocations (QAR ${r2(total)}) must equal the amount received (QAR ${amount}).`);
  if (ref) {
    const dup = await tx.v6Record.findMany({ where: { workspace: ws, register: 'cash69', archivedAt: null }, select: { data: true } });
    if (dup.some((x) => { const o = (x.data as D) ?? {}; return o.module === 'Professional' && same(o.party, party) && same(o.ref, ref); })) throw badRequest(`Reference ${ref} is already recorded for ${party}.`);
  }
  d.amount = r2(amount);
}
