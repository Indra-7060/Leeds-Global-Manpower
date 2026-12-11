/**
 * Vercel PREVIEW deployments = client demo. Never the production database.
 *
 * Database server for previews: DEMO_DATABASE_URL (Preview-scoped variable), else DATABASE_URL.
 * When VERCEL_ENV is "preview" every database connection (Next.js app, CRM/ERP API, build scripts) goes to the separate
 * demo database DEMO_DB on the same server, whatever database DATABASE_URL names — so a preview can never read or write
 * the production database. The demo database is created, migrated and filled with fictional sample data at build time
 * (scripts/preview-demo-db.mts). Missing app secrets are derived for the demo only, so a preview needs no extra settings.
 * Production (VERCEL_ENV "production") and local development are unaffected.
 * No 'server-only' import on purpose: the build scripts use it too.
 */
import { createHmac } from 'node:crypto';

export const DEMO_DB = 'lgm_demo';
export const isPreviewDemo = () => process.env.VERCEL_ENV === 'preview';

let applied = false;
export function applyPreviewDemoEnv() {
  if (applied || !isPreviewDemo()) return;
  applied = true;
  // Previews take their database server from DEMO_DATABASE_URL (Vercel allows only one DATABASE_URL, kept for Production);
  // the database name in it is ignored — the connection always goes to DEMO_DB (src/lib/db-config.ts).
  if (process.env.DEMO_DATABASE_URL) process.env.DATABASE_URL = process.env.DEMO_DATABASE_URL;
  const seed = process.env.DATABASE_URL;
  if (!seed) return; // nothing to derive from; the normal "not configured" errors appear
  const derive = (name: string) => createHmac('sha256', seed).update(`lgm-preview-demo:${name}`).digest();
  const env = process.env;
  env.JWT_ACCESS_SECRET ||= derive('jwt').toString('base64url');
  env.CRON_SECRET ||= derive('cron').toString('base64url');
  env.SESSION_SECRET ||= derive('session').toString('base64url');
  env.DATA_KEY ||= derive('data').toString('base64'); // 32 bytes
  env.STORAGE_DRIVER ||= 'db';
  if (!env.UPLOAD_DRIVER && env.BLOB_READ_WRITE_TOKEN) env.UPLOAD_DRIVER = 'blob';
  env.DEFAULT_WORKSPACE = 'demo';
}
applyPreviewDemoEnv();
