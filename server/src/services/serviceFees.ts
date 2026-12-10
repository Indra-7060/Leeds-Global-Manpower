import { prisma, type Tx } from '../db';
import { C } from '../../../src/lib/config';
import * as V from '../../../src/lib/domain/v8';

/**
 * Blue-Collar service charges (Next.js "V8" module, src/app/(app)/service-fees + src/lib/repo/mutations-v8.ts).
 * The rules are the Next.js ones, imported from the shared pure modules (C.v8.*, src/lib/domain/v8.ts):
 *  • eligible workers = candidates of the client (and order, if the agreement is for one order) at a trigger stage
 *    (C.v8.serviceTriggerStages, ASSUMPTION V8-Q4); "Order confirmed" has no candidate gate → total order quantity;
 *  • invoiceable = reached-and-not-invoiced workers; a fixed per-order charge is invoiced once (ASSUMPTION V8-Q5);
 *  • amount = negotiated charge × workers (or × 1 for a per-order charge); taxes are only flagged, never calculated.
 * ERP addition: a CANCELLED invoice (the ERP's replacement for the Next.js delete) no longer counts as invoiced.
 */
type Db = Tx | typeof prisma;
export const n = (v: unknown) => Number(v ?? 0);

export const SF = {
  triggers: C.v8.serviceTriggers as string[],
  stages: C.v8.serviceTriggerStages as Record<string, string[]>,
  currencies: C.v8.serviceCurrencies as string[],
  basis: C.v8.serviceBasis as Record<string, string>,
  accounts: C.financeAccounts as string[],
  defaultAccount: 'Other bank', // Next.js servicePayments form default
};

type TermScope = { clientId: number; orderId: number | null; trigger: string };
const scope = (ws: string, t: TermScope) => ({ workspace: ws, clientId: t.clientId, ...(t.orderId ? { orderId: t.orderId } : {}) });

/** Next.js eligibleWorkers() (mutations-v8.ts) — same query, same "Order confirmed" fallback. */
export async function eligibleWorkers(db: Db, ws: string, t: TermScope): Promise<number> {
  const stages = V.triggerStages(t.trigger);
  if (!stages) {
    const r = await db.order.aggregate({ where: { workspace: ws, clientId: t.clientId, ...(t.orderId ? { id: t.orderId } : {}) }, _sum: { qty: true } });
    return r._sum.qty ?? 0;
  }
  return db.candidate.count({ where: { ...scope(ws, t), status: { in: stages } } });
}

/** The workers / orders behind the eligible count (detail screen). */
export async function eligibleList(db: Db, ws: string, t: TermScope) {
  const stages = V.triggerStages(t.trigger);
  if (!stages) {
    const orders = await db.order.findMany({ where: { workspace: ws, clientId: t.clientId, ...(t.orderId ? { id: t.orderId } : {}) }, select: { id: true, code: true, trade: true, qty: true, status: true }, orderBy: { id: 'asc' }, take: 500 });
    return { stages: null, candidates: [], orders };
  }
  const candidates = await db.candidate.findMany({ where: { ...scope(ws, t), status: { in: stages } }, select: { id: true, code: true, name: true, status: true, order: { select: { id: true, code: true } } }, orderBy: { code: 'asc' }, take: 500 });
  return { stages, candidates, orders: [] };
}

type Pay = { amount: unknown; direction?: string };
type Inv = { amount: unknown; workers: number; cancelledAt: Date | null; payments: Pay[] };
/** Money received on an invoice (Next.js paid(): incoming receivable_payments only). */
export const received = (i: { payments: Pay[] }) => V.round2(i.payments.filter((p) => (p.direction ?? 'Incoming') === 'Incoming').reduce((s, p) => s + n(p.amount), 0));
export const outstandingOf = (i: Inv) => (i.cancelledAt ? 0 : V.round2(n(i.amount) - received(i)));
/** Next.js invoice status (Paid / Partial / Unpaid) + ERP "Cancelled". */
export function invoiceState(i: Inv): 'Cancelled' | 'Paid' | 'Partial' | 'Unpaid' {
  if (i.cancelledAt) return 'Cancelled';
  const got = received(i), out = V.round2(n(i.amount) - got);
  return out <= 0 ? 'Paid' : got > 0 ? 'Partial' : 'Unpaid';
}

/** Figures shown for one agreement (Next.js service-fees/page.tsx), cancelled invoices excluded. */
export function termFigures(t: { enabled: boolean; basis: string; trigger: string; amount: unknown; invoices: Inv[] }, eligible: number) {
  const live = t.invoices.filter((i) => !i.cancelledAt);
  const invoicedWorkers = live.reduce((s, i) => s + i.workers, 0);
  const allowed = V.serviceInvoiceable(t, eligible, invoicedWorkers, live.length);
  const invoiced = V.round2(live.reduce((s, i) => s + n(i.amount), 0));
  const collected = V.round2(t.invoices.reduce((s, i) => s + received(i), 0));
  const outstanding = V.round2(live.reduce((s, i) => s + Math.max(0, outstandingOf(i)), 0));
  const estimate = t.enabled ? V.serviceInvoiceAmount({ basis: t.basis, amount: n(t.amount) }, t.basis === 'order' ? 1 : eligible) : 0;
  return { eligible, invoicedWorkers, invoiceCount: live.length, allowed, invoiced, collected, outstanding, estimate };
}

/** Why an agreement cannot be archived yet: invoices that still have money outstanding. */
export function archiveBlockers(invoices: (Inv & { code: string })[], currency: string) {
  const open = invoices.filter((i) => outstandingOf(i) > 0);
  return open.length ? [`${open.length} invoice(s) with money outstanding (${open.map((i) => `${i.code}: ${currency} ${outstandingOf(i).toFixed(2)}`).join(', ')}) – record the receipts or cancel the unpaid invoice(s) first`] : [];
}
