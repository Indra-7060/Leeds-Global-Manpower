/**
 * Shared API client of the CRM / ERP websites (apps/shared/api.js): a refused refresh cookie ends the session, but a busy
 * server (429), a server error or a dropped connection must not sign the user out (found in release testing 2026-12-11:
 * a 429 from the per-IP limit sent a signed-in executive to the login page and lost the open form).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi, isSessionEnded, REFRESH_RETRIES } from '../apps/shared/api.js';

const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let saved: number[];

beforeEach(() => {
  saved = [...REFRESH_RETRIES];
  REFRESH_RETRIES.splice(0, REFRESH_RETRIES.length, 0, 0, 0); // no real waiting in tests; same number of retries
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
});
afterEach(() => { REFRESH_RETRIES.splice(0, REFRESH_RETRIES.length, ...saved); vi.unstubAllGlobals(); });

/** fetch mock answering /auth/refresh from a queue and every other path from another. */
function mockFetch(refreshAnswers: Array<Response | Error>, otherAnswers: Response[]) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    const next = url.endsWith('/auth/refresh') ? refreshAnswers.shift() : otherAnswers.shift();
    if (!next) throw new Error(`unexpected request ${url}`);
    if (next instanceof Error) throw next;
    return next;
  }));
  return calls;
}

describe('shared API client — session refresh', () => {
  it('only 401 / 403 count as an ended session', () => {
    expect(isSessionEnded({ status: 401 })).toBe(true);
    expect(isSessionEnded({ status: 403 })).toBe(true);
    for (const status of [0, 429, 500, 502, 503]) expect(isSessionEnded({ status })).toBe(false);
  });

  it('retries a 429 refresh and then succeeds', async () => {
    const calls = mockFetch([json(429), json(200, { accessToken: 'T2', user: { id: 1 } })], []);
    const api = createApi('CRM', '');
    const b = await api.refresh();
    expect(b.user.id).toBe(1);
    expect(api.token).toBe('T2');
    expect(calls.filter((u) => u.endsWith('/auth/refresh'))).toHaveLength(2);
  });

  it('a request whose refresh stays rate-limited fails with 429 and keeps the user signed in', async () => {
    mockFetch([json(429), json(429), json(429), json(429, { error: { message: 'Too many requests' } })], [json(401)]);
    const api = createApi('CRM', '');
    api.setToken('OLD');
    const cleared = vi.fn();
    api.onToken((t: string | null) => { if (!t) cleared(); });
    await expect(api.get('/follow-ups')).rejects.toMatchObject({ status: 429 });
    expect(cleared).not.toHaveBeenCalled();
    expect(api.token).toBe('OLD');
  });

  it('a dropped connection during refresh is reported, not treated as a sign-out', async () => {
    mockFetch([new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), new TypeError('Failed to fetch'), new TypeError('Failed to fetch')], [json(401)]);
    const api = createApi('ERP', '');
    api.setToken('OLD');
    await expect(api.get('/orders')).rejects.toMatchObject({ status: 0 });
    expect(api.token).toBe('OLD');
  });

  it('a refused refresh cookie ends the session', async () => {
    mockFetch([json(401, { error: { message: 'Session expired' } })], [json(401)]);
    const api = createApi('ERP', '');
    api.setToken('OLD');
    await expect(api.get('/orders')).rejects.toMatchObject({ status: 401, message: 'Your session has ended. Please sign in again.' });
    expect(api.token).toBeNull();
  });

  it('a successful refresh retries the original request once', async () => {
    const calls = mockFetch([json(200, { accessToken: 'NEW' })], [json(401), json(200, { items: [] })]);
    const api = createApi('ERP', '');
    await expect(api.get('/orders')).resolves.toEqual({ items: [] });
    expect(api.token).toBe('NEW');
    expect(calls).toHaveLength(3);
  });
});
