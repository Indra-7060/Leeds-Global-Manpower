import type { Response } from 'express';
import { badRequest } from './errors';

export function intId(v: unknown, name = 'id'): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`Invalid ${name}`);
  return n;
}
export function paging(q: any) {
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(q.pageSize, 10) || 25));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}
export function paged<T>(items: T[], total: number, p: { page: number; pageSize: number }) {
  return { items, total, page: p.page, pageSize: p.pageSize, pages: Math.max(1, Math.ceil(total / p.pageSize)) };
}
export function toCsv(rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    // spreadsheet formula-injection guard; real numbers (e.g. -250.50 from a numeric field) stay numbers
    const isNumber = typeof v === 'number' || (typeof v === 'object' && v !== null && 'toFixed' in (v as any));
    if (!isNumber && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
export function sendCsv(res: Response, filename: string, rows: unknown[][]) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^\w.\-]/g, '_')}"`);
  res.send(toCsv(rows));
}
/** Normalised comparison key for Client.nameKey / Agency.nameKey — the Next.js app's own helper, so both apps always agree. */
export { norm } from '../../../src/lib/util';
