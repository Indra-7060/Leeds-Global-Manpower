import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { isErpAdmin } from '../../lib/auth';
import { parse, reqStr, optStr, optEmail, optDate, reqInt, optId, defined } from '../../lib/validate';
import { intId, paging, paged, sendCsv, norm } from '../../lib/http';
import { dateOnly, localDate, iso } from '../../lib/dates';
import { conflict, notFound, forbidden } from '../../lib/errors';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';

const r = Router();
const body = z.object({ name: reqStr(190), sector: optStr(120), industry: optStr(120), address: optStr(190), city: optStr(100), country: optStr(80), phone: optStr(40), email: optEmail(), website: optStr(190), crNo: optStr(60), notes: optStr(5000), stage: z.enum(['Active', 'Prospect']).optional() });

/** Step 3 — companies first: recruitment clients (blue-collar). Marketing prospects become clients when a lead is converted or here. */
r.get('/', async (req, res) => {
  const q = parse(z.object({ q: optStr(100), all: optStr(5) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, segment: { not: 'Corporate' }, ...(q.all === '1' ? {} : { isRecruitmentClient: true }) };
  if (q.q) where.OR = [{ name: { contains: q.q } }, { city: { contains: q.q } }];
  const select = { id: true, name: true, sector: true, industry: true, city: true, phone: true, email: true, stage: true, isRecruitmentClient: true, crmStatus: true, _count: { select: { orders: true, candidates: true, visaQuotas: true } } };
  if (req.query.format === 'csv') {
    const all = await prisma.client.findMany({ where, select, orderBy: { name: 'asc' }, take: 20000 });
    return sendCsv(res, `companies-${localDate()}.csv`, [['ID', 'Company', 'Sector', 'City', 'Phone', 'E-mail', 'Stage', 'Orders', 'Candidates'], ...all.map((c) => [c.id, c.name, c.industry || c.sector, c.city, c.phone, c.email, c.stage, c._count.orders, c._count.candidates])]);
  }
  const [items, total] = await Promise.all([prisma.client.findMany({ where, select, orderBy: { name: 'asc' }, skip: p.skip, take: p.take }), prisma.client.count({ where })]);
  res.json(paged(items, total, p));
});
r.get('/lookup', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 100);
  res.json(await prisma.client.findMany({ where: { workspace: req.ws, segment: { not: 'Corporate' }, ...(q ? { name: { contains: q } } : {}) }, select: { id: true, name: true, isRecruitmentClient: true }, orderBy: { name: 'asc' }, take: 30 }));
});
r.post('/', async (req, res) => {
  const x = parse(body, req.body);
  const nameKey = norm(x.name);
  const dup = await prisma.client.findUnique({ where: { workspace_nameKey: { workspace: req.ws, nameKey } } });
  if (dup) throw conflict(`A company named “${dup.name}” already exists`, { id: dup.id });
  const c = await prisma.client.create({ data: { workspace: req.ws, name: x.name, nameKey, sector: x.sector || x.industry || '', industry: x.industry || x.sector || '', address: x.address ?? '', city: x.city ?? '', country: x.country || 'Qatar', phone: x.phone ?? '', email: x.email ?? '', website: x.website ?? '', crNo: x.crNo ?? '', notes: x.notes ?? null, stage: x.stage ?? 'Active', segment: 'Blue-Collar', source: 'Direct', isRecruitmentClient: true, createdById: req.user.id } });
  await audit(req, 'COMPANY_CREATED', 'clients', c.id, `Company ${c.name} added from Recruitment ERP`, { client: c.name });
  emitApp('ERP', 'company:changed', { id: c.id });
  res.status(201).json(c);
});
r.get('/:id', async (req, res) => {
  const c = await prisma.client.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: {
    contacts: true, orders: { orderBy: { createdAt: 'desc' }, select: { id: true, code: true, trade: true, qty: true, status: true, country: true, createdAt: true, _count: { select: { candidates: true } } } },
    visaQuotas: { orderBy: { createdAt: 'desc' } }, leads: { select: { id: true, code: true, transferStatus: true } }, documents: { where: { isCurrent: true }, include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } },
    visits: { where: { userId: { not: null } }, orderBy: { date: 'desc' }, take: 10, select: { id: true, date: true, outcome: true, user: { select: { name: true } } } },
  } });
  if (!c) throw notFound('Company not found');
  res.json(c);
});
r.put('/:id', async (req, res) => {
  const c = await prisma.client.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!c) throw notFound('Company not found');
  const x = parse(body.partial().extend({ isRecruitmentClient: z.boolean().optional() }), req.body);
  const data: any = defined({ sector: x.sector, industry: x.industry, address: x.address, city: x.city, country: x.country, phone: x.phone, email: x.email, website: x.website, crNo: x.crNo, notes: x.notes, stage: x.stage, isRecruitmentClient: x.isRecruitmentClient });
  if (x.name && x.name !== c.name) {
    const nameKey = norm(x.name);
    const dup = await prisma.client.findUnique({ where: { workspace_nameKey: { workspace: req.ws, nameKey } } });
    if (dup && dup.id !== c.id) throw conflict(`A company named “${dup.name}” already exists`, { id: dup.id });
    Object.assign(data, { name: x.name, nameKey });
  }
  const u = await prisma.client.update({ where: { id: c.id }, data });
  await audit(req, 'COMPANY_UPDATED', 'clients', c.id, `Company ${u.name} updated`, { client: u.name });
  emitApp('ERP', 'company:changed', { id: c.id }); emitApp('CRM', 'company:changed', { id: c.id });
  res.json(u);
});

// Visa quotas (block visas) of a company
const quota = z.object({ orderId: optId(), visaNo: optStr(60), nationality: optStr(80), trade: optStr(190), gender: optStr(10), quantity: reqInt(1), used: z.coerce.number().int().min(0).optional(), issueDate: optDate(), expiryDate: optDate(), notes: optStr(1000) });
r.post('/:id/visa-quotas', async (req, res) => {
  const c = await prisma.client.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!c) throw notFound('Company not found');
  const x = parse(quota, req.body);
  const v = await prisma.visaQuota.create({ data: { workspace: req.ws, clientId: c.id, orderId: x.orderId ?? null, visaNo: x.visaNo ?? '', nationality: x.nationality ?? '', trade: x.trade ?? '', gender: x.gender ?? '', quantity: x.quantity, used: x.used ?? 0, issueDate: dateOnly(x.issueDate), expiryDate: dateOnly(x.expiryDate), notes: x.notes ?? '' } });
  await audit(req, 'VISA_QUOTA_ADDED', 'clients', c.id, `Visa quota ${v.visaNo || v.id} (${v.quantity}) added for ${c.name}`, { client: c.name });
  res.status(201).json(v);
});
r.put('/visa-quotas/:qid', async (req, res) => {
  const v = await prisma.visaQuota.findFirst({ where: { id: intId(req.params.qid), workspace: req.ws } });
  if (!v) throw notFound('Visa quota not found');
  const x = parse(quota.partial(), req.body);
  res.json(await prisma.visaQuota.update({ where: { id: v.id }, data: defined({ orderId: x.orderId, visaNo: x.visaNo, nationality: x.nationality, trade: x.trade, gender: x.gender, quantity: x.quantity, used: x.used, issueDate: x.issueDate === undefined ? undefined : dateOnly(x.issueDate), expiryDate: x.expiryDate === undefined ? undefined : dateOnly(x.expiryDate), notes: x.notes }) as any }));
});
r.delete('/visa-quotas/:qid', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete visa quotas');
  const v = await prisma.visaQuota.findFirst({ where: { id: intId(req.params.qid), workspace: req.ws } });
  if (!v) throw notFound('Visa quota not found');
  await prisma.visaQuota.delete({ where: { id: v.id } });
  await audit(req, 'VISA_QUOTA_DELETED', 'clients', v.clientId, `Visa quota ${v.visaNo || v.id} deleted`);
  res.json({ ok: true });
});
r.get('/visa-quotas/export', async (req, res) => {
  const all = await prisma.visaQuota.findMany({ where: { workspace: req.ws }, include: { client: { select: { name: true } }, order: { select: { code: true } } }, orderBy: { expiryDate: 'asc' } });
  sendCsv(res, `visa-quotas-${localDate()}.csv`, [['Company', 'Visa no.', 'Order', 'Nationality', 'Trade', 'Gender', 'Quantity', 'Used', 'Remaining', 'Issue date', 'Expiry date'], ...all.map((v) => [v.client.name, v.visaNo, v.order?.code, v.nationality, v.trade, v.gender, v.quantity, v.used, v.quantity - v.used, iso(v.issueDate), iso(v.expiryDate)])]);
});
export default r;
