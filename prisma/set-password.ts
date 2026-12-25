/**
 * Administrator password reset for an existing account (the secure recovery mechanism; needs the database connection).
 *   npm run user:password -- md@lgm.local "MyNewPassword123"
 *   NEW_PASSWORD=… npm run user:password -- md --no-forced-change      (the password stays off the command line)
 * Options: --preview (show the target account and database, change nothing) · --expect-db <name> (stop unless connected to
 * that database) · --expect-id <id> (stop unless the account found is that one) · --no-forced-change (no password change
 * asked at the next sign-in).
 * The account is found by username, else e-mail; "md" also finds the single active Managing Director account and, if that
 * account has no username yet, gives it the username "md" (so "md" works on the sign-in page).
 * Same rules as the application (server/src/services/passwords.ts): 10–128 characters with upper-case, lower-case letters and
 * a number; bcrypt cost 12 for md / nitija / staff (the Classic ERP verifies bcrypt), argon2id for the other roles. Clears the
 * lock and failed attempts and ends the account's sessions. Nothing else changes. Never prints the password.
 */
import 'dotenv/config';
import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../src/generated/prisma/client';
import { poolConfig } from '../src/lib/db-config';

const args = process.argv.slice(2);
const flag = (f: string) => { const i = args.indexOf(f); if (i < 0) return false; args.splice(i, 1); return true; };
const value = (f: string) => { const i = args.indexOf(f); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
const noForced = flag('--no-forced-change');
const preview = flag('--preview');
const expectDb = value('--expect-db');
const expectId = value('--expect-id');
const [identifier, argPassword] = args;
const password = argPassword ?? process.env.NEW_PASSWORD ?? '';
if (!identifier || (!preview && !password)) { console.error('Usage: npm run user:password -- <username or e-mail> "<new password>"  (or NEW_PASSWORD=… in the environment)'); process.exit(1); }
const strong = (p: string) => p.length >= 10 && p.length <= 128 && /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p);
if (!preview && !strong(password)) { console.error('Password must be 10–128 characters with upper-case, lower-case letters and a number.'); process.exit(1); }

const LEGACY = ['md', 'nitija', 'staff'];
const hashFor = (p: string, role: string) => (LEGACY.includes(role) ? bcrypt.hash(p, 12) : argon2.hash(p, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 }));
const fail = (m: string) => { console.error(m); process.exit(1); };

const prisma = new PrismaClient({ adapter: new PrismaMariaDb(poolConfig(3)) });

(async () => {
  const db = String((await prisma.$queryRawUnsafe<{ d: string }[]>('SELECT DATABASE() AS d'))[0]?.d ?? '');
  if (expectDb && db !== expectDb) fail(`Connected to database "${db}", not "${expectDb}". Nothing was changed.`);
  const id = identifier.trim();
  let user = await prisma.user.findFirst({ where: id.includes('@') ? { email: id.toLowerCase() } : { username: id } });
  if (!user && id === 'md') {
    const md = await prisma.user.findMany({ where: { role: 'md', active: true, placeholder: false } });
    if (md.length !== 1) fail(`Expected exactly one active Managing Director account, found ${md.length}. Nothing was changed.`);
    user = md[0];
  }
  if (!user) fail('No account with that username or e-mail. Nothing was changed.');
  const u = user!;
  if (id === 'md' && u.role !== 'md') fail(`The account with username "md" has role ${u.role}, not md. Nothing was changed.`);
  if (expectId && String(u.id) !== expectId) fail(`The account found (id ${u.id}) is not the confirmed one (id ${expectId}). Nothing was changed.`);
  const sessions = await prisma.refreshSession.count({ where: { userId: u.id, revokedAt: null } });
  if (preview) {
    console.log(`Database:  ${db}`);
    console.log(`Account:   id ${u.id} · ${u.email} · username ${u.username ?? '(none — will be set to md)'} · role ${u.role} · ${u.active && !u.placeholder ? 'active' : 'NOT active'}`);
    console.log(`Status:    failed attempts ${u.failedLogins} · ${u.lockedUntil && u.lockedUntil > new Date() ? 'locked' : 'not locked'} · open sessions ${sessions}`);
    console.log(`TARGET_ID=${u.id}`);
    await prisma.$disconnect(); return;
  }
  const passwordHash = await hashFor(password, u.role);
  await prisma.$transaction([
    prisma.user.update({ where: { id: u.id }, data: { passwordHash, failedLogins: 0, lockedUntil: null, ...(noForced ? { mustChangePassword: false } : {}), ...(id === 'md' && !u.username ? { username: 'md' } : {}) } }),
    prisma.refreshSession.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  const saved = (await prisma.user.findUnique({ where: { id: u.id }, select: { passwordHash: true, username: true, mustChangePassword: true } }))!;
  const ok = saved.passwordHash.startsWith('$2') ? await bcrypt.compare(password, saved.passwordHash) : await argon2.verify(saved.passwordHash, password);
  if (!ok) fail('The new password did not verify. Run the command again.');
  console.log(`Password updated and verified for ${u.email} (role ${u.role}, username ${saved.username ?? 'none'}); failed attempts cleared; ${sessions} session(s) ended; change at next sign-in: ${saved.mustChangePassword ? 'yes' : 'no'}.`);
  console.log('RESULT=OK');
  await prisma.$disconnect();
})().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
