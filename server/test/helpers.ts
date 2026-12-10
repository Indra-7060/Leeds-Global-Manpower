import crypto from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db';
import { hashPassword } from '../src/services/passwords';

export const app = createApp();
export const PASSWORD = 'Test-Password-123';
export const uid = () => crypto.randomBytes(4).toString('hex');

export async function makeUser(role: string, extra: Record<string, unknown> = {}) {
  const id = uid();
  return prisma.user.create({ data: { email: `${role}-${id}@test.local`, username: `${role}-${id}`, name: `${role} ${id}`, role, passwordHash: await hashPassword(PASSWORD, role), ...extra } });
}
export async function login(appName: 'crm' | 'erp', identifier: string, password = PASSWORD) {
  const agent = request.agent(app);
  const res = await agent.post(`/api/${appName}/auth/login`).send({ identifier, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  const token = res.body.accessToken as string;
  const call = (method: 'get' | 'post' | 'put' | 'delete', url: string, body?: unknown, headers: Record<string, string> = {}) => {
    let r = (agent as any)[method](`/api/${appName}${url}`).set('Authorization', `Bearer ${token}`);
    for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
    return body === undefined ? r : r.send(body);
  };
  return { agent, token, user: res.body.user, get: (u: string, h?: any) => call('get', u, undefined, h), post: (u: string, b?: any, h?: any) => call('post', u, b ?? {}, h), put: (u: string, b?: any) => call('put', u, b ?? {}), del: (u: string, b?: any) => call('delete', u, b) };
}
