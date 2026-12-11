/**
 * Build step for Vercel PREVIEW deployments only (client demo). Does nothing anywhere else.
 * Creates the separate demo database (src/lib/preview-demo.ts, DEMO_DB) on the server named in DATABASE_URL if it does not
 * exist, applies the migrations to it, and — only while it has no users — adds demo accounts and the fictional sample data.
 * It never connects to the database named in DATABASE_URL, so the production database is never read or changed.
 */
import { execFileSync } from 'node:child_process';
import mariadb from 'mariadb';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../src/generated/prisma/client';
import { DEMO_DB, isPreviewDemo } from '../src/lib/preview-demo';
import { poolConfig } from '../src/lib/db-config';
import { seedDemoWorkspace } from '../src/lib/repo/seed';

// One demo-only password for every demo account (bcrypt; the plain text is kept by the release owner, not in the repository).
const DEMO_HASH = '$2b$12$V.3IAOBW7g/ExPY7nCGIt.YumQiF2PzbFMF/pDlu1Vb0desBKFNim';

async function main() {
  if (!isPreviewDemo()) { console.log('preview-demo-db: not a Vercel preview — skipped'); return; }
  if (!process.env.DATABASE_URL) { console.warn('preview-demo-db: DATABASE_URL is not set for Preview — demo database not prepared'); return; }
  const cfg = poolConfig(1);
  if (cfg.database !== DEMO_DB) throw new Error('preview-demo-db: refusing — not the demo database');
  const { database: _db, connectionLimit: _l, acquireTimeout: _a, minimumIdle: _m, ...conn } = cfg;
  const c = await mariadb.createConnection(conn);
  try { await c.query(`CREATE DATABASE IF NOT EXISTS \`${DEMO_DB}\``); } finally { await c.end(); }

  const url = new URL(process.env.DATABASE_URL); url.pathname = '/' + DEMO_DB;
  execFileSync('npx', ['prisma', 'migrate', 'deploy'], { stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, DATABASE_URL: url.toString(), CHECKPOINT_DISABLE: '1' } });
  console.log(`preview-demo-db: migrations applied to ${DEMO_DB}`);

  const prisma = new PrismaClient({ adapter: new PrismaMariaDb(poolConfig(3)) });
  try {
    if (await prisma.user.count()) { console.log('preview-demo-db: demo data already present — kept'); return; }
    const users: { username: string; name: string; role: string; executiveNo?: number; placeholder?: boolean }[] = [
      { username: 'md', name: 'Managing Director (demo)', role: 'md' },
      { username: 'nitija', name: 'Nitija – Admin Manager (demo)', role: 'nitija' },
      { username: 'staff', name: 'Operations Staff (demo)', role: 'staff' },
      { username: 'crm.admin', name: 'Marketing Admin (demo)', role: 'mkt_admin' },
      { username: 'erp.admin', name: 'Recruitment Admin (demo)', role: 'rec_admin' },
      { username: 'erp.team', name: 'Recruitment Team (demo)', role: 'rec_team' },
      ...Array.from({ length: 10 }, (_, i) => ({ username: `exec${i + 1}`, name: `Marketing Executive ${i + 1}`, role: 'mkt_exec', executiveNo: i + 1, placeholder: i >= 5 })),
    ];
    for (const u of users) await prisma.user.create({ data: {
      username: u.username, email: `${u.username}@lgm.local`, name: u.name, role: u.role, executiveNo: u.executiveNo ?? null,
      placeholder: !!u.placeholder, active: !u.placeholder, passwordHash: DEMO_HASH, mustChangePassword: false,
      notes: u.placeholder ? 'Placeholder – details will be shared by the client' : null,
    } });
    const n = await seedDemoWorkspace(prisma);
    console.log(`preview-demo-db: ${users.length} demo accounts; sample data: ${n.clients} clients, ${n.orders} orders, ${n.candidates} candidates`);
  } finally { await prisma.$disconnect(); }
}
main().catch((e) => { console.error('preview-demo-db failed:', e?.message ?? e); process.exit(1); });
