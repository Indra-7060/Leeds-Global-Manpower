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
  if (!process.env.DATABASE_URL) { throw new Error('set DEMO_DATABASE_URL (Preview environment) — the demo database server'); }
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
    // V6.14 role mapping (approved): Domestic and Finance demo accounts, added once to an existing demo database; every other
    // account, password and record is kept as it is.
    const v6Accounts = [{ username: 'domestic', name: 'Domestic Team (demo)', role: 'dom_team' }, { username: 'finance', name: 'Finance Team (demo)', role: 'fin_team' }];
    const addV6Accounts = async () => {
      for (const u of v6Accounts) {
        if (await prisma.user.findFirst({ where: { OR: [{ username: u.username }, { email: `${u.username}@lgm.local` }] }, select: { id: true } })) continue;
        await prisma.user.create({ data: { username: u.username, email: `${u.username}@lgm.local`, name: u.name, role: u.role, passwordHash: DEMO_HASH, mustChangePassword: false, active: true } });
        console.log(`preview-demo-db: demo account ${u.username} added`);
      }
    };
    // Professional Recruitment: ten dummy recruiter profiles (Employees, no sign-in accounts) in each V6 workspace of the demo
    // database — five Active, five Inactive placeholders. Added once by name; existing profiles and their edits are kept.
    const addDemoRecruiters = async () => {
      const names = ['Ahmed Khan', 'Rahul Sharma', 'Mohammed Ali', 'Priya Nair', 'John Mathew', 'Recruiter 06', 'Recruiter 07', 'Recruiter 08', 'Recruiter 09', 'Recruiter 10'];
      const spaces = (await prisma.v6Record.findMany({ where: { register: '__seed' }, select: { workspace: true } })).map((x) => x.workspace);
      for (const ws of [...new Set(spaces)]) {
        const have = new Set((await prisma.v6Record.findMany({ where: { workspace: ws, register: 'Employees' }, select: { data: true } })).map((x) => String((x.data as Record<string, unknown>)?.Employee ?? '').toLowerCase()));
        const add = names.map((n, i) => ({ n: `${n} (Dummy)`, active: i < 5 })).filter((x) => !have.has(x.n.toLowerCase()));
        if (!add.length) continue;
        await prisma.v6Record.createMany({ data: add.map((x) => ({ workspace: ws, register: 'Employees', data: { Employee: x.n, Department: 'Professional Recruitment', Role: 'Recruiter', Category: 'Professional Recruiter', Mobile: '', Email: '', Assignment: x.active ? 'Local requirements' : 'Future placeholder', Status: x.active ? 'Active' : 'Inactive', Documents: '' } })) });
        console.log(`preview-demo-db: ${add.length} dummy recruiter profile(s) added to the ${ws} workspace`);
      }
    };
    if (await prisma.user.count()) { await addV6Accounts(); await addDemoRecruiters(); console.log('preview-demo-db: demo data already present — kept'); return; }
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
    await addV6Accounts();
    await addDemoRecruiters();
    const n = await seedDemoWorkspace(prisma);
    console.log(`preview-demo-db: ${users.length} demo accounts; sample data: ${n.clients} clients, ${n.orders} orders, ${n.candidates} candidates`);
  } finally { await prisma.$disconnect(); }
}
main().catch((e) => { console.error('preview-demo-db failed:', e?.message ?? e); process.exit(1); });
