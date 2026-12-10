import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { verifyAccessToken } from './tokens';
import { APP_ROLES, type App } from '../lib/roles';
import { corsOrigins } from '../env';

let io: Server | null = null;

/** Socket.IO only signals "something changed"; the websites then re-read the data over REST (which enforces permissions). */
export function initSockets(http: HttpServer) {
  io = new Server(http, { cors: { origin: corsOrigins, credentials: true }, path: '/socket.io' });
  io.use((socket, next) => {
    try {
      const { token, app } = (socket.handshake.auth || {}) as { token?: string; app?: App };
      if (app !== 'CRM' && app !== 'ERP') return next(new Error('forbidden'));
      const c = verifyAccessToken(token, app);
      if (!APP_ROLES[app].includes(c.role as any)) return next(new Error('forbidden'));
      socket.data.user = c; socket.data.app = app;
      next();
    } catch { next(new Error('unauthorized')); }
  });
  io.on('connection', (socket) => {
    socket.join(`app:${socket.data.app}`);
    socket.join(`user:${socket.data.user.sub}`);
  });
  return io;
}
export const emitApp = (app: App, event: string, payload: object = {}) => { io?.to(`app:${app}`).emit(event, payload); };
export const emitUser = (userId: number, event: string, payload: object = {}) => { io?.to(`user:${userId}`).emit(event, payload); };
export const closeSockets = () => new Promise<void>((r) => (io ? io.close(() => r()) : r()));
