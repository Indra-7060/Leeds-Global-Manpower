import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as connect, type Socket } from 'socket.io-client';
import { app, makeUser, login } from './helpers';
import { initSockets, emitApp, closeSockets } from '../src/services/sockets';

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
