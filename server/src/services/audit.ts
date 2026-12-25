import type { Request } from 'express';
import { prisma, type Tx } from '../db';

/** Writes to the existing activity_log table (shown in the Next.js activity screens too). */
export async function audit(req: Request, action: string, entity: string, entityId: string | number | null, text: string, opts: { code?: string; client?: string; tx?: Tx } = {}) {
  const db = opts.tx ?? prisma;
  await db.activityLog.create({ data: {
    workspace: req.ws, userId: req.user?.id ?? null, role: req.user?.role ?? '', entity: entity.slice(0, 30), recordCode: (opts.code ?? '').slice(0, 40),
    client: (opts.client ?? '').slice(0, 190), /* column is VARCHAR(191) */ text: text.slice(0, 5000), action: action.slice(0, 60), app: req.appName ?? '', entityId: entityId == null ? '' : String(entityId).slice(0, 40), ip: (req.ip ?? '').slice(0, 64),
  } });
}
