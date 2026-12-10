import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db';
import { env } from '../env';
import { verifyAccessToken } from '../services/tokens';
import { APP_ROLES, can, type App } from './roles';
import { forbidden, unauthorized } from './errors';

/** Verifies the Bearer access token for this website and re-checks the account in the database on every request. */
export const requireAuth = (app: App) => async (req: Request, _res: Response, next: NextFunction) => {
  const h = req.headers.authorization || '';
  const claims = verifyAccessToken(h.startsWith('Bearer ') ? h.slice(7) : null, app);
  const user = await prisma.user.findUnique({ where: { id: claims.sub }, select: { id: true, name: true, email: true, username: true, role: true, active: true, placeholder: true, executiveNo: true, mustChangePassword: true } });
  if (!user || !user.active || user.placeholder) throw unauthorized('Account is not active');
  if (user.role !== claims.role) throw unauthorized('Your role changed – please sign in again');
  if (!APP_ROLES[app].includes(user.role as any)) throw forbidden('This account cannot use this website');
  const { active: _a, placeholder: _p, ...u } = user;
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
