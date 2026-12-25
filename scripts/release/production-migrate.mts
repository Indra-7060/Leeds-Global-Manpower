/**
 * Build step for the Vercel PRODUCTION deployment only. Does nothing anywhere else.
 *
 * Applies database migrations that the release owner has APPROVED by name (list below) and proves that no existing
 * row or value changed:
 *   1. nothing pending                      → skip (every later production build takes this path);
 *   2. a pending migration is not approved  → stop the build (the running site and the database stay as they are);
 *   3. read-only fingerprint (scripts/release/db-fingerprint.mts) → `prisma migrate deploy` → fingerprint compare;
 *      any difference stops the build, so the new code is not released on a database that is not exactly as expected.
 * The approved migrations only add tables, columns and indexes; the previous release runs unchanged on the migrated
 * database, so a failed build needs no database rollback. To release a new migration, add its folder name here in a
 * reviewed commit after a backup (documentation/PRODUCTION_DEPLOYMENT_RUNBOOK.md).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mariadb from 'mariadb';
import { poolConfig } from '../../src/lib/db-config';
import { backupProduction } from './prod-backup.mjs';
import { MANAGEMENT_LOGIN_ROLES } from '../../src/lib/login-scope';

// Approved by the release owner on 2026-12-15 (TiDB branch backup "pre-release-backup-20261215" + export taken first).
const APPROVED = new Set([
  '20261210000000_crm_erp_shared_backend',
  '20261211000000_legacy_imports',
  '20261212000000_manual_archive_cancel',
  '20261213000000_v4_modules_additive',
  // Approved by the release owner on 2026-12-24 (V6.14 production release): one new table (v6_records), nothing existing changes.
  // A full backup is taken in this build right before it (prod-backup.mts).
  '20261223000000_v6_registers_additive',
]);

const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: 'inherit', env: { ...process.env, CHECKPOINT_DISABLE: '1' } });

async function main() {
  if (process.env.VERCEL_ENV !== 'production') { console.log('production-migrate: not a Vercel production build — skipped'); return; }
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set for Production');

  const inRepo = fs.readdirSync('prisma/migrations', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const c = await mariadb.createConnection(poolConfig(1));
  let applied: string[];
  try {
    const rows: { m: string; ok: number }[] = await c.query('SELECT migration_name m, (finished_at IS NOT NULL AND rolled_back_at IS NULL) ok FROM _prisma_migrations');
    const failed = rows.filter((r) => !Number(r.ok)).map((r) => r.m);
    if (failed.length) throw new Error(`unfinished migration(s) recorded in the database: ${failed.join(', ')} — stop and investigate`);
    applied = rows.map((r) => r.m);
    // Sign-in is limited to Management on Production (src/lib/login-scope.ts): refuse to release without a usable Management account.
    const roles: { role: string; n: bigint; usable: bigint | null }[] = await c.query('SELECT role, COUNT(*) n, SUM(active = 1 AND placeholder = 0) usable FROM users GROUP BY role ORDER BY role');
    console.log(`production-migrate: accounts by role (kept unchanged): ${roles.map((r) => `${r.role}=${r.n} (usable ${Number(r.usable ?? 0)})`).join(', ')}`);
    const mgmt = roles.filter((r) => MANAGEMENT_LOGIN_ROLES.includes(r.role)).reduce((t, r) => t + Number(r.usable ?? 0), 0);
    if (!mgmt) throw new Error('no active Management account — sign-in would be impossible; stop and investigate');
  } finally { await c.end(); }

  const pending = inRepo.filter((m) => !applied.includes(m));
  if (!pending.length) { console.log(`production-migrate: database is up to date (${applied.length} migrations) — nothing to do`); return; }
  const notApproved = pending.filter((m) => !APPROVED.has(m));
  if (notApproved.length) throw new Error(`migration(s) not approved for Production: ${notApproved.join(', ')}`);

  console.log(`production-migrate: applying ${pending.length} approved migration(s): ${pending.join(', ')}`);
  const snap = path.join(os.tmpdir(), 'lgm-before-migration.json');
  run('npx', ['tsx', 'scripts/release/db-fingerprint.mts', 'snapshot', snap]);
  await backupProduction('before-' + pending[pending.length - 1]); // full private backup, verified, before anything changes
  run('npx', ['prisma', 'migrate', 'deploy']);
  run('npx', ['tsx', 'scripts/release/db-fingerprint.mts', 'compare', snap]); // exits 1 if any existing row or value differs
  console.log('production-migrate: done — existing data verified unchanged');
}
main().catch((e) => { console.error('production-migrate failed:', e?.message ?? e); process.exit(1); });
