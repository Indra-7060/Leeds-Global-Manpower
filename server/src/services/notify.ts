import { prisma } from '../db';
import { emitUser } from './sockets';
import type { App, Role } from '../lib/roles';

interface Msg { type: string; title: string; body?: string; link?: string }
export async function notifyUser(userId: number | null | undefined, app: App, m: Msg) {
  if (!userId) return;
  const n = await prisma.notification.create({ data: { userId, app, type: m.type, title: m.title.slice(0, 190), body: m.body ?? null, link: m.link ?? '' } });
  emitUser(userId, 'notification', n);
}
export async function notifyRoles(roles: Role[], app: App, m: Msg, exceptUserId?: number) {
  const users = await prisma.user.findMany({ where: { role: { in: roles }, active: true, placeholder: false }, select: { id: true } });
  for (const u of users) if (u.id !== exceptUserId) await notifyUser(u.id, app, m);
}
