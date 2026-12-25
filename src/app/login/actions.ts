'use server';
import bcrypt from 'bcryptjs';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/db';
import { createSession, destroySession } from '@/lib/auth/session';
import { C, type RoleId } from '@/lib/config';
import { afterFailure, createRateLimiter, isLocked } from '@/lib/auth/login-guard';
import { LOGIN_LIMITED_MESSAGE, loginAllowedNow } from '@/lib/login-scope';

export interface LoginState { error?: string }

// A fixed dummy hash so unknown e-mails cost the same time as wrong passwords (no account-existence leak).
const DUMMY = '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.zqF5lH0b9Qw1yZ8rGJ2cWkq0KZ6a';

const limiter = createRateLimiter();
const WRONG = 'E-mail or password is incorrect.';

/** Client IP: Vercel sets x-forwarded-for / x-real-ip itself. Locally they can be absent (one shared bucket). */
async function clientIp() {
  const h = await headers();
  return (h.get('x-forwarded-for')?.split(',')[0] || h.get('x-real-ip') || 'local').trim();
}

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');
  if (!email || !password) return { error: 'Enter your e-mail and password.' };
  if (!limiter.hit(await clientIp())) return { error: 'Too many sign-in attempts. Please wait a few minutes.' };
  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY);
  // Locked (by this app, the ERP or the CRM): a wrong password gets the same answer as an unknown account; only the right password learns about the lock.
  if (user && isLocked(user)) {
    if (!ok) return { error: WRONG };
    return { error: `Account temporarily locked after failed attempts. Try again after ${user.lockedUntil!.toISOString().slice(11, 16)} UTC.` };
  }
  if (user && !ok) {
    const { failedLogins } = await prisma.user.update({ where: { id: user.id }, data: { failedLogins: { increment: 1 } }, select: { failedLogins: true } });
    const lock = afterFailure(failedLogins);
    if (lock) await prisma.user.update({ where: { id: user.id }, data: lock });
  }
  if (!user || !ok || !user.active || user.placeholder) return { error: WRONG };
  // Accounts made for the separate Marketing CRM / Recruitment ERP websites (mkt_* / rec_* roles) cannot use this app.
  if (!C.roles.some(r => r.id === user.role)) return { error: 'This account is for the Marketing CRM / Recruitment ERP websites.' };
  if (!loginAllowedNow(user.role)) return { error: LOGIN_LIMITED_MESSAGE }; // Production, for now: Management only (account kept)
  await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
  await createSession({ userId: user.id, role: user.role as RoleId, name: user.name, email: user.email, passwordHash: user.passwordHash });
  redirect('/');
}

export async function logoutAction() {
  await destroySession();
  redirect('/login');
}
