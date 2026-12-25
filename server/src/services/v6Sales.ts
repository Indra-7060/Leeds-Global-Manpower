import { randomUUID } from 'node:crypto';
import { Prisma, prisma, type Tx } from '../db';
import { AppError, badRequest, forbidden } from '../lib/errors';

/**
 * Change #4 — Sales CRM rules on the server (routes/erp/v6Sales.ts; screens in apps/erp/src/v6):
 *  • validation and duplicate checks for every Sales entry (form, edit, CSV import, restore), under a per-workspace lock so
 *    two simultaneous submissions cannot both pass the duplicate check;
 *  • ownership and assignment by user id ("Executive ID"); the executive's name is kept for display only;
 *  • a saved visit keeps its Sales Contact and its one linked Follow-up Reminder ("Visit ref") in step;
 *  • client conversion: Green flag visit → Convert → Pending → Management Approve (recruitment client) / Reject (reason).
 */
export const SALES_REGS = ['Sales CRM', 'Sales Contacts', 'Follow-up Reminders', 'Converted Clients', 'Sales Team'] as const;
export type SalesReg = (typeof SALES_REGS)[number];
export const isSalesReg = (r: string): r is SalesReg => (SALES_REGS as readonly string[]).includes(r);

const FIELDS: Record<SalesReg, string[]> = {
  'Sales CRM': ['Company', 'Executive', 'Visit date', 'Contact', 'Designation', 'Mobile', 'Email', 'Feedback', 'Outcome', 'Next action', 'Reminder', 'Visit type', 'Location', 'Expected quantity', 'Hiring date', 'Visiting card', 'Conversion approval', 'Documents'],
  'Sales Contacts': ['Company', 'Contact', 'Designation', 'Mobile', 'Email', 'Executive', 'Visiting card'],
  'Follow-up Reminders': ['Company', 'Executive', 'Contact', 'Next action', 'Reminder', 'Status'],
  'Converted Clients': ['Company', 'Executive', 'Contact', 'Conversion date', 'Requirement', 'Approval'],
  'Sales Team': ['Executive', 'Daily visit target', 'Status'],
};
/** Keys kept from the saved entry besides the form fields (links, workflow history, and the "Documents" text saved before the
 *  client removed that field from these forms). */
const HIDDEN: Record<SalesReg, string[]> = {
  'Sales CRM': ['Executive ID', 'Visit ref', 'Visiting card files'],
  'Sales Contacts': ['Executive ID', 'Documents'],
  'Follow-up Reminders': ['Executive ID', 'Visit ref', 'Documents'],
  'Converted Clients': ['Executive ID', 'Visit ref', 'Visit ID', 'Submitted by', 'Submitted at', 'Approved by', 'Approved at', 'Rejected by', 'Rejected at', 'Rejection reason', 'Client ID', 'Documents'],
  'Sales Team': ['User ID', 'Documents'],
};
const OUTCOMES = ['Potential', 'Negotiation', 'Green flag', 'Not interested', 'Converted'];
const FOLLOWUP = ['Open', 'Done', 'Cancelled'];
const TEAM = ['Active', 'Inactive'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE = /^\+?[0-9][0-9 ()-]{6,19}$/;
const WHOLE = /^\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

type Data = Record<string, unknown>;
const s = (v: unknown) => (v == null ? '' : String(v)).trim();
const lc = (v: unknown) => s(v).toLowerCase();
const J = (d: Data) => d as Prisma.InputJsonValue;
/** Today in Qatar (the business runs on Doha time; the server clock is UTC). */
export const qatarToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Qatar' }).format(new Date());

export type Actor = { id: number; name: string; role: string };
export type SalesUser = { id: number; name: string };
type Row = { id: number; data: unknown; createdById: number | null };

export class SalesError extends AppError { constructor(msgs: string[]) { super(400, msgs.join('\n'), 'VALIDATION', { messages: msgs }); } }

/** Owner of a Sales entry: the assigned executive, else whoever created it. */
export const ownerOf = (x: { data: unknown; createdById: number | null }) => Number((x.data as Data)?.['Executive ID']) || x.createdById || 0;
/** An executive's entries: those they created and those assigned to them. */
export const isMine = (x: { data: unknown; createdById: number | null }, userId: number) => x.createdById === userId || Number((x.data as Data)?.['Executive ID']) === userId;

/** Active marketing executive accounts (exec6–exec10 placeholders excluded). */
const execAccounts = (db: Tx | typeof prisma) => db.user.findMany({ where: { role: 'mkt_exec', active: true, placeholder: false }, select: { id: true, name: true, username: true }, orderBy: [{ executiveNo: 'asc' }, { id: 'asc' }] });

/**
 * Who a visit can be assigned to: executive accounts the Sales Team does not mark Inactive. Management / Sales Admin may also
 * record visits under their own name; an executive only under their own.
 */
export async function assignable(ws: string, actor: Actor, db: Tx | typeof prisma = prisma): Promise<SalesUser[]> {
  if (actor.role === 'mkt_exec') return [{ id: actor.id, name: actor.name }];
  const users = await execAccounts(db);
  const team = await db.v6Record.findMany({ where: { workspace: ws, register: 'Sales Team', archivedAt: null }, select: { data: true } });
  const off = new Set(team.map((t) => t.data as Data).filter((d) => s(d.Status) === 'Inactive').map((d) => Number(d['User ID'])));
  const list = users.filter((u) => !off.has(u.id)).map((u) => ({ id: u.id, name: u.name }));
  return list.some((u) => u.id === actor.id) ? list : [...list, { id: actor.id, name: actor.name }];
}

/** Serialises Sales writes of a workspace: simultaneous submissions run one after the other, so duplicate checks hold. */
export async function lockSales(tx: Tx, ws: string) {
  // The lock row is created once, outside the transaction (creating it inside could deadlock simultaneous first writes).
  await prisma.v6Record.createMany({ data: [{ workspace: ws, register: '__lock', key: 'sales', data: {} }], skipDuplicates: true });
  await tx.$queryRaw`SELECT id FROM v6_records WHERE workspace = ${ws} AND register = '__lock' AND \`key\` = 'sales' FOR UPDATE`;
}

const live = (tx: Tx, ws: string, register: string): Promise<Row[]> => tx.v6Record.findMany({ where: { workspace: ws, register, archivedAt: null, key: null }, select: { id: true, data: true, createdById: true } });

/** The register's checks against the other live entries; returns the messages (empty = fine). */
export function validate(page: SalesReg, r: Data, others: Data[]): string[] {
  const e: string[] = [];
  const req = (...hs: string[]) => hs.forEach((h) => { if (!s(r[h])) e.push(`${h} is required.`); });
  const date = (h: string) => { if (s(r[h]) && !DATE.test(s(r[h]))) e.push(`${h}: enter a valid date (YYYY-MM-DD).`); };
  const one = (h: string, list: string[]) => { if (s(r[h]) && !list.includes(s(r[h]))) e.push(`${h}: choose one of ${list.join(', ')}.`); };
  const contact = () => {
    if (s(r.Mobile) && !MOBILE.test(s(r.Mobile))) e.push('Mobile: enter a valid phone number (digits, spaces, + or -).');
    if (s(r.Email) && !EMAIL.test(s(r.Email))) e.push('Email: enter a valid e-mail address.');
  };
  if (page === 'Sales CRM') {
    req('Company', 'Executive', 'Visit date');
    ['Visit date', 'Reminder', 'Hiring date'].forEach(date);
    one('Outcome', OUTCOMES);
    if (s(r['Visit date']) > qatarToday()) e.push('Visit date cannot be in the future.');
    if (s(r.Reminder) && s(r['Visit date']) && s(r.Reminder) < s(r['Visit date'])) e.push('Reminder cannot be before the visit date.');
    if (s(r['Expected quantity']) && !WHOLE.test(s(r['Expected quantity']))) e.push('Expected quantity must be a whole number.');
    contact();
    const sameExec = (x: Data) => (x['Executive ID'] && r['Executive ID'] ? Number(x['Executive ID']) === Number(r['Executive ID']) : lc(x.Executive) === lc(r.Executive));
    if (s(r.Company) && others.some((x) => lc(x.Company) === lc(r.Company) && s(x['Visit date']) === s(r['Visit date']) && sameExec(x))) e.push(`A visit to ${s(r.Company)} by ${s(r.Executive)} on ${s(r['Visit date'])} is already recorded.`);
  } else if (page === 'Sales Contacts') {
    req('Company', 'Contact');
    contact();
    if (others.some((x) => lc(x.Company) === lc(r.Company) && lc(x.Contact) === lc(r.Contact))) e.push(`${s(r.Contact)} of ${s(r.Company)} is already in Sales Contacts.`);
  } else if (page === 'Follow-up Reminders') {
    req('Company', 'Reminder');
    date('Reminder');
    one('Status', FOLLOWUP);
  } else if (page === 'Converted Clients') {
    req('Company');
    date('Conversion date');
    if (s(r.Requirement) && !WHOLE.test(s(r.Requirement))) e.push('Requirement must be a whole number.');
    if (others.some((x) => lc(x.Company) === lc(r.Company))) e.push(`${s(r.Company)} already has a conversion request.`);
  } else if (page === 'Sales Team') {
    if (s(r['Daily visit target']) && !WHOLE.test(s(r['Daily visit target']))) e.push('Daily visit target must be a whole number.');
    one('Status', TEAM);
    if (others.some((x) => Number(x['User ID']) === Number(r['User ID']))) e.push('This executive already has team settings.');
  }
  return e;
}

type SaveOpts = { tx: Tx; ws: string; actor: Actor; page: SalesReg; data: Data; saved?: Row | null; users: SalesUser[] };
/**
 * Validates and saves one Sales entry (create when `saved` is empty, else update) with its linked updates; returns its id.
 * Callers have checked the register permission and the entry's visibility, and hold lockSales.
 */
export async function saveSales({ tx, ws, actor, page, data, saved, users }: SaveOpts): Promise<number> {
  const old = (saved?.data as Data) ?? {};
  const r: Data = {};
  for (const h of FIELDS[page]) r[h] = s(data[h]).slice(0, 2000);
  for (const h of HIDDEN[page]) if (old[h] !== undefined) r[h] = old[h];
  if (page === 'Sales CRM' && Array.isArray(data['Visiting card files'])) r['Visiting card files'] = data['Visiting card files'];

  if (page === 'Sales Team') {
    const uid = saved ? Number(old['User ID']) : Number(data['User ID']);
    const acct = (await execAccounts(tx)).find((u) => u.id === uid);
    if (!acct) throw new SalesError(['Choose an active sales executive account.']);
    Object.assign(r, { 'User ID': uid, Executive: acct.name, Status: s(r.Status) || 'Active' });
  } else {
    // assignment by user id: an executive's entries stay theirs; Management / Sales Admin choose from the executive accounts
    const asked = actor.role === 'mkt_exec' ? (saved ? Number(old['Executive ID']) || actor.id : actor.id) : Number(data['Executive ID']) || (saved ? Number(old['Executive ID']) : 0);
    const u = users.find((x) => x.id === asked) ?? (saved && asked && asked === Number(old['Executive ID']) ? { id: asked, name: s(old.Executive) } : null);
    if (u) { r['Executive ID'] = u.id; r.Executive = u.name; }
    else if (page === 'Sales CRM' || asked) throw new SalesError(['Executive: choose an active sales executive.']);
  }
  if (page === 'Follow-up Reminders') r.Status = s(r.Status) || 'Open';
  if (page === 'Converted Clients') {
    if (!saved) throw badRequest('Conversion requests are created with Convert on a Green flag visit.');
    if (s(old.Approval) === 'Approved') throw forbidden('An approved conversion cannot be edited.');
    r.Approval = s(old.Approval) || 'Pending'; // decided only by Management (Approve / Reject)
  }
  if (page === 'Sales CRM' && !r['Visit ref']) r['Visit ref'] = randomUUID();

  const others = (await live(tx, ws, page)).filter((x) => x.id !== saved?.id).map((x) => x.data as Data);
  const bad = validate(page, r, others);
  if (bad.length) throw new SalesError(bad);
  const row = saved
    ? await tx.v6Record.update({ where: { id: saved.id }, data: { data: J(r) } })
    : await tx.v6Record.create({ data: { workspace: ws, register: page, data: J(r), createdById: actor.id } });
  if (page === 'Sales CRM') await visitLinked(tx, ws, actor, r);
  return row.id;
}

/** A visit's Sales Contact (same company + contact name, any letter case) and its one Follow-up Reminder ("Visit ref"). */
async function visitLinked(tx: Tx, ws: string, actor: Actor, v: Data) {
  if (s(v.Company) && s(v.Contact)) {
    const c = (await live(tx, ws, 'Sales Contacts')).find((x) => lc((x.data as Data).Company) === lc(v.Company) && lc((x.data as Data).Contact) === lc(v.Contact));
    const latest: Data = { Designation: v.Designation, Mobile: v.Mobile, Email: v.Email, Executive: v.Executive, 'Executive ID': v['Executive ID'], 'Visiting card': v['Visiting card'] };
    if (!c) await tx.v6Record.create({ data: { workspace: ws, register: 'Sales Contacts', createdById: actor.id, data: J({ Company: s(v.Company), Contact: s(v.Contact), ...latest }) } });
    else {
      const d = { ...(c.data as Data) };
      for (const [k, x] of Object.entries(latest)) if (s(x)) d[k] = x;
      if (JSON.stringify(d) !== JSON.stringify(c.data)) await tx.v6Record.update({ where: { id: c.id }, data: { data: J(d) } });
    }
  }
  const [keep, ...extra] = (await live(tx, ws, 'Follow-up Reminders')).filter((x) => (x.data as Data)['Visit ref'] === v['Visit ref']);
  for (const x of extra) await tx.v6Record.update({ where: { id: x.id }, data: { archivedAt: new Date(), archivedById: actor.id, archiveReason: 'Duplicate reminder of the same visit' } });
  const details: Data = { Company: v.Company, Executive: v.Executive, 'Executive ID': v['Executive ID'], Contact: v.Contact, 'Next action': v['Next action'], Reminder: v.Reminder };
  if (s(v.Reminder)) {
    if (!keep) await tx.v6Record.create({ data: { workspace: ws, register: 'Follow-up Reminders', createdById: actor.id, data: J({ ...details, Status: 'Open', 'Visit ref': v['Visit ref'] }) } });
    else {
      const k = keep.data as Data;
      const reopen = s(k.Reminder) !== s(v.Reminder) || s(k['Next action']) !== s(v['Next action']);
      const d = { ...k, ...details, Status: reopen ? 'Open' : k.Status };
      if (JSON.stringify(d) !== JSON.stringify(k)) await tx.v6Record.update({ where: { id: keep.id }, data: { data: J(d) } });
    }
  } else if (keep && s((keep.data as Data).Status) === 'Open') {
    await tx.v6Record.update({ where: { id: keep.id }, data: { data: J({ ...(keep.data as Data), Status: 'Cancelled' }) } });
  }
}

/** Removing a visit takes its linked reminders to the Recycle Bin with it; restoring it brings them back (no orphans). */
export const LINKED_REASON = 'Linked visit removed';
export async function onVisitRemoved(tx: Tx, ws: string, actorId: number, visit: Row) {
  const ref = (visit.data as Data)['Visit ref'];
  if (!ref) return;
  for (const x of (await live(tx, ws, 'Follow-up Reminders')).filter((m) => (m.data as Data)['Visit ref'] === ref)) {
    await tx.v6Record.update({ where: { id: x.id }, data: { archivedAt: new Date(), archivedById: actorId, archiveReason: LINKED_REASON } });
  }
}
export async function onVisitRestored(tx: Tx, ws: string, visit: Row) {
  const ref = (visit.data as Data)['Visit ref'];
  if (!ref) return;
  const gone = await tx.v6Record.findMany({ where: { workspace: ws, register: 'Follow-up Reminders', archiveReason: LINKED_REASON, archivedAt: { not: null } } });
  const mine = gone.filter((m) => (m.data as Data)['Visit ref'] === ref).sort((a, b) => b.id - a.id);
  if (mine[0] && !(await live(tx, ws, 'Follow-up Reminders')).some((m) => (m.data as Data)['Visit ref'] === ref)) {
    await tx.v6Record.update({ where: { id: mine[0].id }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
  }
}
/** A visit with a Pending conversion request stays until Management decides (no orphaned requests). */
export const PENDING_REMOVE = 'This visit cannot be removed while a conversion approval is pending.';
export async function checkVisitRemoval(tx: Tx, ws: string, visit: Row) {
  const ref = (visit.data as Data)['Visit ref'];
  const pending = (await live(tx, ws, 'Converted Clients')).some((x) => {
    const d = x.data as Data;
    return (s(d.Approval) || 'Pending') === 'Pending' && (Number(d['Visit ID']) === visit.id || (!!ref && d['Visit ref'] === ref));
  });
  if (pending) throw badRequest(PENDING_REMOVE);
}

/** Restoring a Sales entry runs the same duplicate checks (e.g. a second conversion request for one company). */
export async function checkRestore(tx: Tx, ws: string, x: Row & { register: string }) {
  if (!isSalesReg(x.register)) return;
  const others = (await live(tx, ws, x.register)).map((o) => o.data as Data);
  const dup = validate(x.register, x.data as Data, others).filter((m) => / already /.test(m));
  if (dup.length) throw new SalesError(['Cannot restore: ' + dup.join(' ')]);
}

const stamp = (actor: Actor) => ({ by: actor.name, at: new Date().toISOString() });

/**
 * Convert: Green flag visit → Pending request in Converted Clients (no recruitment client yet). A company with a Pending or
 * Approved request is not submitted again (repeated clicks, other visits); a Rejected one goes back to Pending (resubmission).
 */
export async function convertVisit(tx: Tx, ws: string, actor: Actor, visit: Row) {
  const v = visit.data as Data;
  if (s(v.Outcome) !== 'Green flag') throw badRequest('Only a visit with the outcome "Green flag" can be submitted for conversion.');
  const existing = (await live(tx, ws, 'Converted Clients')).find((x) => lc((x.data as Data).Company) === lc(v.Company));
  const st = stamp(actor);
  const fromVisit = { Executive: v.Executive ?? '', 'Executive ID': v['Executive ID'] ?? null, Contact: v.Contact ?? '', Requirement: s(v['Expected quantity']), 'Visit ref': v['Visit ref'] ?? '', 'Visit ID': visit.id };
  if (existing) {
    const d = existing.data as Data;
    if (s(d.Approval) !== 'Rejected') throw badRequest(`${s(v.Company)} has already been submitted for conversion (${s(d.Approval) || 'Pending'}).`);
    await tx.v6Record.update({ where: { id: existing.id }, data: { data: J({ ...d, ...fromVisit, Approval: 'Pending', 'Conversion date': qatarToday(), 'Submitted by': st.by, 'Submitted at': st.at }) } });
    return { id: existing.id, company: s(v.Company), resubmitted: true };
  }
  const row = await tx.v6Record.create({ data: { workspace: ws, register: 'Converted Clients', createdById: actor.id, data: J({
    Company: s(v.Company), ...fromVisit, 'Conversion date': qatarToday(), Approval: 'Pending', 'Submitted by': st.by, 'Submitted at': st.at,
  }) } });
  return { id: row.id, company: s(v.Company), resubmitted: false };
}

/** Resubmits a Rejected request (after the sales user corrected it); its visit, if still there, must be a Green flag. */
export async function resubmit(tx: Tx, ws: string, actor: Actor, req: Row) {
  const d = req.data as Data;
  if (s(d.Approval) !== 'Rejected') throw badRequest('Only a rejected request can be resubmitted.');
  const visit = (await live(tx, ws, 'Sales CRM')).find((x) => x.id === Number(d['Visit ID']));
  if (visit && s((visit.data as Data).Outcome) !== 'Green flag') throw badRequest('The visit of this request is no longer a Green flag.');
  const st = stamp(actor);
  await tx.v6Record.update({ where: { id: req.id }, data: { data: J({ ...d, Approval: 'Pending', 'Submitted by': st.by, 'Submitted at': st.at }) } });
}

/**
 * Management decision on a Pending request.
 *  Approve: links the recruitment client of the same company (any letter case) or creates it as Active, and marks the visit
 *           Converted. Reject: records the reason; no recruitment client.
 */
export async function decide(tx: Tx, ws: string, actor: Actor, req: Row, decision: 'Approved' | 'Rejected', reason: string) {
  const d = req.data as Data;
  if (s(d.Approval) !== 'Pending') throw badRequest(`This request is already ${s(d.Approval) || 'decided'}. Reload the page.`);
  const st = stamp(actor);
  const next: Data = { ...d, Approval: decision };
  let clientCreated = false;
  if (decision === 'Rejected') {
    if (!s(reason)) throw new SalesError(['Enter a reason for the rejection.']);
    Object.assign(next, { 'Rejected by': st.by, 'Rejected at': st.at, 'Rejection reason': s(reason).slice(0, 500) });
  } else {
    let client = (await live(tx, ws, 'Clients')).find((x) => lc((x.data as Data).Company) === lc(d.Company));
    if (!client) {
      client = await tx.v6Record.create({ data: { workspace: ws, register: 'Clients', createdById: actor.id, data: J({ Company: s(d.Company), Division: '', Contact: d.Contact ?? '', 'Sponsor ID': '', Status: 'Active', Documents: '' }) } });
      clientCreated = true;
    }
    Object.assign(next, { 'Approved by': st.by, 'Approved at': st.at, 'Client ID': client.id });
    const visits = await live(tx, ws, 'Sales CRM');
    const visit = visits.find((x) => x.id === Number(d['Visit ID'])) ?? visits.find((x) => d['Visit ref'] && (x.data as Data)['Visit ref'] === d['Visit ref']);
    if (visit) {
      await tx.v6Record.update({ where: { id: visit.id }, data: { data: J({ ...(visit.data as Data), Outcome: 'Converted' }) } });
      // the follow-up of that visit is complete: its Open reminders become Done (other reminders of the company are left as they are)
      const ref = (visit.data as Data)['Visit ref'];
      if (ref) for (const m of (await live(tx, ws, 'Follow-up Reminders')).filter((x) => (x.data as Data)['Visit ref'] === ref && (s((x.data as Data).Status) || 'Open') === 'Open')) {
        await tx.v6Record.update({ where: { id: m.id }, data: { data: J({ ...(m.data as Data), Status: 'Done' }) } });
      }
    }
  }
  await tx.v6Record.update({ where: { id: req.id }, data: { data: J(next) } });
  return { clientCreated };
}

/**
 * One-time link of the entries saved before these rules: Executive IDs by the executive's account name, Sales Team entries to
 * accounts, a "Visit ref" on each visit, and the Follow-up Reminder of a visit that has a reminder date. Only adds keys.
 */
export async function linkOlderEntries(ws: string, actorId: number) {
  if (await prisma.v6Record.findFirst({ where: { workspace: ws, register: '__seed', key: 'sales-links-v1' }, select: { id: true } })) return;
  try {
    await prisma.$transaction(async (tx) => {
      await lockSales(tx, ws);
      await tx.v6Record.create({ data: { workspace: ws, register: '__seed', key: 'sales-links-v1', data: { at: new Date().toISOString() } } });
      const accts = await execAccounts(tx);
      const byName = (n: unknown) => accts.find((u) => lc(u.name) === lc(n));
      for (const reg of SALES_REGS) {
        for (const x of await live(tx, ws, reg)) {
          const d = { ...(x.data as Data) };
          const u = byName(d.Executive);
          if (reg === 'Sales Team') { if (u && !d['User ID']) d['User ID'] = u.id; }
          else if (u && !d['Executive ID']) d['Executive ID'] = u.id;
          if (reg === 'Sales CRM' && !d['Visit ref']) d['Visit ref'] = randomUUID();
          if (JSON.stringify(d) !== JSON.stringify(x.data)) await tx.v6Record.update({ where: { id: x.id }, data: { data: J(d) } });
          if (reg === 'Sales CRM' && s(d.Reminder) && !(x.data as Data)['Visit ref'] && !['Converted', 'Not interested'].includes(s(d.Outcome))) {
            await tx.v6Record.create({ data: { workspace: ws, register: 'Follow-up Reminders', createdById: x.createdById ?? actorId, data: J({ Company: s(d.Company), Executive: d.Executive ?? '', 'Executive ID': d['Executive ID'] ?? null, Contact: d.Contact ?? '', 'Next action': d['Next action'] ?? '', Reminder: s(d.Reminder), Status: 'Open', 'Visit ref': d['Visit ref'] }) } });
          }
        }
      }
    }, { timeout: 30000 });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // linked meanwhile by another request
  }
}

/** Sales Team: every active executive account with its team settings and performance, counted by user id. */
export async function teamRows(ws: string, onlyUserId?: number) {
  const day = qatarToday(), month = day.slice(0, 7);
  const users = (await execAccounts(prisma)).filter((u) => !onlyUserId || u.id === onlyUserId);
  const rows = await prisma.v6Record.findMany({ where: { workspace: ws, archivedAt: null, key: null, register: { in: ['Sales Team', 'Sales CRM', 'Converted Clients', 'Follow-up Reminders'] } }, select: { id: true, register: true, data: true, createdById: true } });
  const of = (reg: string, uid: number) => rows.filter((x) => x.register === reg && ownerOf(x) === uid);
  return users.map((u) => {
    const team = rows.find((x) => x.register === 'Sales Team' && Number((x.data as Data)['User ID']) === u.id);
    const t = (team?.data as Data) ?? {};
    const visits = of('Sales CRM', u.id).map((x) => x.data as Data);
    const target = Number(t['Daily visit target']) || 0;
    const today = visits.filter((v) => s(v['Visit date']) === day).length;
    const conv = of('Converted Clients', u.id).map((x) => s((x.data as Data).Approval));
    return {
      userId: u.id, name: u.name, username: u.username, teamId: team?.id ?? null, status: s(t.Status) || 'Active', target,
      today, achieved: target ? Math.round((today / target) * 100) : null,
      month: visits.filter((v) => s(v['Visit date']).startsWith(month)).length, total: visits.length,
      green: visits.filter((v) => s(v.Outcome) === 'Green flag').length,
      pending: conv.filter((a) => a === 'Pending').length, converted: conv.filter((a) => a === 'Approved').length,
      open: of('Follow-up Reminders', u.id).filter((x) => (s((x.data as Data).Status) || 'Open') === 'Open').length,
    };
  });
}
