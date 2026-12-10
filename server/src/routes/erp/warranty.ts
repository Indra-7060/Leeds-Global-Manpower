import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import type { WarrantyCase } from '../../../../src/generated/prisma/client';
import { prisma, type Tx } from '../../db';
import { isErpAdmin } from '../../lib/auth';
import { parse, reqStr, optStr, nullDate, optId, reqInt, defined } from '../../lib/validate';
import { intId, paging, paged, sendCsv, norm } from '../../lib/http';
import { dateOnly, localDate, iso, today, addDaysStr } from '../../lib/dates';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { upload } from '../../services/files';
import { uploadDocumentVersion } from '../../services/documents';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { archivedByName, assertActiveCompany } from '../../services/archive';
import {
  CLAIM_TYPES, CLOSED, EXPIRY_HELP, WARRANTY_ALERT_DAYS, WARRANTY_DIVISIONS, WARRANTY_DOC_CATEGORIES, WARRANTY_FLOW, WARRANTY_NOTICE, WARRANTY_STATUSES,
  computeExpiry, expiryInfo, nextStatus,
} from '../../services/warranty';
import { C } from '../../../../src/lib/config';

/**
 * Warranty / replacement cases (existing warranty_cases table, shared with the Next.js app).
 * Mirrors saveWarranty / advanceStatus('warranties') / deleteSimple in src/lib/repo/mutations-more.ts; audit entity 'warranties'
 * (same as Next.js) so both apps show one history. No money is stored on a case (refund amounts stay in finance tables).
 */
const r = Router();
const ENTITY = 'warranties';
const INVALID = 'Please correct the highlighted fields';
const enumOf = (a: readonly string[]) => a as unknown as [string, ...string[]];

const claimType = z.preprocess((v) => (v === null ? '' : v), z.enum(enumOf(['', ...CLAIM_TYPES])).optional());
const body = z.object({
  division: z.enum(enumOf(WARRANTY_DIVISIONS)),
  clientId: optId(), clientLabel: optStr(190), // registered company OR free-text client / household (Next.js "Client / household")
  candidateId: optId(),
  issue: reqStr(190),
  status: z.enum(enumOf(WARRANTY_STATUSES)).optional(),
  warrantyStart: nullDate(), warrantyExpiry: nullDate(),
  orderId: optId(), domesticCaseId: optId(),
  complaintDate: nullDate(), claimType, resolution: optStr(2000), resolvedAt: nullDate(), notes: optStr(10000),
});
type Body = Partial<z.infer<typeof body>>;

const include = {
  client: { select: { id: true, name: true, archivedAt: true } },
  candidate: { select: { id: true, code: true, name: true, status: true, clientId: true } },
  order: { select: { id: true, code: true, trade: true, qty: true, clientId: true } },
  domesticCase: { select: { id: true, code: true, customer: true, workerName: true, status: true } },
  _count: { select: { documents: true } },
} as const;
const clientName = (w: { client?: { name: string } | null; clientLabel: string }) => w.client?.name ?? w.clientLabel;
const view = <T extends { status: string; warrantyExpiry: Date | null; client?: { name: string } | null; clientLabel: string }>(w: T, t = localDate()) =>
  ({ ...w, clientName: clientName(w), expiry: expiryInfo(w, t), nextStatus: nextStatus(w.status) });

async function findCase(req: Request, id: number) {
  const w = await prisma.warrantyCase.findFirst({ where: { id, workspace: req.ws } });
  if (!w) throw notFound('Warranty case not found');
  return w;
}
const assertActive = (w: { archivedAt: Date | null }) => {
  if (w.archivedAt) throw conflict('This warranty case is archived. An administrator must restore it before it can be changed.');
};

/**
 * Validates links and dates and builds the row exactly like saveWarranty: a registered company is linked, any other typed
 * name is kept as the client label (household); the candidate is optional; expiry = typed expiry, else Labour start + 3 months
 * (illustrative, OQ-8), Domestic none; expiry ≥ start. For an update, fields that were not sent keep their stored value.
 */
async function buildData(req: Request, x: Body, w?: WarrantyCase) {
  const ws = req.ws;
  const has = (k: keyof Body) => x[k] !== undefined;
  const division = (x.division ?? w?.division) as string;
  const fields: Record<string, string> = {};

  // client: registered company or free text
  type Co = { id: number; name: string; archivedAt: Date | null };
  const coSel = { id: true, name: true, archivedAt: true } as const;
  let client: Co | null = null;
  let clientLabel = w?.clientLabel ?? '';
  const clientTouched = !w || has('clientId') || has('clientLabel');
  if (clientTouched) {
    if (x.clientId) {
      client = await prisma.client.findFirst({ where: { id: x.clientId, workspace: ws }, select: coSel });
      if (!client) throw badRequest(INVALID, { clientId: 'Company not found' });
      clientLabel = '';
    } else if (x.clientLabel) {
      client = await prisma.client.findUnique({ where: { workspace_nameKey: { workspace: ws, nameKey: norm(x.clientLabel) } }, select: coSel });
      clientLabel = client ? '' : x.clientLabel;
    } else throw badRequest(INVALID, { clientLabel: 'Choose a registered company or type the client / household name' });
    if (client && client.id !== w?.clientId) assertActiveCompany(client);
  } else if (w?.clientId) client = await prisma.client.findUnique({ where: { id: w.clientId }, select: coSel });

  // candidate (optional)
  const candidateId = has('candidateId') ? x.candidateId ?? null : w?.candidateId ?? null;
  if (x.candidateId && !(await prisma.candidate.findFirst({ where: { id: x.candidateId, workspace: ws }, select: { id: true } }))) fields.candidateId = 'Candidate not found.';

  // dates (Next.js rule: expiry computed for Labour when blank; expiry ≥ start)
  const start = (has('warrantyStart') ? x.warrantyStart : iso(w?.warrantyStart)) || '';
  const typedExpiry = (has('warrantyExpiry') ? x.warrantyExpiry : iso(w?.warrantyExpiry)) || '';
  const expiry = computeExpiry(division, start, typedExpiry);
  if (start && expiry && expiry < start) fields.warrantyExpiry = 'Expiry cannot be before start.';

  // order: must belong to the same (registered) client
  const orderId = has('orderId') ? x.orderId ?? null : w?.orderId ?? null;
  if (orderId) {
    const o = await prisma.order.findFirst({ where: { id: orderId, workspace: ws }, select: { clientId: true } });
    if (!o) fields.orderId = 'Order not found';
    else if (!client) fields.orderId = 'An order can only be linked when the client is a registered company';
    else if (o.clientId !== client.id) fields.orderId = 'The order must belong to the same client';
  }
  // domestic sponsor case: only on a Domestic case
  const domesticCaseId = has('domesticCaseId') ? x.domesticCaseId ?? null : w?.domesticCaseId ?? null;
  if (domesticCaseId) {
    const dc = await prisma.domesticCase.findFirst({ where: { id: domesticCaseId, workspace: ws }, select: { id: true, code: true, archivedAt: true } });
    if (!dc) fields.domesticCaseId = 'Domestic case not found';
    else if (dc.archivedAt && dc.id !== w?.domesticCaseId) fields.domesticCaseId = `${dc.code} is archived – restore it before linking it`;
    else if (division !== 'Domestic') fields.domesticCaseId = 'A domestic sponsor case can only be linked to a Domestic warranty case';
  }
  // complaint / resolution dates (ERP_Analysis_And_Documentation/MODULE_WISE_WORKFLOW.md §B steps 8 and 10)
  const complaint = (has('complaintDate') ? x.complaintDate : iso(w?.complaintDate)) || '';
  const resolved = (has('resolvedAt') ? x.resolvedAt : iso(w?.resolvedAt)) || '';
  if (complaint && start && complaint < start) fields.complaintDate = 'The complaint date cannot be before the warranty start.';
  if (resolved && complaint && resolved < complaint) fields.resolvedAt = 'The resolved date cannot be before the complaint date.';
  if (Object.keys(fields).length) throw badRequest(INVALID, fields);

  const txt = (v: string | undefined) => (v === undefined ? undefined : v || null);
  const data = defined({
    division, clientId: client?.id ?? null, clientLabel, candidateId, issue: x.issue, status: x.status,
    warrantyStart: dateOnly(start), warrantyExpiry: dateOnly(expiry), orderId, domesticCaseId,
    complaintDate: dateOnly(complaint), resolvedAt: dateOnly(resolved), claimType: txt(x.claimType), resolution: txt(x.resolution), notes: txt(x.notes),
  });
  return { data, clientText: client?.name ?? clientLabel };
}

const LABELS: Record<string, string> = {
  division: 'division', clientId: 'client', clientLabel: 'client', candidateId: 'candidate', issue: 'issue', warrantyStart: 'start', warrantyExpiry: 'expiry',
  orderId: 'order', domesticCaseId: 'domestic case', complaintDate: 'complaint date', claimType: 'claim type', resolution: 'resolution', resolvedAt: 'resolved date', notes: 'notes',
};
function changes(before: Record<string, any>, after: Record<string, unknown>) {
  const v = (x: unknown) => (x instanceof Date ? iso(x) : x ?? '');
  const out = new Set<string>();
  for (const [k, val] of Object.entries(after)) {
    if (k === 'status' && val !== before.status) out.add(`status ${before.status} → ${val}`);
    else if (LABELS[k] && v(before[k]) !== v(val)) out.add(LABELS[k]);
  }
  return [...out];
}

// ───────── list, CSV, meta, summary, alerts, lookups ─────────
const listQuery = z.object({
  q: optStr(100), division: optStr(10), status: optStr(30), clientId: optId(), candidateId: optId(), open: optStr(1), archived: optStr(1),
  expiring: z.enum(['', '1', 'alert', 'soon', 'expired']).optional(), sort: z.enum(['', 'code', 'expiry', 'created']).optional(),
});
function listWhere(req: Request, q: z.infer<typeof listQuery>) {
  const t = today(); const limit = dateOnly(addDaysStr(localDate(), WARRANTY_ALERT_DAYS))!;
  const where: any = { workspace: req.ws, archivedAt: q.archived === '1' ? { not: null } : null, division: q.division || undefined, status: q.status || undefined, clientId: q.clientId ?? undefined, candidateId: q.candidateId ?? undefined };
  if (q.open === '1') where.status = q.status || { not: CLOSED };
  if (q.expiring) {
    where.status = q.status && q.status !== CLOSED ? q.status : { not: CLOSED }; // the expiry badge is not shown for Closed cases
    where.warrantyExpiry = q.expiring === 'expired' ? { lt: t } : q.expiring === 'soon' ? { gte: t, lte: limit } : { not: null, lte: limit };
  }
  if (q.q) where.OR = [{ code: { contains: q.q } }, { issue: { contains: q.q } }, { clientLabel: { contains: q.q } }, { client: { name: { contains: q.q } } }, { candidate: { name: { contains: q.q } } }, { candidate: { code: { contains: q.q } } }];
  return where;
}
const orderBy = (s?: string): any => (s === 'expiry' ? [{ warrantyExpiry: { sort: 'asc', nulls: 'last' } }, { code: 'asc' }] : s === 'created' ? { createdAt: 'desc' } : { code: 'asc' });

type ReplCand = { id: number; code: string; name: string; status: string; client: { id: number; name: string }; order: { id: number; code: string } | null };
async function replacementMap(ws: string, ids: (number | null)[]) {
  const list = [...new Set(ids.filter((v): v is number => v != null))];
  if (!list.length) return new Map<number, ReplCand>();
  const rows = await prisma.candidate.findMany({ where: { id: { in: list }, workspace: ws }, select: { id: true, code: true, name: true, status: true, client: { select: { id: true, name: true } }, order: { select: { id: true, code: true } } } });
  return new Map<number, ReplCand>(rows.map((c) => [c.id, c]));
}

r.get('/', async (req, res) => {
  const q = parse(listQuery, req.query);
  const where = listWhere(req, q);
  const t = localDate();
  if (req.query.format === 'csv') {
    const all = await prisma.warrantyCase.findMany({ where, include, orderBy: orderBy(q.sort), take: 20000 });
    const repl = await replacementMap(req.ws, all.map((w) => w.replacementCandidateId));
    return sendCsv(res, `warranty-cases-${t}.csv`, [
      ['Case', 'Division', 'Client', 'Candidate', 'Issue', 'Status', 'Start', 'Expiry', 'Days left', 'Order', 'Domestic case', 'Complaint date', 'Claim type', 'Replacement candidate', 'Resolved', 'Resolution', 'Archived'],
      ...all.map((w) => {
        const e = expiryInfo(w, t); const rc = w.replacementCandidateId ? repl.get(w.replacementCandidateId) : null;
        return [
          w.code, w.division, clientName(w), w.candidate ? `${w.candidate.code} ${w.candidate.name}` : '', w.issue, w.status, iso(w.warrantyStart), iso(w.warrantyExpiry), e.daysLeft ?? '',
          w.order?.code, w.domesticCase?.code, iso(w.complaintDate), w.claimType, rc ? `${rc.code} ${rc.name}` : w.replacementCandidateId ? `#${w.replacementCandidateId}` : '', iso(w.resolvedAt), w.resolution, iso(w.archivedAt),
        ];
      }),
    ]);
  }
  const p = paging(req.query);
  const [items, total] = await Promise.all([prisma.warrantyCase.findMany({ where, include, orderBy: orderBy(q.sort), skip: p.skip, take: p.take }), prisma.warrantyCase.count({ where })]);
  res.json(paged(items.map((w) => view(w, t)), total, p));
});

r.get('/meta', (_req, res) => res.json({
  divisions: WARRANTY_DIVISIONS, statuses: WARRANTY_STATUSES, months: C.warrantyMonths, alertDays: WARRANTY_ALERT_DAYS, claimTypes: CLAIM_TYPES,
  docCategories: WARRANTY_DOC_CATEGORIES, flow: WARRANTY_FLOW, notice: WARRANTY_NOTICE, expiryHelp: EXPIRY_HELP,
}));

/** Small counts for the dashboard (no money is held on warranty cases). Archived cases are not counted. */
r.get('/summary', async (req, res) => {
  const t = today(); const limit = dateOnly(addDaysStr(localDate(), WARRANTY_ALERT_DAYS))!;
  const base = { workspace: req.ws, archivedAt: null };
  const open = { ...base, status: { not: CLOSED } };
  const [total, openCount, expiringSoon, expired, replacements, byStatus, byDivision] = await Promise.all([
    prisma.warrantyCase.count({ where: base }),
    prisma.warrantyCase.count({ where: open }),
    prisma.warrantyCase.count({ where: { ...open, warrantyExpiry: { gte: t, lte: limit } } }),
    prisma.warrantyCase.count({ where: { ...open, warrantyExpiry: { lt: t } } }),
    prisma.warrantyCase.count({ where: { ...base, replacementCandidateId: { not: null } } }),
    prisma.warrantyCase.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    prisma.warrantyCase.groupBy({ by: ['division'], where: open, _count: { _all: true } }),
  ]);
  res.json({
    total, open: openCount, expiringSoon, expired, alert: expiringSoon + expired, replacementsLinked: replacements, alertDays: WARRANTY_ALERT_DAYS,
    byStatus: Object.fromEntries(WARRANTY_STATUSES.map((s) => [s, byStatus.find((g) => g.status === s)?._count._all ?? 0])),
    openByDivision: Object.fromEntries(WARRANTY_DIVISIONS.map((d) => [d, byDivision.find((g) => g.division === d)?._count._all ?? 0])),
  });
});

/** Alerts as in src/lib/domain/alerts.ts: warranty expiring within the alert days (or expired) and open complaints (not Closed). */
r.get('/alerts', async (req, res) => {
  const limit = dateOnly(addDaysStr(localDate(), WARRANTY_ALERT_DAYS))!; const t = localDate();
  const sel = { id: true, code: true, division: true, issue: true, status: true, clientLabel: true, warrantyExpiry: true, client: { select: { name: true } } } as const;
  const [expiring, open] = await Promise.all([
    prisma.warrantyCase.findMany({ where: { workspace: req.ws, archivedAt: null, status: { not: CLOSED }, warrantyExpiry: { not: null, lte: limit } }, select: sel, orderBy: { warrantyExpiry: 'asc' }, take: 200 }),
    prisma.warrantyCase.findMany({ where: { workspace: req.ws, archivedAt: null, status: { not: CLOSED } }, select: sel, orderBy: { code: 'asc' }, take: 200 }),
  ]);
  const item = (w: (typeof open)[number]) => ({ id: w.id, code: w.code, division: w.division, client: clientName(w), issue: w.issue, status: w.status, warrantyExpiry: w.warrantyExpiry, expiry: expiryInfo(w, t) });
  res.json({
    alertDays: WARRANTY_ALERT_DAYS,
    expiring: { label: `Warranty expiring within ${WARRANTY_ALERT_DAYS} days (or expired)`, items: expiring.map(item) },
    openComplaints: { label: 'Open warranty complaints', items: open.map(item) },
  });
});

/** Domestic sponsor cases for the link picker (the domestic module owns the records; this is a read-only lookup). */
r.get('/lookup/domestic', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 100);
  res.json(await prisma.domesticCase.findMany({
    where: { workspace: req.ws, archivedAt: null, ...(q ? { OR: [{ code: { contains: q } }, { customer: { contains: q } }, { workerName: { contains: q } }] } : {}) },
    select: { id: true, code: true, customer: true, workerName: true, status: true }, orderBy: { code: 'desc' }, take: 20,
  }));
});

// ───────── create / read / update ─────────
r.post('/', async (req, res) => {
  const x = parse(body, req.body);
  const { data, clientText } = await buildData(req, x);
  const w = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, req.ws, 'warranty', 'WR', (c) => tx.warrantyCase.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }), 101);
    const row = await tx.warrantyCase.create({ data: { ...(data as any), workspace: req.ws, code, status: x.status ?? 'Pending', createdById: req.user.id } });
    await audit(req, 'WARRANTY_CREATED', ENTITY, row.id, `Warranty case ${code} opened`, { code, client: clientText, tx });
    return row;
  });
  emitApp('ERP', 'warranty:changed', { id: w.id });
  res.status(201).json(w);
});

async function deleteBlockers(db: Tx | typeof prisma, w: WarrantyCase) {
  const docs = await db.document.count({ where: { warrantyCaseId: w.id } });
  return [
    docs && `${docs} document version(s) are stored on this case – archive it instead`,
    w.replacementCandidateId && 'a replacement candidate is linked – unlink it first or archive the case',
    w.orderId && 'an order is linked – remove the link first or archive the case',
    w.domesticCaseId && 'a domestic sponsor case is linked – remove the link first or archive the case',
  ].filter(Boolean) as string[];
}

r.get('/:id', async (req, res) => {
  const id = intId(req.params.id);
  const w = await prisma.warrantyCase.findFirst({ where: { id, workspace: req.ws }, include: {
    ...include,
    documents: { orderBy: [{ category: 'asc' }, { version: 'desc' }], include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } },
  } });
  if (!w) throw notFound('Warranty case not found');
  const repl = await replacementMap(req.ws, [w.replacementCandidateId]);
  const userIds = [...new Set([w.createdById, ...w.documents.map((d) => d.uploadedById)].filter((v): v is number => v != null))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json({
    ...view(w),
    replacementCandidate: w.replacementCandidateId ? repl.get(w.replacementCandidateId) ?? { id: w.replacementCandidateId, missing: true } : null,
    documents: w.documents.map((d) => ({ ...d, uploadedBy: d.uploadedById ? users.get(d.uploadedById) ?? null : null })),
    createdBy: w.createdById ? users.get(w.createdById) ?? null : null,
    archivedBy: await archivedByName(w),
    deleteBlockers: await deleteBlockers(prisma, w),
  });
});

r.put('/:id', async (req, res) => {
  const w = await findCase(req, intId(req.params.id));
  assertActive(w);
  const x = parse(body.partial(), req.body);
  const { data, clientText } = await buildData(req, x, w);
  const changed = changes(w, data);
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.warrantyCase.update({ where: { id: w.id }, data: { ...(data as any), updatedAt: new Date() } });
    await audit(req, 'WARRANTY_UPDATED', ENTITY, w.id, `Warranty case ${w.code} updated${changed.length ? ` (${changed.join(', ')})` : ''}`, { code: w.code, client: clientText, tx });
    return row;
  });
  emitApp('ERP', 'warranty:changed', { id: w.id });
  res.json(u);
});

/** "Next step" (advanceStatus): one step along C.warrantyStatuses; refused at the last step. Row-locked so two clicks cannot skip a step. */
r.post('/:id/advance', async (req, res) => {
  const id = intId(req.params.id);
  const { expected } = parse(z.object({ expected: optStr(30) }), req.body); // the status the user saw when confirming
  const out = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM warranty_cases WHERE id = ${id} FOR UPDATE`;
    const w = await tx.warrantyCase.findFirst({ where: { id, workspace: req.ws }, include: { client: { select: { name: true } } } });
    if (!w) throw notFound('Warranty case not found');
    assertActive(w);
    if (expected && expected !== w.status) throw conflict(`This case has meanwhile moved to ${w.status}. Reload and try again.`);
    const next = nextStatus(w.status);
    if (!next) throw conflict('Already at the last step.');
    const row = await tx.warrantyCase.update({ where: { id }, data: { status: next, updatedAt: new Date() } });
    await audit(req, 'WARRANTY_STATUS', ENTITY, id, `${w.code}: ${w.status} → ${next}`, { code: w.code, client: clientName(w), tx });
    return row;
  });
  emitApp('ERP', 'warranty:changed', { id });
  res.json(out);
});

// ───────── replacement tracking (recorded link only – no replacement rule, W2) ─────────
r.post('/:id/replacement', async (req, res) => {
  const w = await findCase(req, intId(req.params.id));
  assertActive(w);
  const { candidateId } = parse(z.object({ candidateId: reqInt(1) }), req.body);
  const c = await prisma.candidate.findFirst({ where: { id: candidateId, workspace: req.ws }, select: { id: true, code: true, name: true, clientId: true } });
  if (!c) throw badRequest(INVALID, { candidateId: 'Candidate not found' });
  // same rule as the order link: a case for a registered company takes a replacement from that company's candidates
  if (w.clientId && c.clientId && c.clientId !== w.clientId) throw badRequest(INVALID, { candidateId: `${c.code} belongs to a different client than this warranty case` });
  if (c.id === w.candidateId) throw badRequest(INVALID, { candidateId: 'The replacement must be a different candidate from the original one' });
  if (c.id === w.replacementCandidateId) throw conflict(`${c.code} is already recorded as the replacement`);
  const prev = w.replacementCandidateId ? await prisma.candidate.findUnique({ where: { id: w.replacementCandidateId }, select: { code: true } }) : null;
  const was = w.replacementCandidateId ? ` (was ${prev?.code ?? `#${w.replacementCandidateId}`})` : '';
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.warrantyCase.update({ where: { id: w.id }, data: { replacementCandidateId: c.id, updatedAt: new Date() } });
    await audit(req, 'WARRANTY_REPLACEMENT_LINKED', ENTITY, w.id, `${w.code}: replacement candidate ${c.code} ${c.name} recorded${was}`, { code: w.code, tx });
    return row;
  });
  emitApp('ERP', 'warranty:changed', { id: w.id });
  res.json(u);
});
r.delete('/:id/replacement', async (req, res) => {
  const w = await findCase(req, intId(req.params.id));
  assertActive(w);
  if (!w.replacementCandidateId) throw conflict('No replacement candidate is recorded on this case');
  const prev = await prisma.candidate.findUnique({ where: { id: w.replacementCandidateId }, select: { code: true } });
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.warrantyCase.update({ where: { id: w.id }, data: { replacementCandidateId: null, updatedAt: new Date() } });
    await audit(req, 'WARRANTY_REPLACEMENT_UNLINKED', ENTITY, w.id, `${w.code}: replacement candidate ${prev?.code ?? `#${w.replacementCandidateId}`} unlinked`, { code: w.code, tx });
    return row;
  });
  emitApp('ERP', 'warranty:changed', { id: w.id });
  res.json(u);
});

// ───────── documents (versioned; owner { warrantyCaseId }) ─────────
r.get('/:id/documents', async (req, res) => {
  const w = await findCase(req, intId(req.params.id));
  const docs = await prisma.document.findMany({ where: { warrantyCaseId: w.id }, orderBy: [{ category: 'asc' }, { version: 'desc' }], include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(docs.map((d) => d.uploadedById).filter((v): v is number => v != null))] } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json(docs.map((d) => ({ ...d, uploadedBy: d.uploadedById ? users.get(d.uploadedById) ?? null : null })));
});
r.post('/:id/documents', upload.single('file'), async (req, res) => {
  const w = await findCase(req, intId(req.params.id));
  assertActive(w);
  const x = parse(z.object({ category: z.enum(enumOf(WARRANTY_DOC_CATEGORIES)), title: optStr(190), note: optStr(190) }), req.body);
  if (!req.file) throw badRequest('Choose a file', { file: 'Required' });
  const { doc } = await uploadDocumentVersion(req.ws, req.user.id, { warrantyCaseId: w.id }, x.category, req.file, { title: x.title, note: x.note });
  const replaced = doc.version > 1;
  await audit(req, replaced ? 'DOCUMENT_REPLACED' : 'DOCUMENT_UPLOADED', ENTITY, w.id, `${x.category} v${doc.version} ${replaced ? 'uploaded (replaces the earlier version)' : 'uploaded'} for ${w.code}`, { code: w.code });
  emitApp('ERP', 'warranty:changed', { id: w.id });
  res.status(201).json(doc);
});

// ───────── history (activity_log rows of this case, from both apps) ─────────
r.get('/:id/history', async (req, res) => {
  const w = await findCase(req, intId(req.params.id));
  res.json(await prisma.activityLog.findMany({
    where: { workspace: req.ws, entity: ENTITY, OR: [{ entityId: String(w.id) }, { recordCode: w.code }] },
    orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 300, select: { id: true, at: true, action: true, app: true, text: true, role: true, user: { select: { name: true } } },
  }));
});

// ───────── archive / restore (administrators, with a reason) and delete ─────────
r.post('/:id/archive', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can archive a warranty case');
  const w = await findCase(req, intId(req.params.id));
  if (w.archivedAt) throw conflict('This warranty case is already archived');
  const { reason } = parse(z.object({ reason: reqStr(190) }), req.body);
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.warrantyCase.update({ where: { id: w.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason } });
    await audit(req, 'WARRANTY_ARCHIVED', ENTITY, w.id, `Warranty case ${w.code} archived: ${reason}`, { code: w.code, tx });
    return row;
  });
  emitApp('ERP', 'warranty:changed', { id: w.id });
  res.json(u);
});
r.post('/:id/restore', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can restore a warranty case');
  const w = await findCase(req, intId(req.params.id));
  if (!w.archivedAt) throw conflict('This warranty case is not archived');
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.warrantyCase.update({ where: { id: w.id }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
    await audit(req, 'WARRANTY_RESTORED', ENTITY, w.id, `Warranty case ${w.code} restored from the archive`, { code: w.code, tx });
    return row;
  });
  emitApp('ERP', 'warranty:changed', { id: w.id });
  res.json(u);
});
/** Next.js lets a "full"-level user delete any case; here: administrators only, and only while no documents or links exist. */
r.delete('/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete a warranty case');
  const id = intId(req.params.id);
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM warranty_cases WHERE id = ${id} FOR UPDATE`;
    const row = await tx.warrantyCase.findFirst({ where: { id, workspace: req.ws }, include: { client: { select: { name: true } } } });
    if (!row) throw notFound('Warranty case not found');
    const blockers = await deleteBlockers(tx, row);
    if (blockers.length) throw conflict(`${row.code} cannot be deleted: ${blockers.join('; ')}.`, { blockers });
    await tx.warrantyCase.delete({ where: { id } });
    await audit(req, 'WARRANTY_DELETED', ENTITY, id, `Warranty case ${row.code} deleted`, { code: row.code, client: clientName(row), tx });
  });
  emitApp('ERP', 'warranty:changed', { id });
  res.json({ ok: true });
});
export default r;
