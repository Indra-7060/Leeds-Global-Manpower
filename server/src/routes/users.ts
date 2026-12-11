import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { requirePerm } from '../lib/auth';
import { MANAGEABLE, ROLE_LABELS, APP_ROLES, type App, type Role } from '../lib/roles';
import { parse, reqStr, optStr, optEmail, optInt, defined } from '../lib/validate';
import { intId } from '../lib/http';
import { badRequest, forbidden, notFound, conflict } from '../lib/errors';
import { hashPassword, assertStrong } from '../services/passwords';
import { randomToken, sha256 } from '../services/tokens';
import { audit } from '../services/audit';
import { revalidateSockets } from '../services/sockets';
import { publicUser } from './auth';

const select = { id: true, name: true, email: true, username: true, role: true, active: true, placeholder: true, executiveNo: true, phone: true, territory: true, notes: true, lastLoginAt: true, createdAt: true, mustChangePassword: true } as const;
const pickerSelect = { id: true, name: true, role: true, active: true, placeholder: true, executiveNo: true } as const;

/** User administration for one website. Each admin can only manage the roles listed in MANAGEABLE. */
export function usersRouter(app: App) {
  const r = Router();
  const perm = app === 'CRM' ? 'crm.users.manage' : 'erp.users.manage';
  const manageable = (role: string) => (MANAGEABLE[app][role as Role] ?? []) as string[];

  // Everyone may list the active colleagues of their website (for assignment pickers); admins also see inactive/placeholder slots.
  // Non-administrators get only what a picker needs – no e-mail, username, phone, notes, sign-in times or password state.
  r.get('/', async (req, res) => {
    const admin = manageable(req.user.role).length > 0;
    const users = await prisma.user.findMany({ where: { role: { in: APP_ROLES[app] }, ...(admin ? {} : { active: true, placeholder: false }) }, select: admin ? select : pickerSelect, orderBy: [{ executiveNo: 'asc' }, { name: 'asc' }] });
    res.json(users.map((u) => ({ ...u, roleLabel: ROLE_LABELS[u.role as Role] ?? u.role, manageable: manageable(req.user.role).includes(u.role) })));
  });
  r.get('/roles', requirePerm(perm), (req, res) => res.json(manageable(req.user.role).map((id) => ({ id, label: ROLE_LABELS[id as Role] }))));

  const body = z.object({
    name: reqStr(120), email: optEmail(), username: optStr(50), role: reqStr(10), phone: optStr(40), territory: optStr(120), notes: optStr(2000),
    executiveNo: optInt(1), active: z.boolean().optional(), placeholder: z.boolean().optional(), password: optStr(128),
  });
  r.post('/', requirePerm(perm), async (req, res) => {
    const x = parse(body, req.body);
    if (!manageable(req.user.role).includes(x.role)) throw forbidden('You cannot create users with this role');
    if (!x.email) throw badRequest('E-mail is required', { email: 'Required' });
    if (x.password) assertStrong(x.password);
    const temp = x.password || `${randomToken().slice(0, 14)}A9`;
    const u = await prisma.user.create({ data: {
      name: x.name, email: x.email.toLowerCase(), username: x.username?.toLowerCase() || null, role: x.role, phone: x.phone ?? '', territory: x.territory ?? '', notes: x.notes ?? null,
      executiveNo: x.executiveNo ?? null, active: x.active ?? !x.placeholder, placeholder: x.placeholder ?? false, passwordHash: await hashPassword(temp, x.role), mustChangePassword: true,
    }, select });
    await audit(req, 'USER_CREATED', 'users', u.id, `User ${u.name} (${u.role}) created`);
    // A generated temporary password is shown ONCE to the administrator, never stored in clear.
    res.status(201).json({ user: u, temporaryPassword: x.password ? undefined : temp });
  });
  r.put('/:id', requirePerm(perm), async (req, res) => {
    const id = intId(req.params.id);
    const cur = await prisma.user.findUnique({ where: { id } });
    if (!cur) throw notFound('User not found');
    if (!manageable(req.user.role).includes(cur.role)) throw forbidden('You cannot edit this user');
    const x = parse(body.partial(), req.body);
    if (x.role && !manageable(req.user.role).includes(x.role)) throw forbidden('You cannot assign this role');
    if (id === req.user.id && x.active === false) throw badRequest('You cannot deactivate yourself');
    const filling = cur.placeholder && x.placeholder === false; // a reserved executive slot is being given to a real person
    const data: any = defined({ name: x.name, email: x.email?.toLowerCase(), username: x.username === undefined ? undefined : x.username?.toLowerCase() || null, role: x.role, phone: x.phone, territory: x.territory, notes: x.notes, executiveNo: x.executiveNo, active: filling ? true : x.active /* a slot given to a real person is always switched on */, placeholder: x.placeholder });
    let temporaryPassword: string | undefined;
    if (x.password) { assertStrong(x.password); data.passwordHash = await hashPassword(x.password, x.role ?? cur.role); data.mustChangePassword = true; }
    else if (filling || (x.role && x.role !== cur.role)) { temporaryPassword = `${randomToken().slice(0, 14)}A9`; data.passwordHash = await hashPassword(temporaryPassword, x.role ?? cur.role); data.mustChangePassword = true; }
    const u = await prisma.user.update({ where: { id }, data, select });
    if (x.active === false || (x.role && x.role !== cur.role) || data.passwordHash) await prisma.refreshSession.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (x.active === false || (x.role && x.role !== cur.role) || data.passwordHash) await revalidateSockets();
    await audit(req, 'USER_UPDATED', 'users', id, `User ${u.name} updated`);
    res.json({ user: u, temporaryPassword });
  });
  /** One-time reset token (valid 24 h) for the administrator to hand over; no e-mail is sent. */
  r.post('/:id/reset-token', requirePerm(perm), async (req, res) => {
    const id = intId(req.params.id);
    const u = await prisma.user.findUnique({ where: { id } });
    if (!u) throw notFound('User not found');
    if (!manageable(req.user.role).includes(u.role)) throw forbidden('You cannot reset this user');
    if (u.placeholder) throw conflict('This is a reserved slot – fill in the executive’s details first');
    const token = randomToken();
    await prisma.$transaction([ // only the newest reset token works: earlier unused ones are retired
      prisma.passwordResetToken.updateMany({ where: { userId: id, usedAt: null }, data: { usedAt: new Date() } }),
      prisma.passwordResetToken.create({ data: { userId: id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 86400_000), createdById: req.user.id } }),
    ]);
    await audit(req, 'PASSWORD_RESET_ISSUED', 'users', id, `Password reset issued for ${u.name}`);
    res.json({ token, expiresInHours: 24 });
  });
  r.get('/me/profile', async (req, res) => res.json(publicUser(await prisma.user.findUnique({ where: { id: req.user.id } }))));
  return r;
}
