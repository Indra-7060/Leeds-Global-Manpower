import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db';
import { LEVELS, LEVEL_LABEL, MODULES, buildMatrix, rank, type Level, type Matrix, type Role as LegacyRole } from '../../../src/lib/access-config';
import { forbidden } from './errors';

/**
 * The three original login roles (md | nitija | staff) have ONE access matrix, kept by the Managing Director in the Next.js app
 * (Settings → Roles & Access, table role_access, defaults and hard ceilings in src/lib/access-config.ts). The Recruitment ERP API
 * applies the same matrix, so a module the MD closes or makes view-only for a role is closed or view-only here too.
 *
 * It only ever RESTRICTS: the existing permission checks in each route (erp.finance, erp.contracts.view, admin-only deletes, …) still
 * run after it. The CRM / ERP-only roles (mkt_*, rec_*) have no matrix and are not affected.
 */
const LEGACY: string[] = ['md', 'nitija', 'staff'];
const READ = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function moduleMatrix(role: string): Promise<Matrix | null> {
  if (!LEGACY.includes(role)) return null;
  if (role === 'md') return buildMatrix('md');
  const rows = await prisma.roleAccess.findMany({ where: { role } });
  return buildMatrix(role as LegacyRole, Object.fromEntries(rows.filter((r) => (LEVELS as string[]).includes(r.level)).map((r) => [r.module, r.level as Level])));
}

/** Reads the caller's matrix once per request (mounted right after requireAuth on /api/erp and /api/crm). */
export const attachMatrix = async (req: Request, _res: Response, next: NextFunction) => {
  req.matrix = await moduleMatrix(req.user.role);
  next();
};
/**
 * True when the Managing Director closed this module for the caller ("No access"). Used for data that is embedded in another
 * module's screens (e.g. a domestic case's fee and balance belong to "Sponsor Payments & Refunds"). Fails closed: if the matrix
 * was not loaded the request is refused rather than shown.
 */
export function moduleClosed(req: Request, moduleId: string): boolean {
  if (req.matrix === undefined) throw new Error('Access matrix not loaded for this request');
  return !!req.matrix && (req.matrix[moduleId] ?? 'none') === 'none';
}

/** Reading needs "View only"; any other method needs "View + add/edit". Deletes keep their own (stricter) checks in the routes. */
export const requireModule = (moduleId: string) => async (req: Request, _res: Response, next: NextFunction) => {
  const m = req.matrix !== undefined ? req.matrix : await moduleMatrix(req.user.role);
  if (m) {
    const need: Level = READ.has(req.method) ? 'view' : 'edit';
    const have = m[moduleId] ?? 'none';
    if (rank(have) < rank(need)) {
      const label = MODULES.find((x) => x.id === moduleId)?.label ?? moduleId;
      throw forbidden(have === 'none' ? `Your role has no access to “${label}”.` : `Your role has “${LEVEL_LABEL[have]}” access to “${label}” — adding or changing records needs “${LEVEL_LABEL.edit}”.`);
    }
  }
  next();
};
