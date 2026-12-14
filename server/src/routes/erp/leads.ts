import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { requirePerm, hasFinance } from '../../lib/auth';
import { parse, optStr, reqStr, optNum, optDate, optId } from '../../lib/validate';
import { intId, paging, paged, sortOrder, wantsPage } from '../../lib/http';
import { dateOnly } from '../../lib/dates';
import { notFound } from '../../lib/errors';
import { leadInclude, convertLead, returnLead } from '../../services/leads';
import { hideMoney, stripMoney } from './orders';
import { requireModule as mod } from '../../lib/moduleAccess';

const r = Router();
/** Step 1 — client visits & manpower requirements raised by marketing (read-only view for recruitment). */
r.get('/client-visits', async (req, res) => {
  const q = parse(z.object({ from: optDate(), to: optDate(), clientId: optId(), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, userId: { not: null }, status: 'COMPLETED', date: { gte: q.from ? dateOnly(q.from) : undefined, lte: q.to ? dateOnly(q.to) : undefined }, clientId: q.clientId ?? undefined };
  if (q.q) where.OR = [{ client: { name: { contains: q.q } } }, { requirements: { some: { trade: { contains: q.q } } } }];
  const [items, total] = await Promise.all([
    // Read-only summary for recruitment: no GPS coordinates and no person-met phone / e-mail.
    prisma.visit.findMany({ where, orderBy: { date: 'desc' }, skip: p.skip, take: p.take, select: {
      id: true, clientId: true, date: true, status: true, outcome: true, purpose: true, personMet: true, personMetDesignation: true, contact: true, discussion: true, followUpRemarks: true, notes: true, checkInAt: true, checkOutAt: true,
      client: { select: { id: true, name: true, city: true } }, user: { select: { name: true } }, requirements: true, leads: { select: { id: true, code: true, transferStatus: true } },
    } }),
    prisma.visit.count({ where }),
  ]);
  res.json(paged(items, total, p));
});

/** Step 2 — marketing leads waiting for recruitment (PENDING / FAILED) and the history of converted / returned ones. */
r.get('/', async (req, res) => {
  const q = parse(z.object({ status: optStr(12), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, transferStatus: q.status ? q.status : { in: ['PENDING', 'FAILED', 'TRANSFERRED', 'RETURNED'] } };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { client: { name: { contains: q.q } } }];
  const [items, total, waiting] = await Promise.all([
    prisma.lead.findMany({ where, orderBy: sortOrder(req.query, { code: (d) => ({ id: d }), company: (d) => ({ client: { name: d } }), sent: (d) => ({ sentAt: d }), status: (d) => ({ transferStatus: d }), executive: (d) => ({ executive: { name: d } }) }, [{ sentAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]), skip: p.skip, take: p.take, include: { client: { select: { id: true, name: true } }, executive: { select: { name: true } }, requirements: { select: { trade: true, quantity: true, orderId: true } }, orders: { select: { id: true, code: true } } } }),
    prisma.lead.count({ where }),
    prisma.lead.count({ where: { workspace: req.ws, transferStatus: { in: ['PENDING', 'FAILED'] } } }),
  ]);
  res.json({ ...paged(items, total, p), waiting });
});
r.get('/:id', async (req, res) => {
  const l = await prisma.lead.findFirst({ where: { id: intId(req.params.id), workspace: req.ws, transferStatus: { not: 'NOT_SENT' } }, include: leadInclude });
  if (!l) throw notFound('Lead not found');
  res.json(l);
});
const convertBody = z.object({
  notes: optStr(2000),
  orders: z.array(z.object({
    requirementId: optId(), trade: reqStr(190), qty: z.coerce.number().int().min(1).max(100000), country: reqStr(60), workCountry: optStr(80), gender: optStr(10),
    salary: optNum(0), foodAllowance: optNum(0), accommodation: optStr(120), transport: optStr(120), contractYears: optNum(0), interviewMode: z.enum(['ONLINE', 'DIRECT', 'CV_ONLY', '']).optional(),
    ratePerHead: optNum(0), orderDate: optDate(), notes: optStr(5000),
  })).min(1, 'Select at least one requirement').max(50),
});
/** Converting is open to the recruitment team, but the commercial terms of the new orders (rate per head …) are finance-only, as on the order screens. */
async function convert(req: any, res: any, retry: boolean) {
  const fin = hasFinance(req.user);
  const x = parse(convertBody, req.body);
  x.orders.forEach((o) => stripMoney(o, fin));
  const out = await convertLead(req, intId(req.params.id), x as any, retry);
  const c = out.client;
  res.status(201).json({ ...out, client: { id: c.id, name: c.name, stage: c.stage, isRecruitmentClient: c.isRecruitmentClient }, orders: out.orders.map((o: any) => hideMoney(o, fin)) });
}
// G7: converting creates orders and marks the company Active, so md / nitija / staff also need "View + add/edit" on Manpower
// Orders and Client CRM. Checked before anything is written (no partial conversion; the lead stays as it was).
const convertAccess = [requirePerm('lead.convert'), mod('orders'), mod('clients')];
r.post('/:id/convert', ...convertAccess, (req, res) => convert(req, res, false));
r.post('/:id/retry', ...convertAccess, (req, res) => convert(req, res, true));
r.post('/:id/return', requirePerm('lead.convert'), async (req, res) => {
  const x = parse(z.object({ reason: reqStr(2000) }), req.body);
  await returnLead(req, intId(req.params.id), x.reason);
  res.json({ ok: true });
});
export default r;
