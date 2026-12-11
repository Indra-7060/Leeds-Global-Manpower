import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { app, makeUser, login, PASSWORD } from './helpers';
import { prisma } from '../src/db';
import { initSockets, emitApp, closeSockets, revalidateSockets } from '../src/services/sockets';

let server: http.Server; let url = '';
beforeAll(async () => {
  server = http.createServer(app); initSockets(server);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await closeSockets(); await new Promise((r) => server.close(r)); });

const open = (auth: Record<string, unknown>) => new Promise<{ socket: Socket; error?: string }>((resolve) => {
  const socket = connect(url, { path: '/socket.io', auth, transports: ['websocket'], reconnection: false });
  socket.on('connect', () => resolve({ socket }));
  socket.on('connect_error', (e) => { socket.close(); resolve({ socket, error: e.message }); });
});

describe('realtime (Socket.IO)', () => {
  it('rejects connections without a valid access token', async () => {
    expect((await open({ app: 'CRM' })).error).toBe('unauthorized');
    expect((await open({ app: 'CRM', token: 'not-a-jwt' })).error).toBe('unauthorized');
  });
  it('does not accept a CRM token for the ERP channel', async () => {
    const s = await login('crm', (await makeUser('mkt_exec')).username!);
    expect((await open({ app: 'ERP', token: s.token })).error).toBe('unauthorized');
  });
  it('delivers change events to the signed-in website only', async () => {
    const s = await login('crm', (await makeUser('mkt_exec')).username!);
    const { socket, error } = await open({ app: 'CRM', token: s.token });
    expect(error).toBeUndefined();
    const got = new Promise((r) => socket.once('visit:changed', r));
    emitApp('ERP', 'visit:changed', { id: -1 }); // other website: must not arrive
    emitApp('CRM', 'visit:changed', { id: 42 });
    expect(await got).toEqual({ id: 42 });
    socket.close();
  });
});

describe('live-update connections end when the account changes', () => {
  const closed = (socket: Socket) => new Promise<string>((r) => socket.once('disconnect', (reason) => r(reason)));
  it('a password change (here: as the Next.js app does it, directly in the database) ends open connections at the next re-check', async () => {
    const u = await makeUser('nitija'); const s = await login('erp', u.username!);
    const { socket, error } = await open({ app: 'ERP', token: s.token });
    expect(error).toBeUndefined();
    const gone = closed(socket);
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: '$2b$10$' + 'y'.repeat(53) } });
    expect(await revalidateSockets()).toBeGreaterThanOrEqual(1);
    expect(await gone).toBe('io server disconnect');
    expect((await open({ app: 'ERP', token: s.token })).error).toBe('unauthorized'); // the old token cannot reconnect
  });
  it('deactivation through the API ends the connection at once', async () => {
    const md = await login('erp', (await makeUser('md')).username!);
    const u = await makeUser('rec_team'); const s = await login('erp', u.username!);
    const { socket } = await open({ app: 'ERP', token: s.token });
    const gone = closed(socket);
    expect((await md.put(`/users/${u.id}`, { active: false })).status).toBe(200);
    expect(await gone).toBe('io server disconnect');
  });
  it('the device that changed its own password keeps working after it refreshes', async () => {
    const u = await makeUser('mkt_exec'); const s = await login('crm', u.username!);
    const { socket } = await open({ app: 'CRM', token: s.token });
    const gone = closed(socket);
    expect((await s.post('/auth/change-password', { currentPassword: PASSWORD, newPassword: 'Fresh-Password-789' })).status).toBe(200);
    await gone;
    const fresh = await s.agent.post('/api/crm/auth/refresh');
    const again = await open({ app: 'CRM', token: fresh.body.accessToken });
    expect(again.error).toBeUndefined();
    again.socket.close();
  });
});
