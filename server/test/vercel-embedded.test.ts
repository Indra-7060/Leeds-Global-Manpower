import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { app, makeUser, login, PASSWORD } from './helpers';
import { forward, remindersIfDue } from '../src/embedded';
import { ownIncoming, incomingPrefix, blobRefs } from '../src/services/blobUploads';
import { blobPathname } from '../src/services/storage';
import { env } from '../src/env';

describe('Vercel: API embedded in the Next.js app', () => {
  it('forwards requests to the Express app (status, JSON body, headers)', async () => {
    const r = await forward(new Request('https://lgm.example/api/crm/auth/refresh', { method: 'POST' }));
    expect(r.status).toBe(401);
    expect(((await r.json()) as any).error).toBeTruthy();
    const nf = await forward(new Request('https://lgm.example/api/erp/does-not-exist'));
    expect([401, 404]).toContain(nf.status);
  });

  it('forwards a JSON body and returns the Set-Cookie of a successful sign-in', async () => {
    const u = await makeUser('mkt_exec');
    const r = await forward(new Request('https://lgm.example/api/crm/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' }, body: JSON.stringify({ identifier: u.email, password: PASSWORD }),
    }));
    expect(r.status).toBe(200);
    expect(((await r.json()) as any).accessToken).toBeTruthy();
    expect(r.headers.get('set-cookie')).toMatch(/lg_rt_crm=.*Path=\/api\/crm\/auth.*HttpOnly.*SameSite=Strict/i);
  });

  it('runs the reminder job at most once per interval on an instance', async () => {
    const t = Date.now() + 10 * 86_400_000;
    expect(typeof (await remindersIfDue(t))).toBe('number');
    expect(await remindersIfDue(t + 1000)).toBe(0); // within the interval: skipped
  });
});

describe('Vercel Blob uploads', () => {
  it('accepts only the signed-in user’s own temporary folder', () => {
    expect(ownIncoming(`${incomingPrefix(7)}a.pdf`, 7)).toBe(true);
    expect(ownIncoming(`${incomingPrefix(8)}a.pdf`, 7)).toBe(false);
    expect(ownIncoming(`${incomingPrefix(7)}../8/a.pdf`, 7)).toBe(false);
    expect(ownIncoming('uploads/2026/01/x.pdf', 7)).toBe(false);
    expect(ownIncoming(42, 7)).toBe(false);
  });

  it('maps only generated storage keys to blob paths', () => {
    expect(blobPathname('2026/12/0f8fad5b-d9cb-469f-a165-70867728950e.pdf')).toBe('uploads/2026/12/0f8fad5b-d9cb-469f-a165-70867728950e.pdf');
    expect(() => blobPathname('../secrets')).toThrow();
    expect(() => blobPathname('2026/12/x/../../y')).toThrow();
  });

  it('token route is signed-in only, and off when uploads go through the request body', async () => {
    expect(env.UPLOAD_DRIVER).toBe('disk');
    expect((await request(app).post('/api/erp/uploads/blob-token').send({})).status).toBe(401);
    const s = await login('erp', (await makeUser('rec_team')).email);
    expect((await s.post('/uploads/blob-token', {})).status).toBe(404);
  });

  it('refuses blob references when the blob driver is off', async () => {
    let err: any; const req: any = { body: { __blob: JSON.stringify({ field: 'file', pathname: 'incoming/1/a.pdf', name: 'a.pdf' }) }, user: { id: 1 } };
    await blobRefs('file', 1, 'single')(req, {} as any, (e?: unknown) => { err = e; });
    expect(err?.status).toBe(400);
    expect(req.body.__blob).toBeUndefined();
  });

  it('leaves normal multipart uploads untouched', async () => {
    let called = false; const req: any = { body: { note: 'x' }, user: { id: 1 } };
    await blobRefs('file', 1, 'single')(req, {} as any, (e?: unknown) => { called = !e; });
    expect(called).toBe(true);
    expect(req.file).toBeUndefined();
  });
});
