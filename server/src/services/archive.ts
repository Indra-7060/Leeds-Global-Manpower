import { prisma, type Tx } from '../db';
import { conflict, notFound } from '../lib/errors';

/**
 * Company / agency archive. Archiving never deletes or unlinks anything: the record is only hidden from lists and
 * lookups and cannot receive NEW work (orders, leads, visits, follow-ups, agency orders). Records with open work
 * linked to them cannot be archived until that work is finished, so nothing in progress is orphaned.
 */
export async function companyBlockers(ws: string, id: number) {
  const [orders, leads, visits, followUps, agencyOrders] = await Promise.all([
    prisma.order.count({ where: { workspace: ws, clientId: id, status: { not: 'Closed' } } }),
    prisma.lead.count({ where: { workspace: ws, clientId: id, transferStatus: { in: ['PENDING', 'FAILED'] } } }),
    prisma.visit.count({ where: { workspace: ws, clientId: id, status: 'IN_PROGRESS' } }),
    prisma.followUp.count({ where: { workspace: ws, clientId: id, status: { in: ['PENDING', 'SNOOZED'] } } }),
    prisma.agencyOrder.count({ where: { workspace: ws, clientId: id, status: { in: ['OPEN', 'PARTLY_PAID'] } } }),
  ]);
  return [
    orders && `${orders} open order(s) – close them first`,
    leads && `${leads} lead(s) waiting for recruitment`,
    visits && `${visits} visit(s) still checked in`,
    followUps && `${followUps} open follow-up(s) – complete or cancel them first`,
    agencyOrders && `${agencyOrders} unpaid agency order(s)`,
  ].filter(Boolean) as string[];
}
export async function agencyBlockers(ws: string, id: number) {
  const [orders, agencyOrders] = await Promise.all([
    prisma.order.count({ where: { workspace: ws, agencyId: id, status: { not: 'Closed' } } }),
    prisma.agencyOrder.count({ where: { workspace: ws, agencyId: id, status: { in: ['OPEN', 'PARTLY_PAID'] } } }),
  ]);
  return [orders && `${orders} open order(s) use this agency`, agencyOrders && `${agencyOrders} unpaid agency order(s)`].filter(Boolean) as string[];
}

type Archivable = { archivedAt: Date | null; name: string };
/** Refuses new work for an archived company (call wherever new work is attached to a company). */
export function assertActiveCompany(c: Archivable | null) {
  if (c?.archivedAt) throw conflict(`${c.name} is archived. An administrator must restore it before new work can be added.`, { clientId: 'Archived company' });
}
export function assertActiveAgency(a: Archivable | null) {
  if (a?.archivedAt) throw conflict(`${a.name} is archived. An administrator must restore it before it can be used.`, { agencyId: 'Archived agency' });
}
export async function activeCompany(db: Tx | typeof prisma, ws: string, id: number) {
  const c = await db.client.findFirst({ where: { id, workspace: ws } });
  if (!c) throw notFound('Company not found');
  assertActiveCompany(c);
  return c;
}

/** Who archived it (name) – for the detail screens. */
export async function archivedByName(c: { archivedById: number | null }) {
  if (!c.archivedById) return null;
  return (await prisma.user.findUnique({ where: { id: c.archivedById }, select: { name: true } }))?.name ?? null;
}
export const archiveFilter = (archived: unknown) => (archived === '1' ? { archivedAt: { not: null } } : { archivedAt: null });
