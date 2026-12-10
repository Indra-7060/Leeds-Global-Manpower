import type { Tx } from '../db';

/** Same running-number scheme as the Next.js app (src/lib/repo/mutations.ts nextNumber): one counters row per workspace + kind. */
export async function nextNumber(tx: Tx, ws: string, kind: string, start: number): Promise<number> {
  const row = await tx.counter.upsert({ where: { workspace_kind: { workspace: ws, kind } }, create: { workspace: ws, kind, next: start + 1 }, update: { next: { increment: 1 } } });
  return row.next - 1;
}
/** Next free code like ORD-1001 / LD-1001 (or DW-001 with pad = 3); skips codes that already exist (imports may have used them). */
export async function nextCode(tx: Tx, ws: string, kind: string, prefix: string, exists: (code: string) => Promise<unknown>, start = 1001, pad = 0): Promise<string> {
  let code: string;
  do { code = `${prefix}-${String(await nextNumber(tx, ws, kind, start)).padStart(pad, '0')}`; } while (await exists(code));
  return code;
}
