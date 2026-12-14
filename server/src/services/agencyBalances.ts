import { prisma } from '../db';

/**
 * What the company owes each overseas agency: the agency orders (quantity × fee per head + other charges, cancelled orders
 * excluded) minus the payments made (cancelled payments excluded). Amounts are kept per currency — they are never added
 * across currencies.
 */
export type CurrencyBalance = { currency: string; total: number; paid: number; balance: number };
export type AgencyBalance = { agencyId: number; orders: number; openOrders: number; byCurrency: CurrencyBalance[]; lastPaymentDate: Date | null };

const n = (v: any) => Number(v ?? 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

export async function agencyBalances(ws: string, agencyIds?: number[]): Promise<Map<number, AgencyBalance>> {
  const rows = await prisma.agencyOrder.findMany({
    where: { workspace: ws, status: { not: 'CANCELLED' }, ...(agencyIds ? { agencyId: { in: agencyIds } } : {}) },
    select: { agencyId: true, quantity: true, feePerHead: true, otherCharges: true, currency: true, status: true, payments: { select: { amount: true, status: true, date: true } } },
  });
  const out = new Map<number, AgencyBalance>();
  for (const a of rows) {
    const b = out.get(a.agencyId) ?? { agencyId: a.agencyId, orders: 0, openOrders: 0, byCurrency: [], lastPaymentDate: null };
    const total = a.quantity * n(a.feePerHead) + n(a.otherCharges);
    const live = a.payments.filter((p) => p.status !== 'CANCELLED');
    const paid = live.reduce((s, p) => s + n(p.amount), 0);
    for (const p of live) if (!b.lastPaymentDate || p.date > b.lastPaymentDate) b.lastPaymentDate = p.date;
    const cur = (a.currency || 'QAR').toUpperCase();
    let c = b.byCurrency.find((x) => x.currency === cur);
    if (!c) { c = { currency: cur, total: 0, paid: 0, balance: 0 }; b.byCurrency.push(c); }
    c.total = r2(c.total + total); c.paid = r2(c.paid + paid); c.balance = r2(c.total - c.paid);
    b.orders += 1;
    if (a.status !== 'PAID') b.openOrders += 1;
    out.set(a.agencyId, b);
  }
  return out;
}
/** Single sortable figure for lists: the outstanding balance, summed only when every amount is in the same currency. */
export const balanceKey = (b?: AgencyBalance) => (b ? b.byCurrency.reduce((s, c) => s + c.balance, 0) : 0);
