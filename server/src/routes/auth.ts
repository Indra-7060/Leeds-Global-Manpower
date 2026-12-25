import { Router, type Request, type Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '../db';
import { env, corsOrigins } from '../env';
import { requireAuth } from '../lib/auth';
import { APP_ROLES, ROLE_LABELS, permissionsFor, can, canSignIn, type App } from '../lib/roles';
import { parse, reqStr } from '../lib/validate';
import { badRequest, forbidden, unauthorized } from '../lib/errors';
import { signAccessToken, randomToken, sha256 } from '../services/tokens';
import { LOGIN_LIMITED_MESSAGE, loginAllowedNow } from '../../../src/lib/login-scope';
import { hashPassword, verifyPassword, burnTime, assertStrong } from '../services/passwords';
import { audit } from '../services/audit';
import { revalidateSockets } from '../services/sockets';
import { moduleMatrix } from '../lib/moduleAccess';
// One lockout rule for all three apps (the Next.js sign-in uses the same constants and the same users columns).
import { MAX_FAILED, LOCK_MINUTES } from '../../../src/lib/auth/login-guard';


/** Removes spaces and invisible characters (zero-width, direction marks, BOM) at both ends of a pasted value. */
export const clean = (v: string) => v.replace(/^[\s\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]+|[\s\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]+$/g, '');

/** publicUser plus, for the three original roles, the Managing Director's module matrix (the websites hide closed modules). */
export async function userWithAccess(u: any) {
  const access = await moduleMatrix(u.role);
  return { ...publicUser(u), ...(access ? { access } : {}) };
}
export function publicUser(u: any) {
  return { id: u.id, name: u.name, email: u.email, username: u.username, role: u.role, roleLabel: ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? u.role,
    executiveNo: u.executiveNo, phone: u.phone, mustChangePassword: u.mustChangePassword, permissions: permissionsFor(u.role), canSwitchWorkspace: can(u.role, 'workspace.switch') };
}

/** Login / refresh / logout for one website. The refresh token lives only in an HttpOnly cookie scoped to this router's path. */
export function authRouter(app: App) {
  const r = Router();
  const cookieName = `lg_rt_${app.toLowerCase()}`;
  const cookiePath = `/api/${app.toLowerCase()}/auth`;
  const cookieOpts = () => ({ httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'strict' as const, path: cookiePath, maxAge: env.REFRESH_TOKEN_DAYS * 86400_000 });
  const checkOrigin = (req: Request) => {
    const o = req.headers.origin;
    if (o && !corsOrigins.includes(o)) throw forbidden('Request origin not allowed');
  };
  async function issue(req: Request, res: Response, user: any, family: string = crypto.randomUUID()) {
    const token = randomToken();
    const s = await prisma.refreshSession.create({ data: { userId: user.id, app, tokenHash: sha256(token), family, expiresAt: new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 86400_000), userAgent: String(req.headers['user-agent'] || '').slice(0, 255), ip: (req.ip || '').slice(0, 64) } });
    res.cookie(cookieName, token, cookieOpts());
    return { session: s, accessToken: signAccessToken(user, app) };
  }

  // counted per network address AND account: a whole office behind one address does not lock each other out (accounts also lock after repeated wrong passwords)
  const limiter = rateLimit({ windowMs: 15 * 60_000, limit: env.NODE_ENV === 'test' ? 1000 : 20,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}|${String(req.body?.identifier ?? req.body?.token ?? '').trim().toLowerCase().slice(0, 190)}`, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: { code: 'RATE_LIMITED', message: 'Too many login attempts. Please wait a few minutes.' } } });

  r.post('/login', limiter, async (req, res) => {
    checkOrigin(req);
    const x = parse(z.object({ identifier: reqStr(190), password: z.string().min(1, 'Required').max(200) }), req.body);
    const id = clean(x.identifier).toLowerCase();
    const user = await prisma.user.findFirst({ where: { OR: [{ email: id }, { username: id }] } });
    const fail = () => unauthorized('Incorrect username/e-mail or password');
    if (!user) { await burnTime(x.password); throw fail(); }
    // A password copied from WhatsApp / e-mail often carries a space or an invisible mark at either end: try it without them too.
    const ok = (await verifyPassword(user.passwordHash, x.password)) || (clean(x.password) !== x.password && clean(x.password) !== '' && await verifyPassword(user.passwordHash, clean(x.password)));
    // Locked: a wrong password gets the SAME answer as an unknown account (no account enumeration); only the right password learns about the lock.
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      if (!ok) throw fail();
      throw unauthorized(`Account temporarily locked after failed attempts. Try again after ${user.lockedUntil.toISOString().slice(11, 16)} UTC.`);
    }
    if (!ok) {
      const n = user.failedLogins + 1;
      await prisma.user.update({ where: { id: user.id }, data: { failedLogins: n >= MAX_FAILED ? 0 : n, lockedUntil: n >= MAX_FAILED ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null } });
      throw fail();
    }
    if (!user.active || user.placeholder) throw unauthorized('This account is not active');
    if (!loginAllowedNow(user.role)) throw forbidden(LOGIN_LIMITED_MESSAGE); // Production, for now: Management only (account kept)
    if (!canSignIn(app, user.role)) throw forbidden(`This account cannot sign in to the ${app === 'CRM' ? 'Marketing CRM' : 'Recruitment ERP'}`);
    await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    const { accessToken } = await issue(req, res, user);
    req.user = user as any; req.appName = app; req.ws = env.DEFAULT_WORKSPACE;
    await audit(req, 'LOGIN', 'users', user.id, `${user.name} signed in to ${app}`);
    res.json({ accessToken, user: await userWithAccess(user) });
  });

  r.post('/refresh', async (req, res) => {
    checkOrigin(req);
    const token = req.cookies?.[cookieName];
    if (!token) throw unauthorized('No session');
    const s = await prisma.refreshSession.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!s || s.app !== app) { res.clearCookie(cookieName, { path: cookiePath }); throw unauthorized('Invalid session'); }
    if (s.revokedAt) {
      // A rotated token was presented again: assume theft and end every session of that family.
      await prisma.refreshSession.updateMany({ where: { family: s.family, revokedAt: null }, data: { revokedAt: new Date() } });
      res.clearCookie(cookieName, { path: cookiePath });
      throw unauthorized('Session ended for security reasons. Please sign in again.');
    }
    if (s.expiresAt < new Date() || !s.user.active || s.user.placeholder || !canSignIn(app, s.user.role)) {
      await prisma.refreshSession.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
      res.clearCookie(cookieName, { path: cookiePath });
      throw unauthorized('Session expired');
    }
    // Claim the old token first (conditional update): of two simultaneous refreshes only one rotates it.
    const claimed = await prisma.refreshSession.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!claimed.count) return res.json({ accessToken: signAccessToken(s.user, app), user: await userWithAccess(s.user) });
    const { session, accessToken } = await issue(req, res, s.user, s.family);
    await prisma.refreshSession.update({ where: { id: s.id }, data: { replacedBy: session.id } });
    res.json({ accessToken, user: await userWithAccess(s.user) });
  });

  r.post('/logout', async (req, res) => {
    checkOrigin(req);
    const token = req.cookies?.[cookieName];
    if (token) await prisma.refreshSession.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
    res.clearCookie(cookieName, { path: cookiePath });
    res.json({ ok: true });
  });

  /** Uses a one-time token that an administrator generated (no e-mail is sent by this system). */
  r.post('/reset-password', limiter, async (req, res) => {
    checkOrigin(req);
    const x = parse(z.object({ token: reqStr(200), newPassword: z.string() }), req.body);
    assertStrong(x.newPassword);
    const t = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256(x.token) }, include: { user: true } });
    if (!t || t.usedAt || t.expiresAt < new Date()) throw badRequest('This reset link is invalid or has expired');
    await prisma.$transaction([
      prisma.user.update({ where: { id: t.userId }, data: { passwordHash: await hashPassword(x.newPassword, t.user.role), mustChangePassword: false, failedLogins: 0, lockedUntil: null } }),
      prisma.passwordResetToken.update({ where: { id: t.id }, data: { usedAt: new Date() } }),
      prisma.refreshSession.updateMany({ where: { userId: t.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await revalidateSockets(); // live-update connections of the old password end too
    res.json({ ok: true });
  });

  // ── signed-in endpoints ──
  const authed = Router();
  authed.use(requireAuth(app));
  authed.get('/me', async (req, res) => {
    const u = await prisma.user.findUnique({ where: { id: req.user.id } });
    res.json({ user: await userWithAccess(u), workspace: req.ws });
  });
  authed.post('/change-password', async (req, res) => {
    const x = parse(z.object({ currentPassword: z.string().min(1, 'Required'), newPassword: z.string() }), req.body);
    assertStrong(x.newPassword);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user.id } });
    if (!(await verifyPassword(u.passwordHash, x.currentPassword))) throw badRequest('Current password is incorrect', { currentPassword: 'Incorrect' });
    if (x.currentPassword === x.newPassword) throw badRequest('Choose a different password', { newPassword: 'Same as current' });
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(x.newPassword, u.role), mustChangePassword: false } });
    // Keep this device signed in; end the others.
    const keep = req.cookies?.[cookieName] ? sha256(req.cookies[cookieName]) : '';
    await prisma.refreshSession.updateMany({ where: { userId: u.id, revokedAt: null, NOT: { tokenHash: keep } }, data: { revokedAt: new Date() } });
    await revalidateSockets(); // this device reconnects with its refreshed token; other devices' live updates end
    await audit(req, 'PASSWORD_CHANGED', 'users', u.id, `${u.name} changed their password`);
    res.json({ ok: true });
  });
  r.use(authed);
  return r;
}
