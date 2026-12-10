import { Router } from 'express';
import { z } from 'zod';
import { prisma, type Tx } from '../../db';
import { isCrmAdmin } from '../../lib/auth';
import { parse, reqStr, optStr, optEmail, optId, defined } from '../../lib/validate';
import { intId, paging, paged, sendCsv, norm } from '../../lib/http';
import { conflict, notFound, forbidden } from '../../lib/errors';
import { localDate } from '../../lib/dates';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { archiveFilter, archivedByName, assertActiveCompany, companyBlockers } from '../../services/archive';

export const companyBody = z.object({
  name: reqStr(190), industry: optStr(120), address: optStr(190), city: optStr(100), country: optStr(80), phone: optStr(40), email: optEmail(), website: optStr(190), crNo: optStr(60), notes: optStr(5000),
  assignedToId: optId(),
});
export type CompanyInput = z.infer<typeof companyBody>;

/** Finds the company by normalised name (the same "client names are unique" rule as the Next.js app) or creates it as a marketing prospect. */
export async function findOrCreateCompany(tx: Tx, ws: string, x: CompanyInput, userId: number) {
  const nameKey = norm(x.name);
  const dup = await tx.client.findUnique({ where: { workspace_nameKey: { workspace: ws, nameKey } } });
  if (dup) { assertActiveCompany(dup); return dup; }
  return tx.client.create({ data: {
    workspace: ws, name: x.name, nameKey, sector: x.industry ?? '', industry: x.industry ?? '', address: x.address ?? '', city: x.city ?? '', country: x.country ?? 'Qatar', phone: x.phone ?? '', email: x.email ?? '',
    website: x.website ?? '', crNo: x.crNo ?? '', notes: x.notes ?? null, stage: 'Prospect', segment: 'Blue-Collar', source: 'Marketing', isRecruitmentClient: false, createdById: userId, assignedToId: x.assignedToId ?? userId,
  } });
}
const listSelect = { id: true, name: true, industry: true, sector: true, city: true, phone: true, email: true, crmStatus: true, stage: true, isRecruitmentClient: true, updatedAt: true, archivedAt: true, archiveReason: true,
  assignedTo: { select: { id: true, name: true } }, _count: { select: { visits: true, leads: true, orders: true } } } as const;

const r = Router();
r.get('/', async (req, res) => {
  const q = parse(z.object({ q: optStr(100), scope: optStr(10), status: optStr(40), assignedToId: optId(), archived: optStr(1) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, segment: { not: 'Corporate' }, ...archiveFilter(q.archived) };
  if (q.scope === 'mine' || (!isCrmAdmin(req.user) && q.scope !== 'all')) where.OR = [{ assignedToId: req.user.id }, { createdById: req.user.id }, { visits: { some: { userId: req.user.id } } }];
  if (q.assignedToId && isCrmAdmin(req.user)) where.assignedToId = q.assignedToId;
  if (q.status) where.crmStatus = q.status;
  if (q.q) where.AND = [{ OR: [{ name: { contains: q.q } }, { city: { contains: q.q } }, { phone: { contains: q.q } }, { contacts: { some: { name: { contains: q.q } } } }] }];
  if (req.query.format === 'csv') {
    const all = await prisma.client.findMany({ where, orderBy: { name: 'asc' }, take: 20000, include: { assignedTo: { select: { name: true } }, contacts: { where: { isPrimary: true } } } });
    return sendCsv(res, `companies-${localDate()}.csv`, [['ID', 'Company', 'Industry', 'City', 'Phone', 'E-mail', 'Primary contact', 'Contact phone', 'Latest outcome', 'Recruitment client', 'Assigned to'],
      ...all.map((c) => [c.id, c.name, c.industry || c.sector, c.city, c.phone, c.email, c.contacts[0]?.name, c.contacts[0]?.phone, c.crmStatus, c.isRecruitmentClient ? 'Yes' : 'No', c.assignedTo?.name])]);
  }
  const [items, total] = await Promise.all([
    prisma.client.findMany({ where, select: listSelect, orderBy: { updatedAt: 'desc' }, skip: p.skip, take: p.take }),
    prisma.client.count({ where }),
  ]);
  res.json(paged(items, total, p));
});
r.get('/lookup', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 100);
  res.json(await prisma.client.findMany({ where: { workspace: req.ws, segment: { not: 'Corporate' }, archivedAt: null, ...(q ? { name: { contains: q } } : {}) }, select: { id: true, name: true, city: true }, orderBy: { name: 'asc' }, take: 20 }));
});
r.post('/', async (req, res) => {
  const x = parse(companyBody, req.body);
  const dup = await prisma.client.findUnique({ where: { workspace_nameKey: { workspace: req.ws, nameKey: norm(x.name) } } });
  if (dup) throw conflict(`A company named “${dup.name}” already exists${dup.archivedAt ? ' (archived – an administrator can restore it)' : ''}`, { id: dup.id });
  if (!isCrmAdmin(req.user)) x.assignedToId = req.user.id;
  const c = await prisma.$transaction((tx) => findOrCreateCompany(tx, req.ws, x, req.user.id));
  await audit(req, 'COMPANY_CREATED', 'clients', c.id, `Company ${c.name} added from Marketing CRM`, { client: c.name });
  emitApp('CRM', 'company:changed', { id: c.id });
  res.status(201).json(c);
});
async function load(req: any, id: number) {
  const c = await prisma.client.findFirst({ where: { id, workspace: req.ws }, include: {
    assignedTo: { select: { id: true, name: true } }, contacts: { orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }] },
    visits: { orderBy: { date: 'desc' }, take: 50, include: { user: { select: { id: true, name: true } } } },
    followUps: { orderBy: { dueAt: 'desc' }, take: 50, include: { assignedTo: { select: { id: true, name: true } } } },
    leads: { orderBy: { createdAt: 'desc' }, select: { id: true, code: true, transferStatus: true, createdAt: true } },
    documents: { where: { isCurrent: true }, include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } },
  } });
  if (!c) throw notFound('Company not found');
  return c;
}
r.get('/:id', async (req, res) => { const c = await load(req, intId(req.params.id)); res.json({ ...c, archivedBy: await archivedByName(c) }); });
r.put('/:id', async (req, res) => {
  const c = await load(req, intId(req.params.id));
  const x = parse(companyBody.partial(), req.body);
  if (!isCrmAdmin(req.user) && c.assignedToId !== req.user.id && c.createdById !== req.user.id) throw forbidden('Only the assigned executive or an admin can edit this company');
  const data: any = defined({ industry: x.industry, address: x.address, city: x.city, country: x.country, phone: x.phone, email: x.email, website: x.website, crNo: x.crNo, notes: x.notes });
  if (x.industry !== undefined && !c.sector) data.sector = x.industry;
  if (x.name && x.name !== c.name) {
    const nameKey = norm(x.name);
    const dup = await prisma.client.findUnique({ where: { workspace_nameKey: { workspace: req.ws, nameKey } } });
    if (dup && dup.id !== c.id) throw conflict(`A company named “${dup.name}” already exists`, { id: dup.id });
    Object.assign(data, { name: x.name, nameKey });
  }
  if (isCrmAdmin(req.user) && x.assignedToId !== undefined) data.assignedToId = x.assignedToId;
  const u = await prisma.client.update({ where: { id: c.id }, data });
  await audit(req, 'COMPANY_UPDATED', 'clients', c.id, `Company ${u.name} updated`, { client: u.name });
  emitApp('CRM', 'company:changed', { id: c.id }); emitApp('ERP', 'company:changed', { id: c.id });
  res.json(u);
});

const ADMIN = isCrmAdmin;
/** Archive / restore (administrators only, with a reason). Nothing linked is deleted; companies with open work cannot be archived. */
r.post('/:id/archive', async (req, res) => {
  if (!ADMIN(req.user)) throw forbidden('Only an administrator can archive a company');
  const c = await prisma.client.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!c) throw notFound('Company not found');
  if (c.archivedAt) throw conflict('This company is already archived');
  const { reason } = parse(z.object({ reason: reqStr(190) }), req.body);
  const blockers = await companyBlockers(req.ws, c.id);
  if (blockers.length) throw conflict(`${c.name} cannot be archived yet: ${blockers.join('; ')}.`, { blockers });
  const u = await prisma.client.update({ where: { id: c.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason } });
  await audit(req, 'COMPANY_ARCHIVED', 'clients', c.id, `Company ${c.name} archived: ${reason}`, { client: c.name });
  emitApp('CRM', 'company:changed', { id: c.id }); emitApp('ERP', 'company:changed', { id: c.id });
  res.json(u);
});
r.post('/:id/restore', async (req, res) => {
  if (!ADMIN(req.user)) throw forbidden('Only an administrator can restore a company');
  const c = await prisma.client.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!c) throw notFound('Company not found');
  if (!c.archivedAt) throw conflict('This company is not archived');
  const u = await prisma.client.update({ where: { id: c.id }, data: { archivedAt: null, archivedById: null, archiveReason: null } });
  await audit(req, 'COMPANY_RESTORED', 'clients', c.id, `Company ${c.name} restored from the archive (was archived: ${c.archiveReason ?? ''})`, { client: c.name });
  emitApp('CRM', 'company:changed', { id: c.id }); emitApp('ERP', 'company:changed', { id: c.id });
  res.json(u);
});

// Contacts
const contactBody = z.object({ name: reqStr(120), designation: optStr(120), phone: optStr(40), email: optEmail(), isPrimary: z.boolean().optional(), notes: optStr(1000) });
r.post('/:id/contacts', async (req, res) => {
  const c = await load(req, intId(req.params.id));
  const x = parse(contactBody, req.body);
  const ct = await prisma.$transaction(async (tx) => {
    const primary = x.isPrimary ?? !c.contacts.some((k) => k.isPrimary);
    if (primary) await tx.clientContact.updateMany({ where: { clientId: c.id }, data: { isPrimary: false } });
    return tx.clientContact.create({ data: { workspace: req.ws, clientId: c.id, name: x.name, designation: x.designation ?? '', phone: x.phone ?? '', email: x.email ?? '', notes: x.notes ?? '', isPrimary: primary } });
  });
  emitApp('CRM', 'company:changed', { id: c.id });
  res.status(201).json(ct);
});
r.put('/:id/contacts/:contactId', async (req, res) => {
  const c = await load(req, intId(req.params.id));
  const ct = c.contacts.find((k) => k.id === intId(req.params.contactId));
  if (!ct) throw notFound('Contact not found');
  const x = parse(contactBody.partial(), req.body);
  const u = await prisma.$transaction(async (tx) => {
    if (x.isPrimary) await tx.clientContact.updateMany({ where: { clientId: c.id }, data: { isPrimary: false } });
    return tx.clientContact.update({ where: { id: ct.id }, data: defined({ name: x.name, designation: x.designation, phone: x.phone, email: x.email, notes: x.notes, isPrimary: x.isPrimary }) as any });
  });
  emitApp('CRM', 'company:changed', { id: c.id });
  res.json(u);
});
r.delete('/:id/contacts/:contactId', async (req, res) => {
  if (!isCrmAdmin(req.user)) throw forbidden('Only an administrator can delete contacts');
  const c = await load(req, intId(req.params.id));
  const ct = c.contacts.find((k) => k.id === intId(req.params.contactId));
  if (!ct) throw notFound('Contact not found');
  await prisma.clientContact.delete({ where: { id: ct.id } }); // visits keep their copied "person met" text
  await audit(req, 'CONTACT_DELETED', 'clients', c.id, `Contact ${ct.name} removed from ${c.name}`, { client: c.name });
  res.json({ ok: true });
});
export default r;
