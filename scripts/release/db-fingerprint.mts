/**
 * Read-only database fingerprint for the release procedure (documentation/VERCEL_DEPLOYMENT_GUIDE.md, "Release procedure").
 *
 *   npx tsx scripts/release/db-fingerprint.mts snapshot before.json   # before the migration
 *   npx tsx scripts/release/db-fingerprint.mts compare  before.json   # after it: every row and value that existed must be unchanged
 *
 * Uses DATABASE_URL exactly like the app (same TLS handling, src/lib/db-config.ts). Only SELECT statements are run.
 * Prints the target database and host (never the user name or password). The JSON file holds table names, column names,
 * row counts and SHA-256 hashes only — no row data — so it is safe to keep with the release notes.
 * For each table it hashes every row (ordered by primary key) over the columns that existed at snapshot time, so columns
 * added later by a migration are ignored and any change to an existing value, a lost row or an extra row is reported.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../../src/generated/prisma/client';
import { poolConfig } from '../../src/lib/db-config';

type Snap = { database: string; migrations: string[]; tables: Record<string, { cols: string[]; key: string[]; rows: number; sha256: string }> };

const [mode, file] = process.argv.slice(2);
if (!['snapshot', 'compare'].includes(mode ?? '') || !file) { console.error('usage: db-fingerprint.mts snapshot|compare <file.json>'); process.exit(2); }

const cfg = poolConfig(1);
const prisma = new PrismaClient({ adapter: new PrismaMariaDb(cfg) });
const q = <T,>(sql: string, ...args: unknown[]) => prisma.$queryRawUnsafe<T[]>(sql, ...args);
const id = (n: string) => '`' + n.replace(/`/g, '``') + '`';
const value = (_k: string, v: unknown) => typeof v === 'bigint' ? v.toString() : v instanceof Uint8Array ? Buffer.from(v).toString('hex') : v;

async function take(base?: Snap): Promise<Snap> {
  const cols = await q<{ t: string; n: string; k: string }>(
    'SELECT TABLE_NAME t, COLUMN_NAME n, COLUMN_KEY k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME, ORDINAL_POSITION');
  const migrations = (await q<{ m: string }>('SELECT migration_name m FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name')
    .catch(() => [])).map(r => r.m);
  const names = base ? Object.keys(base.tables) : [...new Set(cols.map(c => c.t))].filter(t => t !== '_prisma_migrations');
  const tables: Snap['tables'] = {};
  for (const t of names) {
    const have = cols.filter(c => c.t === t);
    if (!have.length) { tables[t] = { cols: [], key: [], rows: -1, sha256: 'TABLE MISSING' }; continue; }
    const use = base ? base.tables[t].cols : have.map(c => c.n);
    const key = base ? base.tables[t].key : have.filter(c => c.k === 'PRI').map(c => c.n);
    const missing = use.filter(c => !have.some(h => h.n === c));
    if (missing.length) { tables[t] = { cols: use, key, rows: -1, sha256: `COLUMNS MISSING: ${missing.join(', ')}` }; continue; }
    const rows = await q<Record<string, unknown>>(`SELECT ${use.map(id).join(', ')} FROM ${id(t)}${key.length ? ` ORDER BY ${key.map(id).join(', ')}` : ''}`);
    const h = createHash('sha256');
    for (const r of rows) h.update(JSON.stringify(use.map(c => r[c]), value) + '\n');
    tables[t] = { cols: use, key, rows: rows.length, sha256: h.digest('hex') };
  }
  return { database: `${cfg.database} on ${cfg.host}`, migrations, tables };
}

try {
  if (mode === 'snapshot') {
    const s = await take();
    fs.writeFileSync(file, JSON.stringify(s, null, 1));
    const rows = Object.values(s.tables).reduce((a, t) => a + t.rows, 0);
    console.log(`Database: ${s.database}\nApplied migrations: ${s.migrations.length} (${s.migrations.at(-1) ?? 'none'})\nSnapshot: ${Object.keys(s.tables).length} tables, ${rows} rows -> ${file}`);
  } else {
    const before: Snap = JSON.parse(fs.readFileSync(file, 'utf8'));
    const now = await take(before);
    console.log(`Database: ${now.database} (snapshot was taken on ${before.database})\nApplied migrations: ${now.migrations.length} (${now.migrations.at(-1) ?? 'none'})`);
    if (now.database !== before.database) console.log('WARNING: this is not the database the snapshot was taken on.');
    const changed = Object.keys(before.tables).filter(t => before.tables[t].rows !== now.tables[t].rows || before.tables[t].sha256 !== now.tables[t].sha256);
    for (const t of changed) console.log(`CHANGED ${t}: rows ${before.tables[t].rows} -> ${now.tables[t].rows}${now.tables[t].sha256.startsWith('TABLE') || now.tables[t].sha256.startsWith('COLUMNS') ? ` (${now.tables[t].sha256})` : ''}`);
    console.log(changed.length ? `RESULT: ${changed.length} table(s) differ — stop and investigate (the app may simply have been used in between).` : `RESULT: all ${Object.keys(before.tables).length} tables identical (rows and existing values).`);
    process.exitCode = changed.length ? 1 : 0;
  }
} finally { await prisma.$disconnect(); }
