import { prisma, type Tx } from '../db';
import { can, APP_ROLES } from '../lib/roles';
import { badRequest } from '../lib/errors';
import { iso, localDate, dateOnly, addDaysStr } from '../lib/dates';
import { C } from '../../../src/lib/config';
import * as V from '../../../src/lib/domain/v8';
import { computeAlerts } from '../../../src/lib/domain/alerts';
import { emptyState, type State } from '../../../src/lib/domain/types';

/**
 * Tasks — mirrors the Next.js V8 rules (src/lib/repo/mutations-v8.ts saveTask / setTaskStatus / deleteV8 'tasks',
 * src/lib/domain/v8.ts taskState, src/app/(app)/tasks/page.tsx "Reminders from the records").
 * Next.js `tasks.assign` = Express `erp.tasks.assign` (md, nitija, rec_admin).
 */
export const canAssign = (u: { role: string }) => can(u.role, 'erp.tasks.assign');
export const today = () => localDate();
export const taskStateOf = (t: { status: string; dueDate: Date | null }, day = today()) => V.taskState({ status: t.status, dueDate: iso(t.dueDate) }, day);
export const STATES = ['Done', 'No due date', 'Upcoming', 'Due today', 'Overdue', 'Escalate'] as const;

/** Rows a user may see: everything for assigners, otherwise tasks assigned to or created by them (Next.js tasks/page.tsx). */
export const visibleWhere = (ws: string, u: { id: number; role: string }) => ({ workspace: ws, ...(canAssign(u) ? {} : { OR: [{ assigneeId: u.id }, { createdById: u.id }] }) });

/** Prisma filter for a computed state (taskState), so lists can be paged in the database. */
export function stateWhere(state: string, day = today()): Record<string, unknown> {
  const t = dateOnly(day)!, esc = dateOnly(addDaysStr(day, -C.v8.taskEscalateAfterDays))!;
  switch (state) {
    case 'Done': return { status: 'Done' };
    case 'Open': return { status: 'Open' };
    case 'No due date': return { status: 'Open', dueDate: null };
    case 'Upcoming': return { status: 'Open', dueDate: { gt: t } };
    case 'Due today': return { status: 'Open', dueDate: t };
    case 'Overdue': return { status: 'Open', dueDate: { lt: t, gt: esc } }; // 1 … (threshold − 1) days late
    case 'Escalate': return { status: 'Open', dueDate: { lte: esc } }; // ≥ threshold days late (V8-Q6)
    case 'Late': return { status: 'Open', dueDate: { lt: t } }; // Overdue + Escalate (Next.js "Overdue" metric)
    default: return {};
  }
}

/** Counts used by the page metrics and the dashboard (Next.js metrics: open, overdue incl. escalate, escalate, due today). */
export async function taskCounts(where: Record<string, unknown>, day = today()) {
  const n = (s: string) => prisma.task.count({ where: { ...where, ...stateWhere(s, day) } });
  const [open, overdue, escalate, dueToday, done] = await Promise.all([n('Open'), n('Late'), n('Escalate'), n('Due today'), n('Done')]);
  return { open, overdue, escalate, dueToday, done };
}

/** Users who may receive a task: active, real accounts that can sign in to the ERP. */
export const assignableWhere = { active: true, placeholder: false, role: { in: [...APP_ROLES.ERP] as string[] } };

// ───────────── linked records ─────────────
type LinkDef = { label: string; route: string; model: string; codeField: 'code' | 'name'; perm?: string };
/** Entity keys reuse the activity-log entity strings (orders, candidates, domestic, …) so links and history line up. */
export const LINKS: Record<string, LinkDef> = {
  orders: { label: 'Order', route: '/orders', model: 'order', codeField: 'code' },
  candidates: { label: 'Candidate', route: '/candidates', model: 'candidate', codeField: 'code' },
  companies: { label: 'Company', route: '/companies', model: 'client', codeField: 'name' },
  leads: { label: 'Marketing lead', route: '/leads', model: 'lead', codeField: 'code' },
  demands: { label: 'Demand letter', route: '/demand-letters', model: 'demandLetter', codeField: 'code' },
  domestic: { label: 'Domestic case', route: '/domestic', model: 'domesticCase', codeField: 'code' },
  vacancies: { label: 'Corporate vacancy', route: '/corporate/vacancies', model: 'corporateVacancy', codeField: 'code' },
  placements: { label: 'Corporate placement', route: '/corporate/placements', model: 'corporatePlacement', codeField: 'code' },
  warranties: { label: 'Warranty case', route: '/warranty', model: 'warrantyCase', codeField: 'code' },
  contracts: { label: 'Contract', route: '/contracts', model: 'contract', codeField: 'code', perm: 'erp.contracts.view' },
};
export const linkMeta = (u: { role: string }) => Object.entries(LINKS).filter(([, d]) => !d.perm || can(u.role, d.perm)).map(([key, d]) => ({ key, label: d.label, route: d.route }));

/**
 * Resolves the "related record". Without an entity the code stays free text (Next.js: "Related record (e.g. ORD-1001)").
 * With a known entity the record must exist in this workspace (by id or by code) and the stored code/id come from it.
 */
export async function resolveLink(tx: Tx, ws: string, u: { role: string }, entity: string | undefined, code: string | undefined, id: number | null | undefined) {
  if (!entity) return { linkedEntity: '', linkedCode: (code ?? '').slice(0, 40), linkedId: null as number | null };
  const def = LINKS[entity];
  if (!def) throw badRequest('Please correct the highlighted fields', { linkedEntity: 'Unknown record type' });
  if (def.perm && !can(u.role, def.perm)) throw badRequest('Please correct the highlighted fields', { linkedEntity: `You cannot link ${def.label.toLowerCase()}s` });
  if (!id && !code) throw badRequest('Please correct the highlighted fields', { linkedCode: `Enter the ${def.label.toLowerCase()} ${def.codeField === 'name' ? 'name' : 'code'}` });
  const m = (tx as any)[def.model];
  const row = id ? await m.findFirst({ where: { id, workspace: ws } }) : await m.findFirst({ where: { workspace: ws, [def.codeField]: code } });
  if (!row) throw badRequest('Please correct the highlighted fields', { linkedCode: `${def.label} ${code ?? '#' + id} not found` });
  return { linkedEntity: entity, linkedCode: String(row[def.codeField] ?? '').slice(0, 40), linkedId: row.id as number };
}

// ───────────── reminders computed from the records (read-only, nothing is sent) ─────────────
export interface Reminder { when: string; what: string; owner: string; level: string; link: string; items?: string[] }
/** Next.js alert page names → ERP routes. */
const PAGE: Record<string, string> = { tickets: '/tickets', visas: '/candidates', visits: '/client-visits', warranty: '/warranty', 'cv-inbox': '/cv', candidates: '/candidates' };

/** Builds the slice of the Next.js `State` that computeAlerts reads (same field mapping as src/lib/repo/state.ts loadState). */
async function alertState(ws: string): Promise<State> {
  const where = { workspace: ws };
  const [visits, candidates, tickets, warranties, cvInbox] = await Promise.all([
    prisma.visit.findMany({ where, select: { id: true, outcome: true, nextAction: true, client: { select: { name: true } } } }),
    prisma.candidate.findMany({ where, select: { id: true, code: true, name: true, status: true, flightDate: true, client: { select: { name: true } }, order: { select: { code: true } } }, orderBy: { id: 'asc' } }),
    prisma.travelRecord.findMany({ where, select: { id: true, ticketBy: true, driverName: true, driverPhone: true, step: true, candidate: { select: { code: true } } } }),
    prisma.warrantyCase.findMany({ where, select: { code: true, status: true, issue: true, clientLabel: true, warrantyExpiry: true, client: { select: { name: true } } }, orderBy: { code: 'asc' } }),
    prisma.cvIntakeItem.findMany({ where, select: { id: true, filename: true, status: true }, orderBy: { id: 'desc' } }),
  ]);
  return {
    ...emptyState(),
    visits: visits.map((v) => ({ id: v.id, client: v.client.name, outcome: v.outcome, next_action: v.nextAction })),
    candidates: candidates.map((c) => ({ id: c.code, dbId: c.id, name: c.name, client: c.client.name, order_id: c.order?.code ?? '', status: c.status, flight_date: iso(c.flightDate) })),
    tickets: tickets.map((t) => ({ id: t.id, candidate_id: t.candidate.code, ticket_by: t.ticketBy, driver_name: t.driverName, driver_phone: t.driverPhone, step: t.step })),
    warranties: warranties.map((w) => ({ id: w.code, client: w.client?.name ?? w.clientLabel, issue: w.issue, status: w.status, warranty_expiry: iso(w.warrantyExpiry) })),
    cvInbox: cvInbox.map((x) => ({ id: x.id, filename: x.filename, status: x.status })),
  };
}

export async function computeReminders(ws: string, u: { role: string }, day = today()): Promise<Reminder[]> {
  const rem: Reminder[] = computeAlerts(await alertState(ws), day).map((a) => ({ when: 'Now', what: `${a.action} (${a.count})`, owner: a.assigned, level: 'Pending', link: PAGE[a.page] ?? '', items: a.items }));
  if (can(u.role, 'erp.contracts.view')) {
    const cs = await prisma.contract.findMany({ where: { workspace: ws, expiryDate: { not: null }, archivedAt: null }, select: { id: true, code: true, expiryDate: true, client: { select: { name: true } }, domesticCase: { select: { customer: true } } } });
    for (const c of cs) {
      const band = V.expiryBand(iso(c.expiryDate), day);
      if (band) rem.push({ when: iso(c.expiryDate), what: `Contract ${c.code} (${c.client?.name ?? c.domesticCase?.customer}) — ${band.toLowerCase()}`, owner: 'Document controller', level: band, link: `/contracts/${c.id}` });
    }
  }
  for (const c of await prisma.domesticCase.findMany({ where: { workspace: ws, handoverDate: { not: null } }, select: { id: true, code: true, customer: true, handoverDate: true } })) {
    const w = V.warrantyWindow(iso(c.handoverDate), day);
    if (w.state === 'Expiring soon') rem.push({ when: w.end, what: `Domestic guarantee for ${c.code} ${c.customer} ends in ${w.daysLeft} day(s)`, owner: 'Domestic case manager', level: 'Within 30 days', link: `/domestic/${c.id}` });
  }
  if (can(u.role, 'erp.finance')) {
    const fees = await prisma.placementFee.findMany({ where: { workspace: ws }, include: { payments: { select: { amount: true } }, placement: { select: { id: true, code: true, joiningDate: true, vacancy: { select: { client: { select: { name: true } } } } } } } });
    for (const f of fees) {
      const x = V.placementFeeSummary({ feeAmount: Number(f.feeAmount), creditNote: Number(f.creditNote), joining: iso(f.placement.joiningDate), dueMonths: f.dueMonths, invoiceDate: iso(f.invoiceDate), paid: f.payments.reduce((a, p) => a + Number(p.amount), 0), today: day });
      if (/Overdue|overdue|Due today/.test(x.status)) rem.push({ when: x.due, what: `Placement fee ${f.placement.code} (${f.placement.vacancy.client.name}) is ${x.status.toLowerCase()} — QAR ${x.outstanding} outstanding`, owner: 'Management only', level: 'Overdue', link: `/corporate/placements/${f.placement.id}` });
    }
  }
  return rem.sort((a, b) => a.when.localeCompare(b.when));
}
