/// <reference path="./types.d.ts" />
import '../../src/lib/preview-demo'; // Vercel previews: demo database + demo-only secrets (must run first)
import http from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Runs the CRM/ERP Express API inside the Next.js app (Vercel Functions) instead of as a separate long-running server.
 *
 * The unchanged Express app is started once per function instance on a private loopback port, and each request that reaches
 * the Next.js routes /api/crm/* and /api/erp/* is forwarded to it. All business logic, permissions, validation, cookies and
 * rate limits stay in Express. What a long-running server did on timers is replaced here:
 *   • the follow-up reminder job runs on incoming requests (at most every REMINDER_INTERVAL_SECONDS) and from a daily cron;
 *   • live updates use polling in the websites (Vercel Functions cannot hold WebSocket connections);
 *   • account changes are already re-checked on every request by requireAuth.
 */
process.env.LGM_API_EMBEDDED = '1';
// Requests arrive from the platform proxy via loopback: trust exactly that one hop, so per-IP login limits see the real client.
process.env.TRUST_PROXY ||= '1';

let origin: Promise<string> | null = null;
async function start() {
  const [{ createApp }, { checkSharedConfig }] = await Promise.all([import('./app'), import('./services/configCheck')]);
  if (!(await checkSharedConfig())) throw new Error('CRM/ERP API configuration check failed (see the function log)');
  const server = http.createServer(createApp());
  server.keepAliveTimeout = 65_000;
  await new Promise<void>((ok, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', ok); });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const api = () => (origin ??= start().catch((e) => { origin = null; throw e; }));

/** Headers that describe the hop, not the request; recomputed by fetch / the platform. */
const HOP = ['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'expect', 'te', 'trailer', 'proxy-connection'];

/** Forwards one request to the embedded Express app and returns its response (streamed). */
export async function forward(req: Request): Promise<Response> {
  let base: string;
  try { base = await api(); } catch (e) {
    console.error('CRM/ERP API not started:', (e as Error).message); // details (names only, never values) are in the function log
    return Response.json({ error: { code: 'NOT_CONFIGURED', message: 'The CRM/ERP service is not available right now. Please contact the administrator.' } }, { status: 503 });
  }
  const url = new URL(req.url);
  const headers = new Headers(req.headers);
  for (const h of HOP) headers.delete(h);
  // Express (TRUST_PROXY=1) reads the client address from X-Forwarded-For; Vercel sets it to the real client address.
  if (!headers.has('x-forwarded-proto')) headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const r = await fetch(base + url.pathname + url.search, {
    method: req.method, headers, body: hasBody ? req.body : undefined, redirect: 'manual',
    duplex: 'half', // Node fetch needs this for a streamed request body
  } as RequestInit & { duplex: 'half' });
  const out = new Headers(r.headers);
  for (const h of ['connection', 'keep-alive', 'transfer-encoding']) out.delete(h);
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: out });
}

let lastReminderRun = 0;
/** Runs the reminder job if it has not run on this instance within REMINDER_INTERVAL_SECONDS. Safe to run concurrently (rows are claimed). */
export async function remindersIfDue(now = Date.now()) {
  const { env } = await import('./env');
  if (now - lastReminderRun < env.REMINDER_INTERVAL_SECONDS * 1000) return 0;
  lastReminderRun = now;
  const { runReminders } = await import('./services/reminders');
  return runReminders(new Date(now));
}

/** Daily maintenance (Vercel cron): reminders that nobody's activity triggered, and abandoned temporary uploads. */
export async function dailyJobs() {
  const [{ runReminders }, { sweepIncoming }] = await Promise.all([import('./services/reminders'), import('./services/blobUploads')]);
  const reminders = await runReminders();
  const removedUploads = await sweepIncoming();
  return { reminders, removedUploads };
}
