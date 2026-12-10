import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma, type Tx } from '../../db';
import { isErpAdmin } from '../../lib/auth';
import { parse, optStr, optDate, optId, reqInt } from '../../lib/validate';
import { intId, paging, paged, sendCsv } from '../../lib/http';
import { dateOnly, localDate, iso } from '../../lib/dates';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { C } from '../../../../src/lib/config';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { upload } from '../../services/files';
import { uploadDocumentVersion } from '../../services/documents';
import { archivedByName, assertActiveCompany } from '../../services/archive';

/**
 * Demand letters (existing demand_letters table, shared with the Next.js app).
 * Mirrors Next.js `saveDemand` / `deleteSimple('demands')` (src/lib/repo/mutations-more.ts) and the `demands` form
 * (src/lib/forms.ts): client required, optional linked order, code DL-1001 from the shared `demand` counter,
 * statuses C.demandStatuses, signed Yes/No (default No). History rows use the Next.js entity string `demands`.
 */
const r = Router();
const ENTITY = 'demands';
const STATUSES = C.demandStatuses as readonly string[];
const SIGNED = ['Yes', 'No'] as const;
/** Scanned / signed letter (V4 attachment type "Demand Letter"). */
export const DEMAND_DOC_CATEGORIES = ['DEMAND_LETTER'] as const;

// Next.js validateInput: text fields max 200 characters; select values match case-insensitively.
const txt = () => optStr(200);
const pick = (list: readonly string[]) => z.preprocess((v) => (typeof v === 'string' ? list.find((o) => o.toLowerCase() === v.trim().toLowerCase()) ?? v : v), z.enum(list as [string, ...string[]], { message: `Choose one of: ${list.join(', ')}` }));
const body = z.object({
  clientId: reqInt(1), orderId: optId(), letterDate: optDate(), countries: txt(), trades: txt(), quantities: txt(), nationality: txt(), salaryBenefits: txt(),
  signed: pick(SIGNED).optional(), agencyAllocation: txt(), status: pick(STATUSES).optional(), notes: optStr(5000),
});
const TEXT_FIELDS = ['countries', 'trades', 'quantities', 'nationality', 'salaryBenefits', 'agencyAllocation'] as const;

const include = { client: { select: { id: true, name: true, archivedAt: true } }, order: { select: { id: true, code: true, trade: true, qty: true, status: true } }, _count: { select: { documents: { where: { isCurrent: true } } } } } as const;

async function load(req: Request, id: number) {
  const d = await prisma.demandLetter.findFirst({ where: { id, workspace: req.ws }, include });
  if (!d) throw notFound('Demand letter not found');
  return d;
}
const assertNotArchived = (d: { archivedAt: Date | null; code: string }) => {
  if (d.archivedAt) throw conflict(`Demand letter ${d.code} is archived. An administrator must restore it before it can be changed.`);
};

/** Client must exist (and be active for new work); a linked order must exist and belong to the same client – enforced here, not only in the form. */
async function checkLinks(db: Tx, ws: string, clientId: number, orderId: number | null | undefined, requireActive: boolean) {
  const client = await db.client.findFirst({ where: { id: clientId, workspace: ws } });
  if (!client) throw badRequest('Client not found — add it under Companies first.', { clientId: 'Client not found' });
  if (requireActive) assertActiveCompany(client);
  if (!orderId) return { client, order: null };
  const order = await db.order.findFirst({ where: { id: orderId, workspace: ws } });
  if (!order) throw badRequest('Order not found.', { orderId: 'Order not found' });
  if (order.clientId !== client.id) throw badRequest(`Order ${order.code} belongs to another client.`, { orderId: 'This order belongs to another client' });
  return { client, order };
}

// ── list / CSV ──
const listQuery = z.object({
  q: optStr(100), status: optStr(40), clientId: optId(), orderId: optId(), signed: optStr(3), archived: optStr(1),
  sort: z.enum(['date_desc', 'date_asc', 'created_desc', 'created_asc']).optional(),
});
const SORTS: Record<string, any> = {
  date_desc: [{ letterDate: 'desc' }, { id: 'desc' }], date_asc: [{ letterDate: 'asc' }, { id: 'asc' }],
  created_desc: [{ createdAt: 'desc' }, { id: 'desc' }], created_asc: [{ createdAt: 'asc' }, { id: 'asc' }],
};
function listWhere(req: Request) {
  const q = parse(listQuery, req.query);
  const where: any = { workspace: req.ws, clientId: q.clientId ?? undefined, orderId: q.orderId ?? undefined, archivedAt: q.archived === '1' ? { not: null } : null };
  if (q.status) where.status = q.status;
  if (q.signed) where.signed = q.signed;
  // Next.js register search covers reference, client, countries, trades and order
  if (q.q) where.OR = [{ code: { contains: q.q } }, { client: { name: { contains: q.q } } }, { trades: { contains: q.q } }, { countries: { contains: q.q } }, { order: { code: { contains: q.q } } }];
  return { where, orderBy: SORTS[q.sort ?? 'date_desc'] };
}
r.get('/', async (req, res) => {
  const { where, orderBy } = listWhere(req);
  if (req.query.format === 'csv') {
    const all = await prisma.demandLetter.findMany({ where, include, orderBy, take: 20000 });
    return sendCsv(res, `demand-letters-${localDate()}.csv`, [['Reference', 'Client', 'Order', 'Letter date', 'Countries', 'Trades', 'Trade-wise quantities', 'Nationality', 'Salary & benefits', 'Signed', 'Agency allocation', 'Status', 'Documents', 'Notes', 'Added'],
      ...all.map((d) => [d.code, d.client.name, d.order?.code, iso(d.letterDate), d.countries, d.trades, d.quantities, d.nationality, d.salaryBenefits, d.signed, d.agencyAllocation, d.status, d._count.documents, d.notes, iso(d.createdAt)])]);
  }
  const p = paging(req.query);
  const [items, total] = await Promise.all([prisma.demandLetter.findMany({ where, include, orderBy, skip: p.skip, take: p.take }), prisma.demandLetter.count({ where })]);
  res.json(paged(items, total, p));
});
r.get('/meta', (_req, res) => res.json({ statuses: STATUSES, signed: SIGNED, docCategories: DEMAND_DOC_CATEGORIES }));
/** Dashboard counts (this module holds no money). Archived letters are not counted. */
r.get('/summary', async (req, res) => {
  const rows = await prisma.demandLetter.groupBy({ by: ['status'], where: { workspace: req.ws, archivedAt: null }, _count: { _all: true } });
  const n = (s: string) => rows.find((x) => x.status === s)?._count._all ?? 0;
  res.json({ received: n('Received'), underReview: n('Under Review'), approved: n('Approved'), total: rows.reduce((s, x) => s + x._count._all, 0) });
});

// ── create / read / update ──
r.post('/', async (req, res) => {
  const x = parse(body, req.body);
  const d = await prisma.$transaction(async (tx) => {
    const { client, order } = await checkLinks(tx, req.ws, x.clientId, x.orderId, true);
    const code = await nextCode(tx, req.ws, 'demand', 'DL', (c) => tx.demandLetter.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    const created = await tx.demandLetter.create({ data: {
      workspace: req.ws, code, clientId: client.id, orderId: order?.id ?? null, letterDate: dateOnly(x.letterDate), countries: x.countries ?? '', trades: x.trades ?? '', quantities: x.quantities ?? '',
      nationality: x.nationality ?? '', salaryBenefits: x.salaryBenefits ?? '', signed: x.signed ?? 'No', agencyAllocation: x.agencyAllocation ?? '', status: x.status ?? 'Received', notes: x.notes || null, createdById: req.user.id,
    } });
    await audit(req, 'DEMAND_CREATED', ENTITY, created.id, `Demand letter ${code} added`, { code, client: client.name, tx });
    return created;
  });
  emitApp('ERP', 'demand:changed', { id: d.id });
  res.status(201).json(d);
});
r.get('/:id', async (req, res) => {
  const d = await prisma.demandLetter.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: {
    ...include,
    documents: { orderBy: [{ category: 'asc' }, { version: 'desc' }], include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } },
  } });
  if (!d) throw notFound('Demand letter not found');
  const ids = [...new Set([d.createdById, ...d.documents.map((k) => k.uploadedById)].filter((v): v is number => v != null))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  res.json({
    ...d, createdBy: d.createdById ? users.get(d.createdById) ?? null : null, archivedBy: await archivedByName(d),
    documents: d.documents.map((k) => ({ ...k, uploadedBy: k.uploadedById ? users.get(k.uploadedById) ?? null : null })),
  });
});
r.put('/:id', async (req, res) => {
  const cur = await load(req, intId(req.params.id));
  assertNotArchived(cur);
  const x = parse(body.partial(), req.body);
  const sent = (k: string) => Object.prototype.hasOwnProperty.call(req.body ?? {}, k);
  const u = await prisma.$transaction(async (tx) => {
    const clientId = x.clientId ?? cur.clientId;
    const orderId = sent('orderId') ? x.orderId : cur.orderId;
    // keeping the current client is always allowed (the letter can be corrected); moving it to another client needs an active one
    const { client, order } = await checkLinks(tx, req.ws, clientId, orderId, clientId !== cur.clientId);
    const data: any = { clientId: client.id, orderId: order?.id ?? null, updatedAt: new Date() };
    if (sent('letterDate')) data.letterDate = dateOnly(x.letterDate);
    for (const k of TEXT_FIELDS) if (sent(k)) data[k] = x[k] ?? '';
    if (sent('notes')) data.notes = x.notes || null;
    if (x.signed) data.signed = x.signed;
    if (x.status) data.status = x.status;
    const updated = await tx.demandLetter.update({ where: { id: cur.id }, data });
    const extra = x.status && x.status !== cur.status ? ` (status ${cur.status} → ${x.status})` : '';
    await audit(req, 'DEMAND_UPDATED', ENTITY, cur.id, `Demand letter ${cur.code} updated${extra}`, { code: cur.code, client: client.name, tx });
    return updated;
  });
  emitApp('ERP', 'demand:changed', { id: cur.id });
  res.json(u);
});
/** Status change on its own (the UI asks for confirmation first). Any of C.demandStatuses – Next.js has no fixed order for demand letters. */
r.put('/:id/status', async (req, res) => {
  const cur = await load(req, intId(req.params.id));
  assertNotArchived(cur);
  const { status } = parse(z.object({ status: pick(STATUSES) }), req.body);
  if (status === cur.status) throw conflict(`Demand letter ${cur.code} is already ${status}`);
  const u = await prisma.$transaction(async (tx) => {
    const updated = await tx.demandLetter.update({ where: { id: cur.id }, data: { status, updatedAt: new Date() } });
    await audit(req, 'DEMAND_STATUS', ENTITY, cur.id, `${cur.code}: ${cur.status} → ${status}`, { code: cur.code, client: cur.client.name, tx });
    return updated;
  });
  emitApp('ERP', 'demand:changed', { id: cur.id });
  res.json(u);
});

/** History: activity_log rows of this letter – written by this API (entityId) or by the Next.js app (record code only). */
r.get('/:id/history', async (req, res) => {
  const d = await load(req, intId(req.params.id));
  res.json(await prisma.activityLog.findMany({
    where: { workspace: req.ws, entity: ENTITY, OR: [{ entityId: String(d.id) }, { entityId: '', recordCode: d.code }] },
    orderBy: [{ at: 'desc' }, { id: 'desc' }], take: 200, select: { id: true, at: true, action: true, text: true, app: true, user: { select: { name: true } } },
  }));
});

// ── documents: scanned / signed letter, versioned (a new upload becomes the current version; older ones are kept) ──
r.post('/:id/documents', upload.single('file'), async (req, res) => {
  const d = await load(req, intId(req.params.id));
  assertNotArchived(d);
  const x = parse(z.object({ category: z.enum(DEMAND_DOC_CATEGORIES).optional(), title: optStr(190), note: optStr(190) }), req.body);
  if (!req.file) throw badRequest('Choose a file', { file: 'Required' });
  const name = req.file.originalname;
  const { doc } = await uploadDocumentVersion(req.ws, req.user.id, { demandLetterId: d.id }, x.category ?? 'DEMAND_LETTER', req.file, { title: x.title, note: x.note }, async (tx, nd) => {
    await audit(req, 'DOCUMENT_UPLOADED', ENTITY, d.id, `Demand letter ${d.code}: scanned letter v${nd.version} uploaded (${name})`, { code: d.code, client: d.client.name, tx });
  });
  emitApp('ERP', 'demand:changed', { id: d.id });
  res.status(201).json(doc);
});

// ── archive / restore / delete (administrators) ──
r.post('/:id/archive', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can archive a demand letter');
  const d = await load(req, intId(req.params.id));
  if (d.archivedAt) throw conflict('This demand letter is already archived');
  const { reason } = parse(z.object({ reason: z.string({ message: 'Required' }).trim().min(1, 'Required').max(190) }), req.body);
  const u = await prisma.$transaction(async (tx) => {
    const updated = await tx.demandLetter.update({ where: { id: d.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason } });
    await audit(req, 'DEMAND_ARCHIVED', ENTITY, d.id, `Demand letter ${d.code} archived: ${reason}`, { code: d.code, client: d.client.name, tx });
    return updated;
  });
  emitApp('ERP', 'demand:changed', { id: d.id });
  res.json(u);
});
r.post('/:id/restore', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can restore a demand letter');
  const d = await load(req, intId(req.params.id));
  if (!d.archivedAt) throw conflict('This demand letter is not archived');
  const u = await prisma.$transaction(async (tx) => {
    const updated = await tx.demandLetter.update({ where: { id: d.id }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
    await audit(req, 'DEMAND_RESTORED', ENTITY, d.id, `Demand letter ${d.code} restored from the archive (was archived: ${d.archiveReason ?? ''})`, { code: d.code, client: d.client.name, tx });
    return updated;
  });
  emitApp('ERP', 'demand:changed', { id: d.id });
  res.json(u);
});
/** Next.js deletes a demand letter without further checks; here uploaded documents (scanned letters + history) also block the delete. */
r.delete('/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete demand letters');
  const d = await load(req, intId(req.params.id));
  await prisma.$transaction(async (tx) => {
    const docs = await tx.document.count({ where: { demandLetterId: d.id } });
    if (docs) throw conflict(`Demand letter ${d.code} has ${docs} uploaded document version(s) and is kept for the record – archive it instead`);
    await tx.demandLetter.delete({ where: { id: d.id } });
    await audit(req, 'DEMAND_DELETED', ENTITY, d.id, `Demand letter ${d.code} deleted`, { code: d.code, client: d.client.name, tx });
  });
  emitApp('ERP', 'demand:changed', { id: d.id });
  res.json({ ok: true });
});

export default r;
