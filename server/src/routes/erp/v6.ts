import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma, Prisma, type Tx } from '../../db';
import { parse } from '../../lib/validate';
import { intId } from '../../lib/http';
import { badRequest, forbidden, notFound } from '../../lib/errors';
import { can } from '../../lib/roles';
import { audit } from '../../services/audit';
import { storage } from '../../services/storage';
import { upload, storeWithRecords } from '../../services/files';
import { V6_REGISTERS, V6_STATE, v6Seed } from '../../services/v6Seed';
import { v6Access, type V6Access } from '../../services/v6Access';
import { EMP, LP, LR, LR_CERTS, LR_DOCS, LR_DOC_TYPES, MAX_CERTS, RECRUITER, checkEmployee, checkEmployeeRemoval, checkPlacement, checkPlacementPayments, checkPrReceipt, checkRequirement, loadTracker, qatarToday } from '../../services/professional';
import { VC, checkVisaCandidate, matchVc, resolveVc, sortVc, vcMasters, visaExcel, F as VCF } from '../../services/visaCandidates';
import { VP, addCandidates, checkVisaProcessing, syncLinked, type Saved, importRows, loadRegs, orderLines, previewImport, qatarToday as vpToday, readVisaWorkbook } from '../../services/visaProcessing';
import { DONE, computeReminders } from '../../services/visaReminders';
import { SALES_REGS, SalesError, assignable, checkRestore, checkVisitRemoval, convertVisit, decide, isMine, isSalesReg, linkOlderEntries, lockSales, onVisitRemoved, onVisitRestored, resubmit, saveSales, teamRows, type Actor } from '../../services/v6Sales';

/**
 * /api/erp/v6 — storage for the client's V6.14 screens (Leads_ERP_V6_14.html, rebuilt in apps/erp/src/v6).
 * The prototype kept every register in the browser; here each entry is a row of `v6_records` in the signed-in workspace.
 * Writes go through /commit as one transaction (e.g. a multi-trade job order + its agency allocations + the new client).
 * Removing archives the entry with a reason (Recycle Bin); restoring needs the delete permission. Nothing is hard-deleted.
 */
const r = Router();
/** Role-based access to the V6.14 screens (services/v6Access.ts); every route below checks it. */
const acc = (req: Request) => (req as Request & { v6: V6Access }).v6;
r.use((req, _res, next) => {
  const a = v6Access(req.user);
  if (!a) return next(forbidden('Your role has no access to these screens'));
  (req as Request & { v6: V6Access }).v6 = a;
  next();
});
/**
 * Entry visible to the user. Marketing executives: in the Sales registers only the entries they created or that are assigned
 * to them (by user id), and in the Sales Team only their own settings.
 */
const visible = (a: V6Access, x: { register: string; createdById: number | null; data: unknown }) => {
  if (!a.canRead(x.register)) return false;
  if (!a.ownOnly || !a.ownOnly.registers.includes(x.register)) return true;
  if (x.register === 'Sales Team') return Number((x.data as Record<string, unknown>)?.['User ID']) === a.ownOnly.userId;
  return isMine(x, a.ownOnly.userId);
};
const ALL = new Set<string>([...V6_REGISTERS, ...V6_STATE]);
const register = z.string().refine((v) => ALL.has(v), 'Unknown register');
const MAX = 20_000; // characters of JSON per entry
const data = z.record(z.string().max(80), z.unknown()).refine((d) => Object.keys(d).length <= 80 && JSON.stringify(d).length <= MAX, 'Entry too large');
/** Daily Visits: the visiting-card images of an entry, as stored files ({ id, name }), at most 6. */
export const CARDS = 'Visiting card files';
const MAX_CARDS = 6;
const cardList = z.array(z.object({ id: z.number().int().positive(), name: z.string().max(190) })).max(MAX_CARDS, `Up to ${MAX_CARDS} visiting cards`);
/** Job Orders: the four documents of an order, each a stored file ({ id, name, mime }) or absent. */
export const JO_DOCS = 'Job order files';
export const JO_DOC_TYPES = ['Computer Card', 'Sponsor ID', 'Visa Approval Copy', 'CR (Commercial Registration)'] as const;
const joDocFile = z.object({ id: z.number().int().positive(), name: z.string().max(190), mime: z.string().max(100).optional() });
const joDocs = z.object(Object.fromEntries(JO_DOC_TYPES.map((t) => [t, joDocFile.optional()]))).strict();
/** Job Orders age (client change): one age, 20 to 60, or blank; an older range text may stay only as it was (checked in /commit). */
const JOB_AGES = new Set(Array.from({ length: 41 }, (_, i) => String(20 + i)));
function checkJobAge(data: Record<string, unknown>, earlier?: unknown) {
  const v = data['Age range'];
  if (v === undefined || v === '' || v === null || JOB_AGES.has(String(v)) || (earlier !== undefined && v === earlier)) return;
  throw badRequest('Select an age between 20 and 60.');
}
/** Job Orders agency (client change): chosen by the Agencies entry id; its documents belong to that agency. */
export const AGENCY_ID = 'Agency ID';
export const AGENCY_DOCS = 'Agency documents';
export const MAX_AGENCY_DOCS = 10;
const agencyDocList = z.array(z.object({ id: z.number().int().positive(), name: z.string().max(190), mime: z.string().max(100).optional(), agencyId: z.number().int().positive() })).max(MAX_AGENCY_DOCS);
const certList = z.array(z.object({ id: z.number().int().positive(), name: z.string().max(190), mime: z.string().max(100).optional() })).max(MAX_CERTS, `Up to ${MAX_CERTS} certificates`);
const lrDocs = z.object(Object.fromEntries(LR_DOC_TYPES.map((t) => [t, joDocFile.optional()]))).strict();
const checkCards = (d: Record<string, unknown>) => { if (d[LR_CERTS] !== undefined) parse(certList, d[LR_CERTS]); if (d[LR_DOCS] !== undefined) parse(lrDocs, d[LR_DOCS]); if (d[CARDS] !== undefined) parse(cardList, d[CARDS]); if (d[JO_DOCS] !== undefined) parse(joDocs, d[JO_DOCS]); if (d[AGENCY_DOCS] !== undefined) parse(agencyDocList, d[AGENCY_DOCS]); };
const agencyKey = (name: unknown, country: unknown) => `${String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')}|${String(country ?? '').trim().toLowerCase()}`;
/** A Job Order's agency must be an Agencies entry of this workspace (name kept in step), and its documents must be that agency's. */
async function checkJobAgency(tx: Tx, ws: string, d: Record<string, unknown>, earlier?: Record<string, unknown> | null) {
  const docs = (d[AGENCY_DOCS] as { id: number; agencyId: number }[] | undefined) ?? [];
  // documents already saved on this line are kept as they are, even after its agency changes (they stay linked to their own agency)
  const before = new Set((((earlier?.[AGENCY_DOCS]) as { id: number }[] | undefined) ?? []).map((x) => x.id));
  const added = docs.filter((x) => !before.has(x.id));
  const name = String(d.Agency ?? '').trim();
  if ((d[AGENCY_ID] === undefined || d[AGENCY_ID] === '' || d[AGENCY_ID] === null) && name) {
    // the trade row's dropdown names the agency: link it by id when exactly one overseas agency for the nationality has that name
    const all = await tx.v6Record.findMany({ where: { workspace: ws, register: 'Agencies', archivedAt: null }, select: { id: true, data: true } });
    const m = all.filter((x) => { const a = (x.data as Record<string, unknown>) ?? {}; return a.Division !== 'Domestic' && String(a.Agency ?? '').trim().toLowerCase() === name.toLowerCase() && (!d.Nationality || a.Country === d.Nationality); });
    const sameAsBefore = earlier && String(earlier.Agency ?? '') === name && String(earlier.Nationality ?? '') === String(d.Nationality ?? '');
    if (m.length === 1) d[AGENCY_ID] = m[0].id;
    else if (!m.length && !sameAsBefore) throw badRequest(`"${name}" is not an overseas agency for ${String(d.Nationality || 'this nationality')}. Select an agency from the list for the ${String(d.Trade || 'trade')} line.`);
  }
  const raw = d[AGENCY_ID];
  if (raw === undefined || raw === '' || raw === null) {
    if (added.length) throw badRequest('Select an agency before adding agency documents.');
    return;
  }
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('Select a valid agency.');
  const ag = await tx.v6Record.findFirst({ where: { id, workspace: ws, register: 'Agencies', archivedAt: null } });
  if (!ag) throw badRequest('The selected agency no longer exists. Select another agency.');
  const a = (ag.data as Record<string, unknown>) ?? {};
  // client change #13: the agency is chosen per trade line and must serve that line's nationality (an older line left as it was is accepted)
  const unchanged = earlier && Number(earlier[AGENCY_ID]) === id && String(earlier.Nationality ?? '') === String(d.Nationality ?? '');
  if (!unchanged && a.Division === 'Domestic') throw badRequest(`"${String(a.Agency)}" is a domestic agency. Select an overseas agency.`);
  if (!unchanged && d.Nationality && a.Country && a.Country !== d.Nationality) throw badRequest(`"${String(a.Agency)}" recruits from ${String(a.Country)}. Select an agency for ${String(d.Nationality)} on the ${String(d.Trade || 'trade')} line.`);
  d[AGENCY_ID] = id;
  d.Agency = String(a.Agency ?? '');
  if (added.some((x) => x.agencyId !== id)) throw badRequest('Agency documents belong to a different agency. Remove them or select that agency again.');
}
/**
 * A removed Job Orders trade line takes its own agency allocation (same company, order, trade, nationality and agency) to the
 * Recycle Bin, so Finance no longer counts it; restoring the line brings that allocation back. Other lines' allocations are untouched.
 */
const LINE_ALLOC_REASON = 'Removed with its job order trade line';
async function lineAllocations(tx: Tx, ws: string, line: { data: unknown }, action: 'remove' | 'restore', userId?: number) {
  const d = (line.data as Record<string, unknown>) ?? {};
  if (!String(d.Agency ?? '').trim()) return;
  const k = (x: Record<string, unknown>) => ['Company', 'Order ID', 'Trade', 'Nationality', 'Agency'].map((f) => String(x[f] ?? '').trim().toLowerCase()).join('|');
  const rows = await tx.v6Record.findMany({ where: { workspace: ws, register: 'Agency Allocations', ...(action === 'remove' ? { archivedAt: null } : { archiveReason: LINE_ALLOC_REASON }) }, select: { id: true, data: true } });
  const mine = rows.filter((x) => k((x.data as Record<string, unknown>) ?? {}) === k(d)).map((x) => x.id);
  if (!mine.length) return;
  await tx.v6Record.updateMany({ where: { id: { in: mine } }, data: action === 'remove' ? { archivedAt: new Date(), archivedById: userId ?? null, archiveReason: LINE_ALLOC_REASON } : { archivedAt: null, archivedById: null, archiveReason: null } });
}
/** One allocation per order line and agency: the same company, order, trade, nationality and agency is not allocated twice. */
async function checkAllocationDuplicate(tx: Tx, ws: string, d: Record<string, unknown>) {
  const k = (x: Record<string, unknown>) => ['Company', 'Order ID', 'Trade', 'Nationality', 'Agency'].map((f) => String(x[f] ?? '').trim().toLowerCase()).join('|');
  if (!String(d.Agency ?? '').trim()) return;
  const all = await tx.v6Record.findMany({ where: { workspace: ws, register: 'Agency Allocations', archivedAt: null }, select: { data: true } });
  if (all.some((x) => k((x.data as Record<string, unknown>) ?? {}) === k(d))) throw badRequest(`${String(d.Agency)} is already allocated to ${String(d.Trade)} (${String(d.Nationality)}) on order ${String(d['Order ID'])}.`);
}
async function checkAgencyDuplicate(tx: Tx, ws: string, d: Record<string, unknown>, exceptId?: number) {
  const k = agencyKey(d.Agency, d.Country);
  const all = await tx.v6Record.findMany({ where: { workspace: ws, register: 'Agencies', archivedAt: null }, select: { id: true, data: true } });
  return all.find((x) => x.id !== exceptId && agencyKey((x.data as Record<string, unknown>)?.Agency, (x.data as Record<string, unknown>)?.Country) === k) ?? null;
}
const op = z.discriminatedUnion('op', [
  z.object({ op: z.literal('create'), register, data }),
  z.object({ op: z.literal('update'), id: z.number().int().positive(), data }),
  z.object({ op: z.literal('setKey'), register, key: z.string().min(1).max(190), data }),
]);
const commit = z.object({
  ops: z.array(op).min(1).max(500),
  log: z.object({ register: z.string().max(60), action: z.string().max(200), record: z.string().max(300).default('') }).optional(),
}).superRefine((b) => { for (const o of b.ops) checkCards(o.data); });

const shape = (x: { id: number; data: unknown }) => ({ ...(x.data as object), id: x.id });
const actor = (req: Request): Actor => ({ id: req.user.id, name: req.user.name, role: req.user.role });

/** First visit of a workspace: masters (nationalities, trades, fees) everywhere; the prototype's sample records only in Demo. */
async function ensureSeed(req: Request) {
  const ws = req.ws;
  if (await prisma.v6Record.findFirst({ where: { workspace: ws, register: '__seed' }, select: { id: true } })) return;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.v6Record.create({ data: { workspace: ws, register: '__seed', key: 'v6.14', data: { at: new Date().toISOString() } } });
      const rows = v6Seed(ws === 'demo' && process.env.VERCEL_ENV !== 'production'); // never sample records in Production
      await tx.v6Record.createMany({ data: rows.map((x) => ({ workspace: ws, register: x.register, data: x.data as Prisma.InputJsonValue, createdById: req.user.id })) });
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // seeded meanwhile by another request
  }
}

/** Every live entry of every register, plus keyed settings, for the workspace. */
r.get('/data', async (req, res) => {
  await ensureSeed(req);
  const a = acc(req);
  if (a.canRead('Sales CRM')) await linkOlderEntries(req.ws, req.user.id);
  const rows = await prisma.v6Record.findMany({ where: { workspace: req.ws, archivedAt: null, register: { notIn: ['__seed', '__lock'] } }, orderBy: { id: 'asc' }, select: { id: true, register: true, key: true, data: true, createdById: true } });
  const records: Record<string, unknown[]> = {}, keyed: Record<string, Record<string, unknown>> = {};
  for (const x of rows) {
    if (!visible(a, x)) continue;
    if (x.key) (keyed[x.register] ??= {})[x.key] = x.data;
    else (records[x.register] ??= []).push(shape(x));
  }
  // Change #4: executives that visits can be assigned to, Sales Team performance by user id (an executive: own row only)
  const sales = a.canRead('Sales CRM') ? {
    users: await assignable(req.ws, actor(req)),
    team: await teamRows(req.ws, req.user.role === 'mkt_exec' ? req.user.id : undefined),
    canApprove: a.role === 'Management',
    canManageTeam: a.canWrite('Sales Team'),
  } : null;
  // Professional Recruitment: recruiters to assign (Employees of category "Professional Recruiter": names and status only)
  const recruiters = a.canRead(LR) ? rows.filter((x) => x.register === EMP && !x.key && String((x.data as Record<string, unknown>)?.Category ?? '') === RECRUITER)
    .map((x) => ({ id: x.id, name: String((x.data as Record<string, unknown>).Employee ?? ''), active: (x.data as Record<string, unknown>).Status === 'Active' })) : null;
  res.json({ records, keyed, role: a.role, canRemove: a.canRemove, canRestore: a.canRestore, sales, recruiters });
});

async function own(tx: Tx, req: Request, id: number) {
  const x = await tx.v6Record.findFirst({ where: { id, workspace: req.ws, archivedAt: null } });
  const a = acc(req);
  if (!x || !visible(a, x)) throw notFound('Record not found — it may have been removed. Reload the page.');
  if (!a.canWrite(x.register)) throw forbidden(`Your role cannot change ${x.register}`);
  return x;
}

/** Applies all operations in one transaction; returns created / updated entries in order. */
r.post('/commit', async (req, res) => {
  const b = parse(commit, req.body);
  const out = await prisma.$transaction(async (tx) => {
    const done: unknown[] = [];
    const saved: Saved[] = []; // Visa Processing / QVC / flight / visa update entries of this save, kept in step afterwards
    const a = acc(req);
    for (const o of b.ops) {
      if (o.op === 'create' && !a.canCreate(o.register)) throw forbidden(`Your role cannot add to ${o.register}`);
      if (o.op === 'setKey' && !a.canWrite(o.register)) throw forbidden(`Your role cannot change ${o.register}`);
      if (o.op === 'create' && isSalesReg(o.register)) throw badRequest('Sales CRM entries are saved through /v6/sales.');
      if (o.op === 'create' && o.register === 'Job Orders') { checkJobAge(o.data as Record<string, unknown>); await checkJobAgency(tx, req.ws, o.data as Record<string, unknown>); }
      if (o.op === 'create' && o.register === LR) await checkRequirement(tx, req.ws, o.data as Record<string, unknown>);
      if (o.op === 'create' && o.register === LP) await checkPlacement(tx, req.ws, o.data as Record<string, unknown>);
      if (o.op === 'create' && o.register === EMP) await checkEmployee(tx, req.ws, o.data as Record<string, unknown>);
      if (o.op === 'create' && o.register === VC) await checkVisaCandidate(tx, req.ws, o.data as Record<string, unknown>);
      if (o.op === 'create' && o.register === VP) await checkVisaProcessing(tx, req.ws, o.data as Record<string, unknown>);
      if (o.op === 'create' && o.register === 'cash69' && (o.data as Record<string, unknown>).module === 'Professional') await checkPrReceipt(tx, req.ws, o.data as Record<string, unknown>);
      if (o.op === 'create' && o.register === 'Agency Allocations') await checkAllocationDuplicate(tx, req.ws, o.data as Record<string, unknown>);
      if (o.op === 'create' && o.register === 'Agencies' && String((o.data as Record<string, unknown>).Agency ?? '').trim() && await checkAgencyDuplicate(tx, req.ws, o.data as Record<string, unknown>)) throw badRequest(`The agency "${String((o.data as Record<string, unknown>).Agency).trim()}" already exists for ${String((o.data as Record<string, unknown>).Country ?? '') || 'this country'}.`);
      if (o.op === 'create') {
        const made = await tx.v6Record.create({ data: { workspace: req.ws, register: o.register, data: o.data as Prisma.InputJsonValue, createdById: req.user.id } });
        saved.push({ register: o.register, id: made.id, before: null, after: o.data as Record<string, unknown> });
        done.push(shape(made));
      } else if (o.op === 'update') {
        const cur = await own(tx, req, o.id);
        if (cur.key) throw badRequest('Use setKey for keyed settings');
        if (isSalesReg(cur.register)) throw badRequest('Sales CRM entries are saved through /v6/sales.');
        if (cur.register === 'Job Orders') { checkJobAge(o.data as Record<string, unknown>, (cur.data as Record<string, unknown> | null)?.['Age range']); await checkJobAgency(tx, req.ws, o.data as Record<string, unknown>, cur.data as Record<string, unknown> | null); }
        const earlier = (cur.data as Record<string, unknown> | null) ?? {};
        if (cur.register === LR) await checkRequirement(tx, req.ws, o.data as Record<string, unknown>, earlier);
        if (cur.register === LP) { await checkPlacement(tx, req.ws, o.data as Record<string, unknown>, earlier, cur.id); await checkPlacementPayments(tx, req.ws, cur.id, o.data as Record<string, unknown>); }
        if (cur.register === EMP) await checkEmployee(tx, req.ws, o.data as Record<string, unknown>, earlier, cur.id);
        if (cur.register === VC) await checkVisaCandidate(tx, req.ws, o.data as Record<string, unknown>, cur.id, earlier);
        if (cur.register === VP) await checkVisaProcessing(tx, req.ws, o.data as Record<string, unknown>, cur.id, earlier);
        if (cur.register === 'cash69' && (earlier.module === 'Professional' || (o.data as Record<string, unknown>).module === 'Professional')) throw badRequest('A recorded payment cannot be edited. Reverse it and record the correct payment.');
        const { id: _drop, ...rest } = o.data as Record<string, unknown>;
        saved.push({ register: cur.register, id: cur.id, before: earlier, after: rest });
        done.push(shape(await tx.v6Record.update({ where: { id: cur.id }, data: { data: rest as Prisma.InputJsonValue } })));
      } else {
        const where = { workspace_register_key: { workspace: req.ws, register: o.register, key: o.key } };
        await tx.v6Record.upsert({ where, create: { workspace: req.ws, register: o.register, key: o.key, data: o.data as Prisma.InputJsonValue, createdById: req.user.id }, update: { data: o.data as Prisma.InputJsonValue, archivedAt: null } });
        done.push({ key: o.key, register: o.register });
      }
    }
    const synced = await syncLinked(tx, req.ws, req.user.id, saved);
    if (synced) await audit(req, 'Linked records updated', 'v6', null, `Visa Processing / QVC Appointments / Flight & Deployment / Candidate Visa Data kept in step: ${synced} linked entr${synced === 1 ? 'y' : 'ies'} updated`, { code: VP, client: `${synced} linked entr${synced === 1 ? 'y' : 'ies'} updated`, tx });
    if (b.log) await audit(req, b.log.action, 'v6', null, b.log.action, { code: b.log.register, client: b.log.record, tx });
    return done;
  });
  res.json({ items: out });
});

/**
 * Candidate Visa Data Management → "Create Excel": the saved candidates that match the screen's filters (same rules as the
 * screen, applied here again), as a formatted .xlsx built from the client's Master file layout. Read access to the register needed.
 */
const vcText = z.string().trim().max(120).optional();
const vcExcel = z.object({
  filters: z.object({ q: vcText, company: vcText, agency: vcText, nationality: vcText, category: vcText, name: vcText, passport: vcText, iol: vcText, sol: vcText, apply: vcText, qvc: vcText, flight: vcText, flightFrom: vcText, flightTo: vcText }).strict().default({}),
  sort: z.object({ k: z.enum(Object.values(VCF) as [string, ...string[]]), dir: z.union([z.literal(1), z.literal(-1)]) }).optional(),
});
r.post('/visa-candidates/excel', async (req, res) => {
  const a = acc(req);
  if (!a.canRead(VC)) throw forbidden('Your role cannot open candidate visa records.');
  const b = parse(vcExcel, req.body ?? {});
  const all = await prisma.v6Record.findMany({ where: { workspace: req.ws, register: VC, archivedAt: null, key: null }, orderBy: { id: 'asc' }, select: { id: true, register: true, data: true, createdById: true } });
  const m = await vcMasters(prisma as unknown as Tx, req.ws);
  const rows = sortVc(all.filter((x) => visible(a, x)).map((x) => resolveVc(shape(x) as Record<string, unknown>, m)).filter((x) => matchVc(x, b.filters)), b.sort?.k ?? VCF.company, b.sort?.dir ?? 1);
  if (!rows.length) throw badRequest('No candidate records match the current filters, so there is nothing to put in the Excel file.');
  const buf = await visaExcel(rows, { by: req.user.name });
  const f = b.filters, part = (v?: string, all = 'All') => (v ? v.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') : all);
  const agencyName = f.agency ? String(rows[0][VCF.agency] ?? '') : '';
  const name = `Visa-Update_${part(f.company, 'All-Companies')}_${part(agencyName, 'All-Agencies')}_${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Qatar' })}.xlsx`;
  const used = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(', ');
  // client (Audit History "record") is VARCHAR(191): the short form there, every filter in the text (with all 14 filters the list is longer)
  const what = `${rows.length} candidate(s)${used ? ' · ' + used : ''}`;
  await audit(req, 'Excel generated', 'v6', null, `Excel generated · ${what}`, { code: VC, client: what.length > 190 ? what.slice(0, 189) + '…' : what });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('X-Record-Count', String(rows.length));
  res.setHeader('Cache-Control', 'no-store');
  res.send(buf);
});

/* ── Corporate → Visa Processing workflow (services/visaProcessing.ts, services/visaReminders.ts) ── */
const vpRegs = ['Visa Processing', 'Candidate Sourcing', 'Flight & Deployment', 'QVC Appointments', 'Warranty', 'Client Submissions', 'Job Orders', 'Agency Allocations', 'Agencies', 'Clients', VC];
/** Visa Processing screens: Corporate and Management only (Finance reads Visa Processing for its ledgers, not these screens). */
const vpReader = (req: Request) => { const a = acc(req); if (!['Management', 'Corporate'].includes(a.role) || !a.canRead(VP)) throw forbidden('Your role cannot open Visa Processing.'); return a; };
const vpWriter = (req: Request) => { const a = vpReader(req); if (!a.canCreate(VP) || !a.canWrite(VC)) throw forbidden('Your role cannot add to Visa Processing.'); return a; };
const VP_TX = { timeout: 55000, maxWait: 10000 } as const;

/** Add Record: every job order line (company, order, trade, nationality) with its allocated agencies, details and processed counts. */
r.get('/visa-processing/lines', async (req, res) => {
  vpReader(req);
  res.json({ lines: orderLines(await loadRegs(prisma as unknown as Tx, req.ws, vpRegs)) });
});

/** Add Record → candidates of one line + agency in one operation (selected from Candidate Visa Data Management and / or typed in). */
const vpAdd = z.object({
  lineId: z.number().int().positive(), agencyId: z.number().int().positive(), status: z.string().max(40).optional(),
  candidateIds: z.array(z.number().int().positive()).max(500).default([]),
  manual: z.array(z.object({ Name: z.string().max(120), Passport: z.string().max(20).default(''), 'Date of birth': z.string().max(10).default(''), 'Passport expiry': z.string().max(10).default(''), 'Visa number': z.string().max(30).default(''), 'Visa expiry': z.string().max(10).default(''), Remarks: z.string().max(300).default('') }).strict()).max(200).default([]),
}).refine((b) => b.candidateIds.length + b.manual.length > 0, 'Select or enter at least one candidate.');
r.post('/visa-processing/add', async (req, res) => {
  vpWriter(req);
  const b = parse(vpAdd, req.body);
  const out = await prisma.$transaction(async (tx) => {
    const x = await addCandidates(tx, req.ws, req.user.id, b);
    if (x.created.length) await audit(req, 'Added candidates', 'v6', null, `Added ${x.created.length} candidate(s) to Visa Processing: ${x.created.map((c) => c.id).join(', ')}`, { code: VP, client: `${x.created.length} candidate(s) added${x.skipped.length ? ` · ${x.skipped.length} skipped` : ''}`, tx });
    return x;
  }, VP_TX);
  res.json(out);
});

/** Import Excel (.xlsx): preview — rows found, checks, matches and the order lines that fit each company / agency / trade. Nothing is saved. */
const xlsxOf = (req: Request) => {
  const f = req.file as { buffer: Buffer; originalname: string } | undefined;
  if (!f?.buffer?.length) throw badRequest('Choose an Excel workbook (.xlsx).');
  if (f.buffer.length > 8 * 1024 * 1024) throw badRequest('The workbook is too large (at most 8 MB).');
  return f;
};
r.post('/visa-processing/import/preview', upload.single('file'), async (req, res) => {
  vpWriter(req);
  const f = xlsxOf(req);
  const { rows, sheets } = await readVisaWorkbook(f.buffer);
  if (rows.length > 3000) throw badRequest('At most 3000 candidate rows can be imported at once. Split the workbook.');
  const g = await loadRegs(prisma as unknown as Tx, req.ws, vpRegs);
  const lines = orderLines(g);
  res.json({ file: f.originalname, sheets, lines, ...previewImport(g, lines, rows) });
});

/** Import Excel (.xlsx): the same workbook again with the order line chosen for each group and update / skip for existing records. */
const vpImport = z.object({
  mapping: z.record(z.string().max(400), z.object({ lineId: z.coerce.number().int().positive(), agencyId: z.coerce.number().int().positive() })),
  existing: z.enum(['update', 'skip']),
});
r.post('/visa-processing/import', upload.single('file'), async (req, res) => {
  vpWriter(req);
  const f = xlsxOf(req);
  let body: unknown;
  try { body = { mapping: JSON.parse(String(req.body?.mapping ?? '{}')), existing: req.body?.existing }; } catch { throw badRequest('Invalid import mapping.'); }
  const b = parse(vpImport, body);
  const { rows } = await readVisaWorkbook(f.buffer);
  if (rows.length > 3000) throw badRequest('At most 3000 candidate rows can be imported at once. Split the workbook.');
  const out = await prisma.$transaction(async (tx) => {
    const x = await importRows(tx, req.ws, req.user.id, { rows, mapping: b.mapping, existing: b.existing, file: f.originalname });
    await audit(req, 'Excel imported', 'v6', null, `Excel imported into Visa Processing (${f.originalname}): ${x.created} added, ${x.updated} updated, ${x.candidatesCreated} new candidate(s), ${x.skipped.length} skipped; existing records: ${b.existing}`, { code: VP, client: `${f.originalname} · ${x.created} added · ${x.updated} updated · ${x.skipped.length} skipped`, tx });
    return x;
  }, VP_TX);
  res.json(out);
});

/** Visa & Deployment Reminders: worked out from the registers on every request (Qatar dates). */
r.get('/reminders', async (req, res) => {
  vpReader(req);
  const g = await loadRegs(prisma as unknown as Tx, req.ws, vpRegs);
  const done = new Set((await prisma.v6Record.findMany({ where: { workspace: req.ws, register: DONE, archivedAt: null, key: { not: null } }, select: { key: true } })).map((x) => String(x.key)));
  const today = vpToday();
  res.json({ today, items: computeReminders(g, done, today) });
});
/** "Mark done" for a reminder that its register cannot close by itself (kept per reminder date / threshold). */
r.post('/reminders/done', async (req, res) => {
  const a = vpReader(req);
  if (!a.canWrite(DONE)) throw forbidden('Your role cannot change reminders.');
  const { key } = parse(z.object({ key: z.string().min(3).max(190) }), req.body);
  const g = await loadRegs(prisma as unknown as Tx, req.ws, vpRegs);
  const item = computeReminders(g, new Set(), vpToday()).find((x) => x.key === key);
  if (!item) throw notFound('This reminder is no longer active. Reload the page.');
  await prisma.$transaction(async (tx) => {
    await tx.v6Record.upsert({ where: { workspace_register_key: { workspace: req.ws, register: DONE, key } }, create: { workspace: req.ws, register: DONE, key, data: { at: new Date().toISOString(), by: req.user.name, type: item.type }, createdById: req.user.id }, update: { data: { at: new Date().toISOString(), by: req.user.name, type: item.type }, archivedAt: null } });
    await audit(req, 'Reminder marked done', 'v6', item.recordId, `Reminder marked done: ${item.type} · ${item.date}`, { code: item.register, client: `${item.type} · ${item.name || item.candidateId} · ${item.date}`.slice(0, 190), tx });
  });
  res.json({ ok: true });
});

/* ── Change #4: Sales CRM writes (validation, duplicates, assignment, linked updates, conversion approval) ── */
const salesPage = z.enum(SALES_REGS);
const salesData = data.superRefine((d, ctx) => { try { checkCards(d); } catch (e) { ctx.addIssue({ code: 'custom', message: (e as Error).message }); } });
const TX = { timeout: 30000 } as const;
const label = (page: string, d: Record<string, unknown>) => String(d.Company ?? d.Executive ?? '').slice(0, 190);

/** Add or edit one Sales entry (the forms). */
r.post('/sales/save', async (req, res) => {
  const b = parse(z.object({ page: salesPage, id: z.number().int().positive().optional(), data: salesData }), req.body);
  const a = acc(req);
  if (b.id ? !a.canWrite(b.page) : !a.canCreate(b.page)) throw forbidden(`Your role cannot ${b.id ? 'change' : 'add to'} ${b.page}`);
  const id = await prisma.$transaction(async (tx) => {
    await lockSales(tx, req.ws);
    const saved = b.id ? await own(tx, req, b.id) : null;
    if (saved && saved.register !== b.page) throw badRequest('Wrong register');
    const users = await assignable(req.ws, actor(req), tx);
    const id = await saveSales({ tx, ws: req.ws, actor: actor(req), page: b.page, data: b.data as Record<string, unknown>, saved, users });
    await audit(req, b.id ? 'Edited' : 'Added', 'v6', id, b.id ? 'Edited' : 'Added', { code: b.page, client: label(b.page, b.data as Record<string, unknown>), tx });
    return id;
  }, TX);
  res.json({ id });
});

/** CSV import: each row goes through the same rules as the form (and, for visits, the same contact / reminder updates). */
r.post('/sales/import', async (req, res) => {
  const b = parse(z.object({ page: salesPage, rows: z.array(data).min(1).max(500) }), req.body);
  const a = acc(req);
  if (b.page === 'Converted Clients' || b.page === 'Sales Team') throw badRequest(`${b.page} cannot be imported.`);
  if (!a.canCreate(b.page)) throw forbidden(`Your role cannot add to ${b.page}`);
  const results = await prisma.$transaction(async (tx) => {
    await lockSales(tx, req.ws);
    const users = await assignable(req.ws, actor(req), tx);
    const out: { row: number; ok: boolean; errors?: string[] }[] = [];
    for (const [i, raw] of b.rows.entries()) {
      const d = { ...(raw as Record<string, unknown>) };
      // the CSV names the executive; assignment is by the account with that name
      if (req.user.role !== 'mkt_exec' && d.Executive) { const u = users.find((x) => x.name.toLowerCase() === String(d.Executive).trim().toLowerCase()); d['Executive ID'] = u?.id ?? -1; }
      try { await saveSales({ tx, ws: req.ws, actor: actor(req), page: b.page, data: d, users }); out.push({ row: i + 2, ok: true }); }
      catch (e) { if (e instanceof SalesError) out.push({ row: i + 2, ok: false, errors: (e.details as { messages: string[] }).messages }); else throw e; }
    }
    const n = out.filter((x) => x.ok).length;
    if (n) await audit(req, `Imported ${n} records`, 'v6', null, `Imported ${n} records (${out.length - n} rejected)`, { code: b.page, tx });
    return out;
  }, { timeout: 60000 });
  res.json({ imported: results.filter((x) => x.ok).length, rejected: results.filter((x) => !x.ok) });
});

/** Convert: a Green flag visit becomes a Pending conversion request (Management approves it). */
r.post('/sales/convert/:id', async (req, res) => {
  const id = intId(req.params.id);
  if (!acc(req).canWrite('Sales CRM')) throw forbidden('Your role cannot submit conversions.');
  const out = await prisma.$transaction(async (tx) => {
    await lockSales(tx, req.ws);
    const visit = await own(tx, req, id);
    if (visit.register !== 'Sales CRM') throw badRequest('Only a Daily Visit can be converted.');
    const r2 = await convertVisit(tx, req.ws, actor(req), visit);
    await audit(req, r2.resubmitted ? 'Conversion resubmitted' : 'Submitted for conversion', 'v6', r2.id, 'Pending approval', { code: 'Converted Clients', client: r2.company, tx });
    return r2;
  }, TX);
  res.json(out);
});

/** Resubmit a Rejected request (Sales users with access to it). */
r.post('/sales/conversions/:id/resubmit', async (req, res) => {
  const id = intId(req.params.id);
  await prisma.$transaction(async (tx) => {
    await lockSales(tx, req.ws);
    const x = await own(tx, req, id);
    if (x.register !== 'Converted Clients') throw badRequest('Not a conversion request.');
    await resubmit(tx, req.ws, actor(req), x);
    await audit(req, 'Conversion resubmitted', 'v6', id, 'Pending approval', { code: 'Converted Clients', client: label('', x.data as Record<string, unknown>), tx });
  }, TX);
  res.json({ ok: true });
});

/** Management only: Approve (creates / links the recruitment client) or Reject (reason required). */
r.post('/sales/conversions/:id/decide', async (req, res) => {
  const id = intId(req.params.id);
  if (acc(req).role !== 'Management') throw forbidden('Only Management can approve or reject conversions.');
  const b = parse(z.object({ decision: z.enum(['Approved', 'Rejected']), reason: z.string().max(500).default('') }), req.body);
  const out = await prisma.$transaction(async (tx) => {
    await lockSales(tx, req.ws);
    const x = await tx.v6Record.findFirst({ where: { id, workspace: req.ws, register: 'Converted Clients', archivedAt: null } });
    if (!x) throw notFound('Conversion request not found — it may have been removed. Reload the page.');
    const r2 = await decide(tx, req.ws, actor(req), x, b.decision, b.reason);
    await audit(req, b.decision === 'Approved' ? 'Conversion approved' : 'Conversion rejected: ' + b.reason.slice(0, 40), 'v6', id, b.decision === 'Approved' ? `Approved${r2.clientCreated ? ' — recruitment client created' : ' — linked to the existing recruitment client'}` : 'Rejected: ' + b.reason, { code: 'Converted Clients', client: label('', x.data as Record<string, unknown>), tx });
    return r2;
  }, TX);
  res.json(out);
});

r.post('/records/:id/remove', async (req, res) => {
  const id = intId(req.params.id);
  if (!acc(req).canRemove) throw forbidden('Your role cannot remove entries.');
  const { reason, record } = parse(z.object({ reason: z.string().trim().min(1, 'Enter a reason for removal').max(190), record: z.string().max(190).optional() }), req.body);
  await prisma.$transaction(async (tx) => {
    const x = await own(tx, req, id);
    if (x.register === 'Sales CRM') { await lockSales(tx, req.ws); await checkVisitRemoval(tx, req.ws, x); } // Pending request → keep the visit
    if (x.register === LP && (await loadTracker(tx, req.ws)).some((t) => t.placementId === x.id && t.received > 0)) throw badRequest('Payments are recorded for this placement. Reverse them in Finance before removing it.');
    if (x.register === LR && (await tx.v6Record.findMany({ where: { workspace: req.ws, register: LP, archivedAt: null }, select: { data: true } })).some((p) => Number((p.data as Record<string, unknown>)?.['Requirement ID']) === x.id)) throw badRequest('Placements are linked to this requirement. Mark it Inactive instead of removing it.');
    await tx.v6Record.update({ where: { id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason } });
    if (x.register === 'Sales CRM') await onVisitRemoved(tx, req.ws, req.user.id, x); // its follow-up reminders go with it
    if (x.register === 'Job Orders') await lineAllocations(tx, req.ws, x, 'remove', req.user.id); // its own agency allocation goes with it
    if (x.register === EMP) await checkEmployeeRemoval(tx, req.ws, x);
    await audit(req, 'Removed: ' + reason, 'v6', id, 'Removed: ' + reason, { code: x.register, client: record ?? '', tx });
  });
  res.json({ ok: true });
});

r.post('/records/:id/restore', async (req, res) => {
  if (!acc(req).canRestore) throw forbidden('Only an administrator can restore removed records.');
  const id = intId(req.params.id);
  const { record } = parse(z.object({ record: z.string().max(190).optional() }), req.body ?? {});
  const x = await prisma.v6Record.findFirst({ where: { id, workspace: req.ws, archivedAt: { not: null } } });
  if (!x) throw notFound('Removed record not found');
  await prisma.$transaction(async (tx) => {
    if (isSalesReg(x.register)) { await lockSales(tx, req.ws); await checkRestore(tx, req.ws, x); }
    await tx.v6Record.update({ where: { id }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
    if (x.register === 'Sales CRM') await onVisitRestored(tx, req.ws, x);
    if (x.register === 'Job Orders') await lineAllocations(tx, req.ws, x, 'restore');
    await audit(req, 'Restored', 'v6', id, 'Restored', { code: x.register, client: record ?? '', tx });
  });
  res.json({ ok: true });
});

/**
 * Visiting cards of Daily Visits (Change #1). Images are checked by their bytes (JPG / PNG only), kept in the app's existing
 * private storage (disk locally, private Vercel Blob in production) and recorded as a file plus a document marked V6_VISITING_CARD.
 * That document is linked to no CRM/ERP record, so the general /files route never opens it; only the route below does, and
 * only while a Daily Visits entry of the same workspace refers to the file.
 */
r.post('/cards', upload.array('files', MAX_CARDS), async (req, res) => {
  if (!acc(req).canWrite('Sales CRM')) throw forbidden('Your role cannot add visiting cards.');
  const files = (req.files as { buffer: Buffer; originalname: string }[] | undefined) ?? [];
  if (!files.length) throw badRequest('Choose at least one visiting card image');
  if (files.length > MAX_CARDS) throw badRequest(`Up to ${MAX_CARDS} visiting cards`);
  const out: { id: number; name: string }[] = [];
  for (const f of files) {
    out.push(await storeWithRecords(f, req.ws, req.user.id, ['cardImage'], async (tx, file) => {
      await tx.document.create({ data: { workspace: req.ws, category: 'V6_VISITING_CARD', title: file.originalName, fileId: file.id, uploadedById: req.user.id } });
      return { id: file.id, name: file.originalName };
    }));
  }
  res.status(201).json({ items: out });
});

r.get('/cards/:id', async (req, res) => {
  const id = intId(req.params.id);
  const f = await prisma.fileObject.findFirst({ where: { id, workspace: req.ws, documents: { some: { category: 'V6_VISITING_CARD' } } } });
  if (!f) throw notFound('Visiting card not found');
  const a = acc(req);
  const entries = (await prisma.v6Record.findMany({ where: { workspace: req.ws, register: 'Sales CRM', archivedAt: null }, select: { data: true, register: true, createdById: true } })).filter((e) => visible(a, e));
  const used = entries.some((e) => { const c = (e.data as Record<string, unknown> | null)?.[CARDS]; return Array.isArray(c) && c.some((x) => (x as { id?: unknown })?.id === id); });
  if (!used) throw notFound('Visiting card not found');
  const body = await storage.open(f.storageKey);
  if (!body) throw notFound('The stored file is missing');
  res.setHeader('Content-Type', f.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${f.originalName.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  body.on('error', () => res.destroy()).pipe(res);
});

/**
 * Job Order documents (Computer Card, Sponsor ID, Visa Approval Copy, CR). One file per upload, checked by its bytes (PDF / JPG /
 * PNG), kept in the app's private storage as a file plus a document marked V6_JOB_ORDER_DOC with its type. The file is opened
 * only through the route below, by users who can see a Job Orders entry that refers to it.
 */
r.post('/job-order-docs', upload.single('file'), async (req, res) => {
  if (!acc(req).canWrite('Job Orders')) throw forbidden('Your role cannot add Job Order documents.');
  const type = String(req.body?.type ?? '');
  if (!(JO_DOC_TYPES as readonly string[]).includes(type)) throw badRequest('Unknown document type');
  const f = req.file as { buffer: Buffer; originalname: string } | undefined;
  if (!f) throw badRequest('Choose a file to upload');
  const out = await storeWithRecords(f, req.ws, req.user.id, ['jobOrderDoc'], async (tx, file) => {
    await tx.document.create({ data: { workspace: req.ws, category: 'V6_JOB_ORDER_DOC', title: `${type}: ${file.originalName}`.slice(0, 190), fileId: file.id, uploadedById: req.user.id } });
    return { id: file.id, name: file.originalName, mime: file.mime };
  });
  res.status(201).json(out);
});

/**
 * Job Orders → "Upload Agency Documents": up to 10 files (PDF / JPG / PNG, checked by their bytes) per upload, kept in private
 * storage as V6_AGENCY_DOC documents. The order saves them with the agency's id; they open only through GET /agency-docs/:id.
 */
r.post('/agency-docs', upload.array('files', MAX_AGENCY_DOCS), async (req, res) => {
  if (!acc(req).canWrite('Job Orders')) throw forbidden('Your role cannot add agency documents.');
  const files = (req.files as { buffer: Buffer; originalname: string }[] | undefined) ?? [];
  if (!files.length) throw badRequest('Choose at least one file to upload');
  if (files.length > MAX_AGENCY_DOCS) throw badRequest(`Up to ${MAX_AGENCY_DOCS} agency documents`);
  const out: { id: number; name: string; mime: string }[] = [];
  for (const f of files) {
    out.push(await storeWithRecords(f, req.ws, req.user.id, ['jobOrderDoc'], async (tx, file) => {
      await tx.document.create({ data: { workspace: req.ws, category: 'V6_AGENCY_DOC', title: file.originalName, fileId: file.id, uploadedById: req.user.id } });
      return { id: file.id, name: file.originalName, mime: file.mime };
    }));
  }
  res.status(201).json({ items: out });
});

r.get('/agency-docs/:id', async (req, res) => {
  const id = intId(req.params.id);
  const f = await prisma.fileObject.findFirst({ where: { id, workspace: req.ws, documents: { some: { category: 'V6_AGENCY_DOC' } } } });
  if (!f) throw notFound('Document not found');
  const a = acc(req);
  const entries = (await prisma.v6Record.findMany({ where: { workspace: req.ws, register: 'Job Orders', archivedAt: null }, select: { data: true, register: true, createdById: true } })).filter((e) => visible(a, e));
  const used = entries.some((e) => { const l = (e.data as Record<string, unknown> | null)?.[AGENCY_DOCS]; return Array.isArray(l) && l.some((x) => (x as { id?: unknown })?.id === id); });
  if (!used && !(f.uploadedById === req.user.id && a.canWrite('Job Orders'))) throw notFound('Document not found');
  const body = await storage.open(f.storageKey);
  if (!body) throw notFound('The stored file is missing');
  res.setHeader('Content-Type', f.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${f.originalName.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  body.on('error', () => res.destroy()).pipe(res);
});

/** Job Order form → "+ Add New Agency": creates an Agencies entry (no duplicates by name + country) and returns it to select. */
const quickAgency = z.object({ Agency: z.string().trim().min(2, 'Enter the agency name').max(120), Country: z.string().trim().min(2, 'Select the country').max(60), Contact: z.string().trim().max(120).default(''), Email: z.union([z.literal(''), z.string().trim().email('Enter a valid email').max(160)]).default('') });
r.post('/agencies/quick', async (req, res) => {
  if (!acc(req).canCreate('Agencies')) throw forbidden('Your role cannot add agencies.');
  const b = parse(quickAgency, req.body);
  const out = await prisma.$transaction(async (tx) => {
    const data = { Country: b.Country, Agency: b.Agency.replace(/\s+/g, ' '), Type: 'Recruitment agency', Division: 'Corporate', Contact: b.Contact, Email: b.Email, Documents: '' };
    const dup = await checkAgencyDuplicate(tx, req.ws, data);
    if (dup) return { existing: true, record: shape(dup) };
    const rec = await tx.v6Record.create({ data: { workspace: req.ws, register: 'Agencies', data, createdById: req.user.id } });
    await audit(req, 'Added', 'v6', rec.id, 'Added from Job Order form', { code: 'Agencies', client: data.Agency, tx });
    return { existing: false, record: shape(rec) };
  });
  res.status(out.existing ? 200 : 201).json(out);
});

/**
 * Professional Recruitment files: the five requirement documents (one file per type) and up to five qualification certificates,
 * checked by their bytes (PDF / JPG / PNG) and kept in private storage. They open only for users who can see a Local Requirements
 * entry that refers to them (or their uploader, before the entry is saved).
 */
async function sendFile(res: import('express').Response, f: { storageKey: string; mime: string; originalName: string }) {
  const body = await storage.open(f.storageKey);
  if (!body) throw notFound('The stored file is missing');
  res.setHeader('Content-Type', f.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${f.originalName.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  body.on('error', () => res.destroy()).pipe(res);
}
r.post('/requirement-docs', upload.single('file'), async (req, res) => {
  if (!acc(req).canWrite(LR)) throw forbidden('Your role cannot add requirement documents.');
  const type = String(req.body?.type ?? '');
  if (!(LR_DOC_TYPES as readonly string[]).includes(type)) throw badRequest('Unknown document type');
  const f = req.file as { buffer: Buffer; originalname: string } | undefined;
  if (!f) throw badRequest('Choose a file to upload');
  const out = await storeWithRecords(f, req.ws, req.user.id, ['jobOrderDoc'], async (tx, file) => {
    await tx.document.create({ data: { workspace: req.ws, category: 'V6_LR_DOC', title: `${type}: ${file.originalName}`.slice(0, 190), fileId: file.id, uploadedById: req.user.id } });
    return { id: file.id, name: file.originalName, mime: file.mime };
  });
  res.status(201).json(out);
});
r.post('/certificates', upload.array('files', MAX_CERTS), async (req, res) => {
  if (!acc(req).canWrite(LR)) throw forbidden('Your role cannot add certificates.');
  const files = (req.files as { buffer: Buffer; originalname: string }[] | undefined) ?? [];
  if (!files.length) throw badRequest('Choose at least one file to upload');
  const out: { id: number; name: string; mime: string }[] = [];
  for (const f of files) {
    out.push(await storeWithRecords(f, req.ws, req.user.id, ['jobOrderDoc'], async (tx, file) => {
      await tx.document.create({ data: { workspace: req.ws, category: 'V6_LR_CERT', title: file.originalName, fileId: file.id, uploadedById: req.user.id } });
      return { id: file.id, name: file.originalName, mime: file.mime };
    }));
  }
  res.status(201).json({ items: out });
});
async function lrFile(req: Request, category: string, uses: (d: Record<string, unknown>, id: number) => boolean) {
  const id = intId(req.params.id);
  const f = await prisma.fileObject.findFirst({ where: { id, workspace: req.ws, documents: { some: { category } } } });
  if (!f) throw notFound('Document not found');
  const a = acc(req);
  const entries = (await prisma.v6Record.findMany({ where: { workspace: req.ws, register: LR, archivedAt: null }, select: { data: true, register: true, createdById: true } })).filter((e) => visible(a, e));
  if (!entries.some((e) => uses((e.data as Record<string, unknown>) ?? {}, id)) && !(f.uploadedById === req.user.id && a.canWrite(LR))) throw notFound('Document not found');
  return f;
}
r.get('/requirement-docs/:id', async (req, res) => {
  await sendFile(res, await lrFile(req, 'V6_LR_DOC', (d, id) => Object.values((d[LR_DOCS] ?? {}) as Record<string, { id?: number }>).some((x) => x?.id === id)));
});
r.get('/certificates/:id', async (req, res) => {
  await sendFile(res, await lrFile(req, 'V6_LR_CERT', (d, id) => Array.isArray(d[LR_CERTS]) && (d[LR_CERTS] as { id?: number }[]).some((x) => x?.id === id)));
});

/**
 * Payment Tracker (Corporate and Management): one row per placement with an actual joining date, calculated from the placements
 * and the payments Finance recorded. Corporate sees payment dates and amounts only (no method, reference or remarks).
 */
r.get('/pr/tracker', async (req, res) => {
  const a = acc(req);
  if (!a.canRead(LP)) throw forbidden('Your role has no access to Professional Recruitment payments.');
  const rows = await prisma.$transaction((tx) => loadTracker(tx, req.ws));
  const full = a.role === 'Management';
  res.json({ today: qatarToday(), full, items: full ? rows : rows.map((x) => ({ ...x, history: x.history.map((h) => ({ date: h.date, amount: h.amount })) })) });
});
/** Finance → Money Received: open Professional Recruitment receivables, with only what allocation needs. */
r.get('/pr/receivables', async (req, res) => {
  const a = acc(req);
  if (!['Finance', 'Management'].includes(a.role)) throw forbidden('Only Finance and Management record Professional Recruitment payments.');
  const rows = await prisma.$transaction((tx) => loadTracker(tx, req.ws));
  res.json({ today: qatarToday(), items: rows.map((x) => ({ ref: x.ref, company: x.company, fee: x.fee, dueDate: x.dueDate, received: x.received, outstanding: x.outstanding, status: x.status })) });
});

r.get('/job-order-docs/:id', async (req, res) => {
  const id = intId(req.params.id);
  const f = await prisma.fileObject.findFirst({ where: { id, workspace: req.ws, documents: { some: { category: 'V6_JOB_ORDER_DOC' } } } });
  if (!f) throw notFound('Document not found');
  const a = acc(req);
  // an entry being edited may refer to a file just uploaded and not yet saved: its uploader may open it
  const entries = (await prisma.v6Record.findMany({ where: { workspace: req.ws, register: 'Job Orders', archivedAt: null }, select: { data: true, register: true, createdById: true } })).filter((e) => visible(a, e));
  const used = entries.some((e) => Object.values(((e.data as Record<string, unknown> | null)?.[JO_DOCS] ?? {}) as Record<string, { id?: number }>).some((x) => x?.id === id));
  if (!used && !(f.uploadedById === req.user.id && a.canWrite('Job Orders'))) throw notFound('Document not found');
  const body = await storage.open(f.storageKey);
  if (!body) throw notFound('The stored file is missing');
  res.setHeader('Content-Type', f.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename="${f.originalName.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, max-age=300');
  body.on('error', () => res.destroy()).pipe(res);
});

/** Recycle Bin: removed entries of the registers (not settings), in the order they were removed (as the prototype lists them). */
r.get('/trash', async (req, res) => {
  if (acc(req).role !== 'Management') throw forbidden('Only Management can open the Recycle Bin');
  const rows = await prisma.v6Record.findMany({ where: { workspace: req.ws, archivedAt: { not: null }, key: null }, orderBy: { archivedAt: 'asc' }, take: 500 });
  res.json({ items: rows.map((x) => ({ id: x.id, page: x.register, data: x.data, reason: x.archiveReason ?? '' })) });
});

/** Audit History: the V6 entries of the activity log, newest first. */
r.get('/audit', async (req, res) => {
  if (acc(req).role !== 'Management') throw forbidden('Only Management can open the Audit History');
  const rows = await prisma.activityLog.findMany({ where: { workspace: req.ws, entity: 'v6' }, orderBy: { at: 'desc' }, take: 500, select: { at: true, recordCode: true, action: true, client: true } });
  res.json({ items: rows.map((x) => ({ date: x.at.toISOString(), page: x.recordCode, action: x.action, record: x.client })) });
});

export default r;
