import { Router } from 'express';
import { assertActiveCompany } from '../../services/archive';
import { z } from 'zod';
import { prisma } from '../../db';
import { isCrmAdmin, requirePerm } from '../../lib/auth';
import { parse, optStr, optId } from '../../lib/validate';
import { intId, paging, paged, sendCsv } from '../../lib/http';
import { localDate, iso } from '../../lib/dates';
import { notFound, forbidden, conflict, badRequest } from '../../lib/errors';
import { leadInclude, sendToErp } from '../../services/leads';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { requirementBody, reqData } from './visits';

const r = Router();
async function load(req: any, id: number) {
  const l = await prisma.lead.findFirst({ where: { id, workspace: req.ws }, include: leadInclude });
  if (!l) throw notFound('Lead not found');
  if (!isCrmAdmin(req.user) && l.executiveId !== req.user.id) throw forbidden('This lead belongs to another executive');
  return l;
}
r.get('/', async (req, res) => {
  const q = parse(z.object({ status: optStr(12), executiveId: optId(), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, transferStatus: q.status ?? undefined };
  if (isCrmAdmin(req.user)) { if (q.executiveId) where.executiveId = q.executiveId; } else where.executiveId = req.user.id;
  if (q.q) where.OR = [{ code: { contains: q.q } }, { client: { name: { contains: q.q } } }, { title: { contains: q.q } }];
  const inc = { client: { select: { id: true, name: true } }, executive: { select: { id: true, name: true } }, requirements: { select: { trade: true, quantity: true } }, orders: { select: { id: true, code: true } } };
  if (req.query.format === 'csv') {
    const all = await prisma.lead.findMany({ where, include: inc, orderBy: { createdAt: 'desc' }, take: 20000 });
    return sendCsv(res, `leads-${localDate()}.csv`, [['Lead', 'Date', 'Company', 'Executive', 'Requirements', 'Total manpower', 'Transfer status', 'Orders'],
      ...all.map((l) => [l.code, iso(l.createdAt), l.client.name, l.executive?.name, l.requirements.map((q) => `${q.quantity} × ${q.trade}`).join('; '), l.requirements.reduce((s, q) => s + q.quantity, 0), l.transferStatus, l.orders.map((o) => o.code).join(', ')])]);
  }
  const [items, total] = await Promise.all([prisma.lead.findMany({ where, include: inc, orderBy: { createdAt: 'desc' }, skip: p.skip, take: p.take }), prisma.lead.count({ where })]);
  res.json(paged(items, total, p));
});
r.get('/:id', async (req, res) => res.json(await load(req, intId(req.params.id))));

/** Standalone lead (e.g. requirement received by phone) — company + at least one requirement. */
r.post('/', async (req, res) => {
  const x = parse(z.object({ clientId: z.coerce.number().int().min(1), title: optStr(190), notes: optStr(20000), requirements: z.array(requirementBody).min(1, 'Add at least one requirement').max(50) }), req.body);
  const client = await prisma.client.findFirst({ where: { id: x.clientId, workspace: req.ws } });
  assertActiveCompany(client);
  if (!client) throw notFound('Company not found');
  const lead = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, req.ws, 'lead', 'LD', (c) => tx.lead.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    const l = await tx.lead.create({ data: { workspace: req.ws, code, clientId: client.id, executiveId: req.user.id, title: x.title || x.requirements.map((q) => `${q.quantity} × ${q.trade}`).join(', ').slice(0, 190), notes: x.notes ?? null } });
    for (const q of x.requirements) await tx.leadRequirement.create({ data: { ...reqData(q), workspace: req.ws, clientId: client.id, leadId: l.id } });
    await tx.leadTransferEvent.create({ data: { leadId: l.id, action: 'CREATED', status: 'OK', message: 'Created manually', userId: req.user.id } });
    return l;
  });
  await audit(req, 'LEAD_CREATED', 'leads', lead.id, `Lead ${lead.code} created for ${client.name}`, { code: lead.code, client: client.name });
  emitApp('CRM', 'lead:changed', { id: lead.id });
  res.status(201).json(await load(req, lead.id));
});
/** Edit while the lead is still with marketing (not sent, or returned by recruitment). */
r.put('/:id', async (req, res) => {
  const l = await load(req, intId(req.params.id));
  if (!['NOT_SENT', 'RETURNED'].includes(l.transferStatus)) throw conflict('This lead is with the recruitment team and can no longer be edited here');
  const x = parse(z.object({ title: optStr(190), notes: optStr(20000), requirements: z.array(requirementBody).min(1).max(50).optional() }), req.body);
  await prisma.$transaction(async (tx) => {
    await tx.lead.update({ where: { id: l.id }, data: { title: x.title ?? (x.requirements ? x.requirements.map((q) => `${q.quantity} × ${q.trade}`).join(', ').slice(0, 190) : l.title), notes: x.notes ?? l.notes } });
    if (x.requirements) {
      await tx.leadRequirement.deleteMany({ where: { leadId: l.id, orderId: null } });
      for (const q of x.requirements) await tx.leadRequirement.create({ data: { ...reqData(q), workspace: req.ws, clientId: l.clientId, leadId: l.id, visitId: l.visit?.id ?? null } });
    }
    await tx.leadTransferEvent.create({ data: { leadId: l.id, action: 'UPDATED', status: 'OK', message: `Edited by ${req.user.name}`, userId: req.user.id } });
  });
  await audit(req, 'LEAD_UPDATED', 'leads', l.id, `Lead ${l.code} updated`, { code: l.code });
  emitApp('CRM', 'lead:changed', { id: l.id });
  res.json(await load(req, l.id));
});
r.post('/:id/send', requirePerm('lead.send'), async (req, res) => {
  const l = await load(req, intId(req.params.id));
  await sendToErp(req, l.id);
  res.json(await load(req, l.id));
});
r.delete('/:id', async (req, res) => {
  const l = await load(req, intId(req.params.id));
  if (!isCrmAdmin(req.user) && l.executiveId !== req.user.id) throw forbidden();
  if (!['NOT_SENT', 'RETURNED'].includes(l.transferStatus)) throw badRequest('Only leads that were not sent (or were returned) can be deleted');
  await prisma.$transaction([
    // Requirement lines recorded on the visit belong to the visit report: keep them (unlinked) instead of letting them cascade away.
    prisma.leadRequirement.updateMany({ where: { leadId: l.id, visitId: { not: null } }, data: { leadId: null } }),
    prisma.lead.delete({ where: { id: l.id } }), // remaining requirement lines + history cascade; the visit and company stay
  ]);
  await audit(req, 'LEAD_DELETED', 'leads', l.id, `Lead ${l.code} deleted`, { code: l.code });
  emitApp('CRM', 'lead:changed', { id: l.id });
  res.json({ ok: true });
});
export default r;
