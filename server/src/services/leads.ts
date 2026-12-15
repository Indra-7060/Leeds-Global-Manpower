import type { Request } from 'express';
import { prisma, Prisma } from '../db';
import { dateOnly, localDate } from '../lib/dates';
import { AppError, conflict, notFound, badRequest } from '../lib/errors';
import { nextCode } from './numbering';
import { assertActiveCompany } from './archive';
import { notifyUser, notifyRoles } from './notify';
import { audit } from './audit';
import { emitApp } from './sockets';

export const leadInclude = {
  client: { select: { id: true, name: true, city: true, phone: true, email: true, industry: true, isRecruitmentClient: true } },
  executive: { select: { id: true, name: true, executiveNo: true, phone: true } },
  visit: { select: { id: true, date: true, personMet: true, personMetDesignation: true, personMetPhone: true, outcome: true, discussion: true } },
  requirements: { include: { order: { select: { id: true, code: true, status: true } } } },
  conversion: { include: { convertedBy: { select: { id: true, name: true } } } },
  events: { orderBy: { createdAt: 'desc' as const }, include: { user: { select: { id: true, name: true } } } },
  orders: { select: { id: true, code: true, trade: true, qty: true, status: true } },
};
const ev = (tx: any, leadId: number, userId: number, action: string, status: string, message: string) => tx.leadTransferEvent.create({ data: { leadId, userId, action, status, message: message.slice(0, 5000) } });
const totalQty = (reqs: { quantity: number }[]) => reqs.reduce((s, q) => s + q.quantity, 0);

/** Marketing → Recruitment: the lead appears in the ERP "Incoming leads" queue (status PENDING). */
export async function sendToErp(req: Request, leadId: number) {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, workspace: req.ws }, include: { requirements: true, client: true } });
  if (!lead) throw notFound('Lead not found');
  if (lead.transferStatus === 'TRANSFERRED') throw conflict('This lead has already been converted into an order');
  if (lead.transferStatus === 'PENDING') throw conflict('This lead is already waiting with the recruitment team');
  if (!lead.requirements.length) throw badRequest('Add at least one manpower requirement before sending the lead');
  assertActiveCompany(lead.client); // an archived company takes no new work (same rule as new leads, visits and follow-ups)
  await prisma.$transaction(async (tx) => {
    // Conditional update = no double send even with two clicks at the same moment.
    const n = await tx.lead.updateMany({ where: { id: lead.id, transferStatus: { in: ['NOT_SENT', 'RETURNED', 'FAILED'] } }, data: { transferStatus: 'PENDING', sentAt: new Date(), lastError: null } });
    if (!n.count) throw conflict('This lead was just sent by someone else');
    await ev(tx, lead.id, req.user.id, 'SENT', 'OK', `Sent to recruitment by ${req.user.name}`);
  });
  await audit(req, 'LEAD_SENT_TO_ERP', 'leads', lead.id, `Lead ${lead.code} sent to recruitment`, { code: lead.code, client: lead.client.name });
  await notifyRoles(['rec_admin', 'rec_team', 'staff', 'md', 'nitija'], 'ERP', { type: 'LEAD_RECEIVED', title: `New marketing lead ${lead.code}`, body: `${lead.client.name} – ${totalQty(lead.requirements)} manpower`, link: `/leads/${lead.id}` });
  emitApp('ERP', 'lead:changed', { id: lead.id }); emitApp('CRM', 'lead:changed', { id: lead.id });
}

export interface ConvertOrder {
  requirementId?: number | null; trade: string; qty: number; country: string; workCountry?: string; gender?: string; salary?: number | null; foodAllowance?: number | null;
  accommodation?: string; transport?: string; contractYears?: number | null; interviewMode?: string; ratePerHead?: number | null; orderDate?: string; notes?: string;
}
/**
 * Recruitment converts a lead into company order(s) inside ONE transaction.
 * Duplicates are impossible: status check + unique lead_conversions.leadId. A technical failure is recorded as FAILED and can be retried.
 */
export async function convertLead(req: Request, leadId: number, x: { orders: ConvertOrder[]; notes?: string }, retry = false) {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, workspace: req.ws }, include: { requirements: true, client: true, conversion: true } });
  if (!lead) throw notFound('Lead not found');
  if (lead.conversion?.status === 'SUCCESS' || lead.transferStatus === 'TRANSFERRED') throw conflict('This lead has already been converted');
  if (!['PENDING', 'FAILED'].includes(lead.transferStatus)) throw conflict('This lead has not been sent to recruitment');
  if (retry && lead.transferStatus !== 'FAILED') throw conflict('Only a failed conversion can be retried');
  if (!x.orders?.length) throw badRequest('Select at least one requirement to convert into an order');
  const reqIds = new Set(lead.requirements.map((q) => q.id));
  const used = new Set<number>();
  for (const o of x.orders) {
    if (o.requirementId && !reqIds.has(o.requirementId)) throw badRequest('Requirement does not belong to this lead');
    if (o.requirementId && used.has(o.requirementId)) throw badRequest('Each requirement can only become one order');
    if (o.requirementId) used.add(o.requirementId);
  }
  if (retry) await prisma.leadTransferEvent.create({ data: { leadId: lead.id, userId: req.user.id, action: 'RETRY', status: 'OK', message: 'Retry requested' } });
  try {
    const result = await prisma.$transaction(async (tx) => {
      // Claim the lead first (row lock until commit): a second conversion running at the same moment – also a second
      // retry after a failed attempt, which updates the existing conversion row – waits here and then finds nothing to claim.
      const claimed = await tx.lead.updateMany({ where: { id: lead.id, workspace: req.ws, transferStatus: { in: retry ? ['FAILED'] : ['PENDING', 'FAILED'] } }, data: { transferStatus: 'TRANSFERRED', transferredAt: new Date(), lastError: null } });
      if (!claimed.count) throw conflict('This lead has already been converted');
      const client = await tx.client.update({ where: { id: lead.clientId }, data: { isRecruitmentClient: true, stage: 'Active' } });
      const orders: any[] = [];
      for (const o of x.orders) {
        const code = await nextCode(tx, req.ws, 'order', 'ORD', (c) => tx.order.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
        const order = await tx.order.create({ data: {
          workspace: req.ws, code, clientId: client.id, leadId: lead.id, country: o.country, trade: o.trade, qty: o.qty, status: 'New Order', title: `${o.qty} × ${o.trade}`.slice(0, 190),
          workCountry: o.workCountry || 'Qatar', gender: o.gender ?? '', salary: o.salary ?? null, foodAllowance: o.foodAllowance ?? null, accommodation: o.accommodation ?? '', transport: o.transport ?? '',
          contractYears: o.contractYears ?? null, interviewMode: o.interviewMode ?? '', ratePerHead: o.ratePerHead ?? null, orderDate: dateOnly(o.orderDate || localDate()), notes: o.notes ?? null,
        } });
        if (o.requirementId) {
          const n = await tx.leadRequirement.updateMany({ where: { id: o.requirementId, orderId: null }, data: { orderId: order.id } });
          if (!n.count) throw conflict('A requirement of this lead is already linked to an order');
        }
        orders.push(order);
      }
      const conversion = lead.conversion
        ? await tx.leadConversion.update({ where: { id: lead.conversion.id }, data: { status: 'SUCCESS', error: null, convertedById: req.user.id } })
        : await tx.leadConversion.create({ data: { leadId: lead.id, clientId: client.id, convertedById: req.user.id, status: 'SUCCESS' } });
      await tx.lead.update({ where: { id: lead.id }, data: { transferStatus: 'TRANSFERRED', transferredAt: new Date(), lastError: null } });
      await ev(tx, lead.id, req.user.id, 'CONVERTED', 'OK', `Converted into ${orders.map((q) => q.code).join(', ')}${x.notes ? ' – ' + x.notes : ''}`);
      await tx.activityLog.create({ data: { workspace: req.ws, userId: req.user.id, role: req.user.role, entity: 'orders', recordCode: orders[0].code, client: client.name, text: `Orders ${orders.map((q) => q.code).join(', ')} created from marketing lead ${lead.code}`, action: 'ORDER_FROM_LEAD', app: 'ERP', entityId: String(orders[0].id) } });
      return { client, orders, conversion };
    });
    await audit(req, 'LEAD_CONVERTED', 'leads', lead.id, `${lead.code} → ${result.orders.map((o) => o.code).join(', ')}`, { code: lead.code, client: lead.client.name });
    const msg = { type: 'LEAD_CONVERTED', title: `Lead ${lead.code} converted`, body: `${lead.client.name}: ${result.orders.map((o) => `${o.code} (${o.qty} × ${o.trade})`).join(', ')}`, link: `/leads/${lead.id}` };
    await notifyUser(lead.executiveId, 'CRM', msg);
    await notifyRoles(['mkt_admin'], 'CRM', msg);
    emitApp('ERP', 'lead:changed', { id: lead.id }); emitApp('ERP', 'order:changed', {}); emitApp('CRM', 'lead:changed', { id: lead.id });
    return result;
  } catch (e: any) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw conflict('This lead has already been converted');
    if (e instanceof AppError) throw e;
    const message = String(e?.message || 'Unknown error').split('\n').filter(Boolean).pop()!.slice(0, 2000);
    await prisma.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: lead.id }, data: { transferStatus: 'FAILED', lastError: message } });
      await ev(tx, lead.id, req.user.id, 'FAILED', 'ERROR', message);
      if (!lead.conversion) await tx.leadConversion.create({ data: { leadId: lead.id, clientId: lead.clientId, convertedById: req.user.id, status: 'FAILED', error: message } });
      else await tx.leadConversion.update({ where: { id: lead.conversion.id }, data: { status: 'FAILED', error: message } });
    });
    await audit(req, 'LEAD_CONVERSION_FAILED', 'leads', lead.id, `Conversion of ${lead.code} failed: ${message}`, { code: lead.code });
    emitApp('ERP', 'lead:changed', { id: lead.id }); emitApp('CRM', 'lead:changed', { id: lead.id });
    throw new AppError(422, `Conversion failed and was rolled back – nothing was saved. You can retry. (${message.slice(0, 200)})`, 'TRANSFER_FAILED');
  }
}

/** Recruitment returns a lead to marketing (e.g. incomplete requirement). Marketing can edit and send it again. */
export async function returnLead(req: Request, leadId: number, reason: string) {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, workspace: req.ws }, include: { client: true } });
  if (!lead) throw notFound('Lead not found');
  if (!['PENDING', 'FAILED'].includes(lead.transferStatus)) throw conflict('Only leads waiting for conversion can be returned');
  await prisma.$transaction(async (tx) => {
    // Conditional: a conversion that claimed the lead meanwhile wins, and the lead is never both converted and returned.
    const done = await tx.lead.updateMany({ where: { id: lead.id, transferStatus: { in: ['PENDING', 'FAILED'] } }, data: { transferStatus: 'RETURNED', returnedReason: reason } });
    if (!done.count) throw conflict('This lead is being converted or was already handled – refresh the page');
    await tx.leadConversion.deleteMany({ where: { leadId: lead.id, status: 'FAILED' } }); // a failed attempt row only; successful conversions can never be returned
    await ev(tx, lead.id, req.user.id, 'RETURNED', 'OK', reason);
  });
  await audit(req, 'LEAD_RETURNED', 'leads', lead.id, `Lead ${lead.code} returned to marketing: ${reason}`, { code: lead.code, client: lead.client.name });
  await notifyUser(lead.executiveId, 'CRM', { type: 'LEAD_RETURNED', title: `Lead ${lead.code} returned by recruitment`, body: reason, link: `/leads/${lead.id}` });
  emitApp('ERP', 'lead:changed', { id: lead.id }); emitApp('CRM', 'lead:changed', { id: lead.id });
}
