import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db';
import { env } from '../env';
import { passwordVersion, verifyAccessToken } from '../services/tokens';
import { APP_ROLES, can, type App } from './roles';
import { AppError, badRequest, forbidden, unauthorized } from './errors';

const PASSWORD_PENDING_ALLOWED = /^\/api\/(crm|erp)\/(auth|notifications)(\/|$)/;

/** Verifies the Bearer access token for this website and re-checks the account in the database on every request. */
export const requireAuth = (app: App) => async (req: Request, _res: Response, next: NextFunction) => {
  const h = req.headers.authorization || '';
  const claims = verifyAccessToken(h.startsWith('Bearer ') ? h.slice(7) : null, app);
  const user = await prisma.user.findUnique({ where: { id: claims.sub }, select: { id: true, name: true, email: true, username: true, role: true, active: true, placeholder: true, passwordHash: true, executiveNo: true, mustChangePassword: true } });
  if (!user || !user.active || user.placeholder) throw unauthorized('Account is not active');
  if (user.role !== claims.role) throw unauthorized('Your role changed – please sign in again');
  // Password changed or reset since this token was issued (in any of the three apps): the client refreshes once; a revoked refresh session then ends.
  if (!claims.pv || claims.pv !== passwordVersion(user.passwordHash)) throw unauthorized('Your password was changed – please sign in again');
  if (!APP_ROLES[app].includes(user.role as any)) throw forbidden('This account cannot use this website');
  // First sign-in / admin-set password: until the user picks their own password only the endpoints the
  // change-password screen needs are open (/auth/* incl. /auth/me + /auth/change-password, and the header's notifications).
  if (user.mustChangePassword && !PASSWORD_PENDING_ALLOWED.test(`${req.baseUrl}${req.path}`)) throw new AppError(403, 'Please change your password first', 'PASSWORD_CHANGE_REQUIRED');
  const { active: _a, placeholder: _p, passwordHash: _h, ...u } = user;
  req.user = u; req.appName = app;
  const asked = String(req.headers['x-workspace'] || '');
  req.ws = (asked === 'demo' || asked === 'live') && can(user.role, 'workspace.switch') ? asked : env.DEFAULT_WORKSPACE;
  next();
};
export const requirePerm = (...perms: string[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!perms.some((p) => can(req.user.role, p))) throw forbidden();
  next();
};
export const isCrmAdmin = (u: { role: string }) => can(u.role, 'crm.admin');
export const isErpAdmin = (u: { role: string }) => can(u.role, 'erp.admin');
export const hasFinance = (u: { role: string }) => can(u.role, 'erp.finance');
/**
 * An assignee / executive picked in a form must be an active (non-placeholder) user whose role may use that website
 * (same rule as the attendance screen). Returns the user's id and name.
 */
export async function assertAppUser(id: number, app: App, field = 'assignedToId') {
  const u = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, role: true, active: true, placeholder: true } });
  if (!u || !u.active || u.placeholder || !APP_ROLES[app].includes(u.role as any)) {
    const who = app === 'CRM' ? 'marketing' : 'recruitment';
    throw badRequest(`Choose an active ${who} user`, { [field]: `Not an active ${who} user` });
  }
  return { id: u.id, name: u.name };
}
