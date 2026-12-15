import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { prisma } from '../../db';
import { C } from '../../../../src/lib/config';
import * as V from '../../../../src/lib/domain/v8';
import { diffDays } from '../../../../src/lib/util';
import { can } from '../../lib/roles';
import { parse, optStr, reqStr } from '../../lib/validate';
import { intId, paging, paged, sendCsv } from '../../lib/http';
import { addDaysStr, dateOnly, iso, localDate } from '../../lib/dates';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { archivedByName } from '../../services/archive';
import { nextCode } from '../../services/numbering';
import { addContractVersion, readContractVersion, uploadLimitMB, UPLOAD_EXTENSIONS, zipContracts } from '../../services/contractStore';
import { blobRefs } from '../../services/blobUploads';

/**
 * Contract library (V8 §3). Mirrors the Next.js app: src/app/(app)/contracts/page.tsx, saveContract (repo/mutations-v8.ts),
 * setContractArchived (repo/mutations-v8b.ts) and the encrypted file store (repo/contracts.ts → services/contractStore.ts).
 * View = erp.contracts.view, write = erp.contracts.manage (md + nitija; Next.js contracts.view / contracts.manage, assumption V8-Q1, client question K1).
 * Contracts are NEVER deleted (Next.js rule) — only archived; every version is kept; every download / ZIP is audited.
 */
const ENTITY = 'contracts';
const NO_VIEW = 'Contracts are available to the Managing Director and Admin Manager.';
const NO_MANAGE = 'Contracts are managed by the Managing Director and Admin Manager.';
const DIVISIONS = C.v8.contractDivisions.map((d) => d[0]);
const divisionLabel = (d: string) => C.v8.contractDivisions.find((x) => x[0] === d)?.[1] ?? d;
const BANDS = ['Expired', 'Within 7 days', 'Within 30 days', 'Within 90 days', 'OK'] as const;

const r = Router();
r.use((req, _res, next) => { if (!can(req.user.role, 'erp.contracts.view')) throw forbidden(NO_VIEW); next(); });
const manage = (req: Request, _res: Response, next: NextFunction) => { if (!can(req.user.role, 'erp.contracts.manage')) throw forbidden(NO_MANAGE); next(); };

// ───────── helpers ─────────
const today = () => localDate();
const band = (expiry: Date | null, t = today()) => V.expiryBand(iso(expiry), t);
const daysLeft = (expiry: Date | null, t = today()) => (expiry ? diffDays(t, iso(expiry)) : null);
const ownerOf = (c: { client?: { name: string } | null; domesticCase?: { customer: string; code: string } | null }) => c.client?.name ?? c.domesticCase?.customer ?? '';
const asciiName = (s: string) => s.replace(/"/g, '').replace(/[^\x20-\x7e]/g, '_');

/** Prisma filter for one expiry band — same thresholds as V.expiryBand (C.v8.contractAlertDays sorted: 7, 30, 90). */
function bandWhere(b: string, t: string) {
  const [a, m, z3] = [...C.v8.contractAlertDays].sort((x, y) => x - y);
  const d = (n: number) => dateOnly(addDaysStr(t, n))!;
  switch (b) {
    case 'Expired': return { expiryDate: { lt: d(0) } };
    case 'Within 7 days': return { expiryDate: { gte: d(0), lte: d(a) } };
    case 'Within 30 days': return { expiryDate: { gt: d(a), lte: d(m) } };
    case 'Within 90 days': return { expiryDate: { gt: d(m), lte: d(z3) } };
    case 'OK': return { OR: [{ expiryDate: null }, { expiryDate: { gt: d(z3) } }] };
    default: return {};
  }
}

const listInclude = { client: { select: { id: true, name: true } }, domesticCase: { select: { id: true, code: true, customer: true } }, order: { select: { id: true, code: true } },
  versions: { orderBy: { version: 'asc' as const }, select: { id: true, version: true, filename: true, size: true, uploadedAt: true } } };
function row(c: any, t: string) {
  return { id: c.id, code: c.code, division: c.division, divisionLabel: divisionLabel(c.division), owner: ownerOf(c) || '—', ownerKind: c.domesticCaseId ? 'Individual sponsor' : 'Company',
    client: c.client, domesticCase: c.domesticCase, order: c.order, title: c.title, agreementType: c.agreementType, signedDate: c.signedDate, effectiveDate: c.effectiveDate, expiryDate: c.expiryDate,
    band: band(c.expiryDate, t) || (c.expiryDate ? 'OK' : ''), daysLeft: daysLeft(c.expiryDate, t), archivedAt: c.archivedAt, archiveReason: c.archiveReason, versions: c.versions };
}

// ───────── meta / lookups ─────────
r.get('/meta', (req, res) => {
  res.json({ divisions: C.v8.contractDivisions.map(([value, label]) => ({ value, label })), agreementTypes: C.v8.agreementTypes, alertDays: C.v8.contractAlertDays,
    uploadExtensions: UPLOAD_EXTENSIONS, uploadMaxMB: uploadLimitMB(), canManage: can(req.user.role, 'erp.contracts.manage'), virusScan: false });
});
/** Pickers for the form: companies (all segments, like Next.js allClients), sponsor cases, orders (optionally of one company). */
r.get('/lookup/:kind', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  if (req.params.kind === 'clients') {
    return res.json(await prisma.client.findMany({ where: { workspace: req.ws, archivedAt: null, ...(q ? { name: { contains: q } } : {}) }, select: { id: true, name: true, segment: true }, orderBy: { name: 'asc' }, take: 30 }));
  }
  if (req.params.kind === 'cases') {
    return res.json(await prisma.domesticCase.findMany({ where: { workspace: req.ws, archivedAt: null, ...(q ? { OR: [{ code: { contains: q } }, { customer: { contains: q } }] } : {}) }, select: { id: true, code: true, customer: true }, orderBy: { code: 'desc' }, take: 30 }));
  }
  if (req.params.kind === 'orders') {
    const clientId = Number(req.query.clientId) || undefined;
    return res.json(await prisma.order.findMany({ where: { workspace: req.ws, ...(clientId ? { clientId } : {}), ...(q ? { OR: [{ code: { contains: q } }, { trade: { contains: q } }] } : {}) }, select: { id: true, code: true, trade: true, qty: true, clientId: true, client: { select: { name: true } } }, orderBy: { id: 'desc' }, take: 30 }));
  }
  throw notFound();
});

// ───────── dashboard summary (active contracts only, as Next.js dashboard-v8) ─────────
r.get('/summary', async (req, res) => {
  const t = today();
  const cs = await prisma.contract.findMany({ where: { workspace: req.ws, archivedAt: null }, select: { expiryDate: true } });
  const bands = cs.map((c) => band(c.expiryDate, t));
  const n = (b: string) => bands.filter((x) => x === b).length;
  res.json({ active: cs.length, expired: n('Expired'), within7: n('Within 7 days'), within30: n('Within 30 days'), within90: n('Within 90 days'), expiring: bands.filter(Boolean).length, alertDays: C.v8.contractAlertDays });
});

// ───────── list ─────────
r.get('/', async (req, res) => {
  const q = parse(z.object({ q: optStr(100), division: z.enum(['all', ...DIVISIONS] as [string, ...string[]]).optional(), archived: optStr(1), band: z.enum(BANDS).optional() }), req.query);
  const p = paging(req.query); const t = today();
  const base = { workspace: req.ws };
  const where: any = { ...base, archivedAt: q.archived === '1' ? { not: null } : null, AND: [] as any[] };
  if (q.division && q.division !== 'all') where.division = q.division;
  if (q.band) where.AND.push(bandWhere(q.band, t));
  if (q.q) where.AND.push({ OR: [{ code: { contains: q.q } }, { title: { contains: q.q } }, { agreementType: { contains: q.q } }, { client: { name: { contains: q.q } } }, { domesticCase: { customer: { contains: q.q } } }, { domesticCase: { code: { contains: q.q } } }] });
  const cSort: Record<string, any> = { newest: [{ createdAt: 'desc' }], code: [{ code: 'asc' }], title: [{ title: 'asc' }, { code: 'asc' }] };
  const orderBy = cSort[String(req.query.sort)] ?? [{ expiryDate: 'asc' as const }, { code: 'asc' as const }]; // default = Next.js order
  if (req.query.format === 'csv') {
    const all = await prisma.contract.findMany({ where, include: listInclude, orderBy, take: 20000 });
    // columns of the Next.js "Contract Expiry" report (src/lib/repo/reports-v8.ts)
    await audit(req, 'CONTRACTS_EXPORTED', ENTITY, null, `Contract list exported to CSV (${all.length} row(s))`);
    return sendCsv(res, `contracts-${t}.csv`, [['Contract', 'Division', 'Company / Sponsor', 'Title', 'Agreement type', 'Signed', 'Expiry', 'Alert', 'Days left', 'Files'],
      ...all.map((c) => { const e = iso(c.expiryDate); return [c.code, c.division, ownerOf(c), c.title, c.agreementType, iso(c.signedDate), e, V.expiryBand(e, t) || (e ? 'OK' : 'No expiry'), e ? diffDays(t, e) : '', c.versions.length]; })]);
  }
  const [items, total, active, archivedGroups, folderRows] = await Promise.all([
    prisma.contract.findMany({ where, include: listInclude, orderBy, skip: p.skip, take: p.take }),
    prisma.contract.count({ where }),
    prisma.contract.findMany({ where: { ...base, archivedAt: null }, select: { division: true, expiryDate: true, _count: { select: { versions: true } } } }),
    prisma.contract.groupBy({ by: ['division'], where: { ...base, archivedAt: { not: null } }, _count: { _all: true } }),
    // one ZIP per company / sponsor folder of the current selection (Next.js "Download a whole folder")
    prisma.contract.findMany({ where, select: { clientId: true, domesticCaseId: true, client: { select: { name: true } }, domesticCase: { select: { customer: true, code: true } }, _count: { select: { versions: true } } } }),
  ]);
  const bands = active.map((c) => band(c.expiryDate, t));
  const nb = (b: string) => bands.filter((x) => x === b).length;
  const folders = new Map<string, { key: string; name: string; contracts: number; files: number }>();
  for (const c of folderRows) {
    const key = c.clientId ? `client=${c.clientId}` : `case=${c.domesticCaseId}`;
    const f = folders.get(key) ?? { key, name: c.client?.name ?? (c.domesticCase?.customer || c.domesticCase?.code) ?? '?', contracts: 0, files: 0 };
    f.contracts++; f.files += c._count.versions; folders.set(key, f);
  }
  const archivedBy: Record<string, number> = Object.fromEntries(archivedGroups.map((g) => [g.division, g._count._all]));
  const archivedTotal = Object.values(archivedBy).reduce((a, b) => a + b, 0);
  res.json({
    ...paged(items.map((c) => row(c, t)), total, p),
    metrics: { active: active.length, files: active.reduce((n, c) => n + c._count.versions, 0), archived: archivedTotal, expired: nb('Expired'), within7: nb('Within 7 days'), within30: nb('Within 30 days'), within90: nb('Within 90 days') },
    tabs: Object.fromEntries(['all', ...DIVISIONS].map((d) => [d, { active: d === 'all' ? active.length : active.filter((c) => c.division === d).length, archived: d === 'all' ? archivedTotal : archivedBy[d] ?? 0 }])),
    folders: [...folders.values()].filter((f) => f.files),
  });
});

// ───────── downloads (view permission; every download is written to the audit log) ─────────
r.get('/versions/:vid/download', async (req, res) => {
  const f = await readContractVersion(req.ws, intId(req.params.vid, 'version'));
  await audit(req, 'CONTRACT_DOWNLOADED', ENTITY, f.contract.id, `Downloaded ${f.contract.code} version ${f.version} (${f.filename})`, { code: f.contract.code });
  res.setHeader('Content-Type', f.mime);
  res.setHeader('Content-Disposition', `attachment; filename="${asciiName(f.filename)}"; filename*=UTF-8''${encodeURIComponent(f.filename)}`);
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(f.buf);
});
/** GET ?client=<id> | ?case=<id> | ?division=<labour|domestic|corporate> | ?contract=<id> → ZIP of every version of the matching contracts. */
r.get('/zip', async (req, res) => {
  const n = (k: string) => { const v = req.query[k]; return v && Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : undefined; };
  const division = req.query.division ? String(req.query.division) : undefined;
  if (division && !DIVISIONS.includes(division)) throw badRequest('Unknown division');
  const zf = await zipContracts(req.ws, { clientId: n('client'), caseId: n('case'), division, contractId: n('contract') });
  await audit(req, 'CONTRACTS_ZIP_DOWNLOADED', ENTITY, n('contract') ?? null, `Bulk ZIP download of ${zf.files} contract file(s) — ${zf.label}`, { code: zf.code });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${asciiName(zf.name)}"`);
  res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Row-Count', String(zf.files));
  res.send(zf.buf);
});

// ───────── detail + history ─────────
async function history(ws: string, code: string, id: number) {
  const rows = await prisma.activityLog.findMany({ where: { workspace: ws, entity: ENTITY, OR: [{ recordCode: code }, { entityId: String(id), app: { not: '' } }] }, orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 300, include: { user: { select: { name: true } } } });
  return rows.map((h) => ({ id: h.id, at: h.at, user: h.user?.name ?? '', role: h.role, action: h.action, app: h.app || 'Next.js', text: h.text }));
}
async function findContract(req: Request) {
  const c = await prisma.contract.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!c) throw notFound('Contract not found.');
  return c;
}
r.get('/:id', async (req, res) => {
  const c = await prisma.contract.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: {
    client: { select: { id: true, name: true, archivedAt: true } }, domesticCase: { select: { id: true, code: true, customer: true } }, order: { select: { id: true, code: true, trade: true, qty: true, status: true } },
    versions: { orderBy: { version: 'desc' }, select: { id: true, version: true, filename: true, mime: true, size: true, sha256: true, note: true, uploadedAt: true, uploadedById: true } },
  } });
  if (!c) throw notFound('Contract not found.');
  const t = today();
  const userIds = [...new Set([c.createdById, ...c.versions.map((v) => v.uploadedById)].filter((x): x is number => !!x))];
  const users = Object.fromEntries((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json({ ...c, divisionLabel: divisionLabel(c.division), owner: ownerOf(c), ownerKind: c.domesticCaseId ? 'Individual sponsor' : 'Company', band: band(c.expiryDate, t) || (c.expiryDate ? 'OK' : ''), daysLeft: daysLeft(c.expiryDate, t),
    createdBy: c.createdById ? users[c.createdById] ?? null : null, archivedBy: await archivedByName(c), canManage: can(req.user.role, 'erp.contracts.manage'),
    versions: c.versions.map((v) => ({ ...v, uploadedBy: v.uploadedById ? users[v.uploadedById] ?? null : null })), history: await history(req.ws, c.code, c.id) });
});
r.get('/:id/history', async (req, res) => { const c = await findContract(req); res.json(await history(req.ws, c.code, c.id)); });

// ───────── create / edit (saveContract rules) ─────────
const LABELS: Record<string, string> = { division: 'Division', title: 'Title', agreementType: 'Agreement type', signedDate: 'Signed date', effectiveDate: 'Effective date', expiryDate: 'Expiry date', billingTerms: 'Billing terms', warrantyTerms: 'Warranty terms', notes: 'Notes' };
const idOf = (v: unknown) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : 0; };
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
/** Port of validateInput('contracts') (src/lib/forms.ts + forms-v8.ts) and the saveContract cross-field rules, with the same messages. */
function validate(input: Record<string, unknown>, editing: boolean) {
  const e: Record<string, string> = {};
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string).trim() : input[k] == null ? '' : String(input[k]));
  const pick = (k: string, options: readonly string[], def: string) => {
    const v = s(k);
    if (!v) { if (!editing) return def; e[k] = `${LABELS[k]} is required.`; return ''; }
    const hit = options.find((o) => o.toLowerCase() === v.toLowerCase());
    if (hit === undefined) e[k] = `${LABELS[k]}: "${v}" is not an allowed value.`;
    return hit ?? '';
  };
  const text = (k: string, max: number, required = false) => { const v = s(k); if (!v && required) e[k] = `${LABELS[k]} is required.`; else if (v.length > max) e[k] = `${LABELS[k]} is too long (max ${max}).`; return v; };
  const date = (k: string) => { const v = s(k); if (v && !isDate(v)) { e[k] = `${LABELS[k]} is not a valid date.`; return ''; } return v; };
  const x = {
    division: pick('division', DIVISIONS, 'labour'), clientId: idOf(input.clientId), domesticCaseId: idOf(input.domesticCaseId), orderId: idOf(input.orderId),
    title: text('title', 200, true), agreementType: pick('agreementType', C.v8.agreementTypes, 'Manpower supply agreement'),
    signedDate: date('signedDate'), effectiveDate: date('effectiveDate'), expiryDate: date('expiryDate'),
    billingTerms: text('billingTerms', 2000), warrantyTerms: text('warrantyTerms', 2000), notes: text('notes', 2000),
  };
  if (Object.keys(e).length) throw badRequest('Please correct the highlighted fields', e);
  const dom = x.division === 'domestic', one = (k: string, m: string) => badRequest(m, { [k]: m });
  if (dom && !x.domesticCaseId) throw one('domesticCaseId', 'Domestic contracts are filed under an individual sponsor.');
  if (dom && x.clientId) throw one('clientId', 'Domestic contracts are never filed under a company — remove the company.');
  if (!dom && !x.clientId) throw one('clientId', 'Choose the company this contract belongs to.');
  if (!dom && x.domesticCaseId) throw one('domesticCaseId', 'Only Domestic contracts are filed under a sponsor.');
  // orders are Blue-Collar company orders: a sponsor's (domestic) contract has no order to link
  if (dom && x.orderId) throw one('orderId', 'Domestic contracts cannot be linked to an order — remove the order.');
  if (x.signedDate && x.expiryDate && x.expiryDate < x.signedDate) throw one('expiryDate', 'Expiry cannot be before the signed date.');
  if (x.effectiveDate && x.expiryDate && x.expiryDate < x.effectiveDate) throw one('expiryDate', 'Expiry cannot be before the effective date.');
  return x;
}
type ContractRow = NonNullable<Awaited<ReturnType<typeof prisma.contract.findFirst>>>;
const FIELD_NAMES: Record<string, string> = { clientId: 'company', domesticCaseId: 'sponsor', orderId: 'linked order', ...Object.fromEntries(Object.entries(LABELS).map(([k, l]) => [k, l.toLowerCase()])) };
async function save(req: Request, existing?: ContractRow) {
  const x = validate(req.body ?? {}, !!existing);
  const ws = req.ws, one = (k: string, m: string) => badRequest(m, { [k]: m });
  return prisma.$transaction(async (tx) => {
    const client = x.clientId ? await tx.client.findFirst({ where: { id: x.clientId, workspace: ws } }) : null;
    if (x.clientId && !client) throw one('clientId', 'Company not found.');
    // ERP archive convention (services/archive.ts): an archived company / sponsor case receives no NEW contracts; an existing link may stay
    if (client?.archivedAt && client.id !== existing?.clientId) throw conflict(`${client.name} is archived. An administrator must restore it before new work can be added.`, { clientId: 'Archived company' });
    const sc = x.domesticCaseId ? await tx.domesticCase.findFirst({ where: { id: x.domesticCaseId, workspace: ws } }) : null;
    if (x.domesticCaseId && !sc) throw one('domesticCaseId', 'Sponsor case not found.');
    if (sc?.archivedAt && sc.id !== existing?.domesticCaseId) throw conflict(`Sponsor case ${sc.code} is archived. It must be restored before new work can be added.`, { domesticCaseId: 'Archived sponsor case' });
    const order = x.orderId ? await tx.order.findFirst({ where: { id: x.orderId, workspace: ws } }) : null;
    if (x.orderId && !order) throw one('orderId', 'Order not found.');
    if (order && client && order.clientId !== client.id) throw one('orderId', `Order ${order.code} belongs to a different company.`);
    const data = { division: x.division, clientId: client?.id ?? null, domesticCaseId: sc?.id ?? null, title: x.title, agreementType: x.agreementType, signedDate: dateOnly(x.signedDate), effectiveDate: dateOnly(x.effectiveDate), expiryDate: dateOnly(x.expiryDate), orderId: order?.id ?? null, billingTerms: x.billingTerms, warrantyTerms: x.warrantyTerms, notes: x.notes };
    const party = client?.name ?? sc?.customer ?? '';
    if (existing) {
      const changed = (Object.keys(data) as (keyof typeof data)[]).filter((k) => { const a: any = existing[k], b: any = data[k]; return a instanceof Date || b instanceof Date ? iso(a) !== iso(b) : (a ?? null) !== (b ?? null); });
      const u = await tx.contract.update({ where: { id: existing.id }, data: { ...data, updatedAt: new Date() } });
      await audit(req, 'CONTRACT_UPDATED', ENTITY, existing.id, `Contract ${existing.code} details updated${changed.length ? ` (${changed.map((k) => FIELD_NAMES[k] ?? k).join(', ')})` : ''}`, { code: existing.code, client: party, tx });
      return u;
    }
    const code = await nextCode(tx, ws, 'contract', 'CT', (c) => tx.contract.findFirst({ where: { workspace: ws, code: c }, select: { id: true } }));
    const c = await tx.contract.create({ data: { ...data, workspace: ws, code, createdById: req.user.id } });
    await audit(req, 'CONTRACT_CREATED', ENTITY, c.id, `Contract ${code} “${x.title}” created`, { code, client: party, tx });
    return c;
  });
}
r.post('/', manage, async (req, res) => {
  const c = await save(req);
  emitApp('ERP', 'contract:changed', { id: c.id });
  res.status(201).json(c);
});
r.put('/:id', manage, async (req, res) => {
  const c = await save(req, await findContract(req));
  emitApp('ERP', 'contract:changed', { id: c.id });
  res.json(c);
});

// ───────── upload a new version (never overwrites) ─────────
const upload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: uploadLimitMB() * 1024 * 1024 + 1, files: 1 } });
const single = (req: Request, res: Response, next: NextFunction) => upload.single('file')(req, res, (err: unknown) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') return next(badRequest(`File is larger than ${uploadLimitMB()} MB.`));
  next(err);
});
r.post('/:id/versions', manage, single, blobRefs('file', 1, 'single', uploadLimitMB() * 1024 * 1024 + 1), async (req, res) => {
  const c = await findContract(req);
  if (!req.file) throw badRequest('Choose a contract and a file.');
  const note = parse(z.object({ note: optStr(300) }), req.body).note ?? '';
  const v = await addContractVersion(req.ws, req.user.id, c, { name: req.file.originalname, buf: req.file.buffer }, note);
  await audit(req, 'CONTRACT_VERSION_UPLOADED', ENTITY, c.id, `Uploaded ${c.code} version ${v.version}: ${v.filename} (${v.size} bytes)`, { code: c.code });
  emitApp('ERP', 'contract:changed', { id: c.id });
  const { storageKey: _key, ...out } = v;
  res.status(201).json({ ...out, label: `${c.code} v${v.version}` });
});

// ───────── archive / restore (never a delete — there is deliberately no DELETE route) ─────────
r.post('/:id/archive', manage, async (req, res) => {
  const c = await findContract(req);
  if (c.archivedAt) throw conflict('This contract is already archived');
  const { reason } = parse(z.object({ reason: reqStr(190) }), req.body);
  const u = await prisma.$transaction(async (tx) => {
    const u = await tx.contract.update({ where: { id: c.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason, updatedAt: new Date() } });
    await audit(req, 'CONTRACT_ARCHIVED', ENTITY, c.id, `Contract ${c.code} archived (files kept): ${reason}`, { code: c.code, tx });
    return u;
  });
  emitApp('ERP', 'contract:changed', { id: c.id });
  res.json(u);
});
r.post('/:id/restore', manage, async (req, res) => {
  const c = await findContract(req);
  if (!c.archivedAt) throw conflict('This contract is not archived');
  const { reason } = parse(z.object({ reason: optStr(190) }), req.body);
  const u = await prisma.$transaction(async (tx) => {
    const u = await tx.contract.update({ where: { id: c.id }, data: { archivedAt: null, archivedById: null, archiveReason: null, updatedAt: new Date() } });
    await audit(req, 'CONTRACT_RESTORED', ENTITY, c.id, `Contract ${c.code} restored from the archive${reason ? `: ${reason}` : ''}${c.archiveReason ? ` (was archived: ${c.archiveReason})` : ''}`, { code: c.code, tx });
    return u;
  });
  emitApp('ERP', 'contract:changed', { id: c.id });
  res.json(u);
});

export default r;
