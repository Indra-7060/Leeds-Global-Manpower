import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { prisma } from '../db';
import { passwordVersion, verifyAccessToken, type AccessClaims } from './tokens';
import { APP_ROLES, type App } from '../lib/roles';
import { corsOrigins } from '../env';

let io: Server | null = null;
let sweep: ReturnType<typeof setInterval> | null = null;
/** How often open connections are re-checked against the account (active, role, password unchanged). */
export const SOCKET_RECHECK_MS = 60_000;

type AccountState = { active: boolean; placeholder: boolean; role: string; passwordHash: string } | null;
/** Same account checks as requireAuth (lib/auth.ts): the account still exists, is active, is not a placeholder, has the token's role and its password has not changed since the token was issued. */
const accountOk = (u: AccountState, c: Pick<AccessClaims, 'role' | 'pv'>, app: App) =>
  !!u && u.active && !u.placeholder && u.role === c.role && APP_ROLES[app].includes(u.role as any) && !!c.pv && c.pv === passwordVersion(u.passwordHash);
const ACCOUNT = { active: true, placeholder: true, role: true, passwordHash: true } as const;

/**
 * Disconnects every open connection whose account no longer passes accountOk — after a password change or reset, a deactivation or a
 * role change in any of the three apps. Runs every SOCKET_RECHECK_MS and right after such a change made in this API.
 */
export async function revalidateSockets() {
  if (!io) return 0;
  const sockets = await io.fetchSockets();
  if (!sockets.length) return 0;
  const ids = [...new Set(sockets.map((s) => Number(s.data.user?.sub)).filter(Number.isInteger))];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, ...ACCOUNT } })).map((u) => [u.id, u]));
  let ended = 0;
  for (const s of sockets) if (!accountOk(users.get(Number(s.data.user?.sub)) ?? null, s.data.user ?? {}, s.data.app)) { s.disconnect(true); ended++; }
  return ended;
}

/** Socket.IO only signals "something changed"; the websites then re-read the data over REST (which enforces permissions). */
export function initSockets(http: HttpServer) {
  io = new Server(http, { cors: { origin: corsOrigins, credentials: true }, path: '/socket.io' });
  io.use(async (socket, next) => {
    try {
      const { token, app } = (socket.handshake.auth || {}) as { token?: string; app?: App };
      if (app !== 'CRM' && app !== 'ERP') return next(new Error('forbidden'));
      const c = verifyAccessToken(token, app);
      if (!APP_ROLES[app].includes(c.role as any)) return next(new Error('forbidden'));
      const u = await prisma.user.findUnique({ where: { id: c.sub }, select: ACCOUNT });
      if (!accountOk(u, c, app)) return next(new Error('unauthorized'));
      socket.data.user = c; socket.data.app = app;
      next();
    } catch { next(new Error('unauthorized')); }
  });
  sweep = setInterval(() => { revalidateSockets().catch(() => {}); }, SOCKET_RECHECK_MS);
  sweep.unref();
  io.on('connection', (socket) => {
    socket.join(`app:${socket.data.app}`);
    socket.join(`user:${socket.data.user.sub}`);
  });
  return io;
}
export const emitApp = (app: App, event: string, payload: object = {}) => { io?.to(`app:${app}`).emit(event, payload); };
export const emitUser = (userId: number, event: string, payload: object = {}) => { io?.to(`user:${userId}`).emit(event, payload); };
export const closeSockets = () => new Promise<void>((r) => { if (sweep) clearInterval(sweep); sweep = null; return io ? io.close(() => { io = null; r(); }) : r(); });
