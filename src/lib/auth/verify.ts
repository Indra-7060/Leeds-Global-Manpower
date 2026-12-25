import 'server-only';
import '@/lib/preview-demo'; // Vercel previews: demo-only secrets when none are set
import { createHmac } from 'node:crypto';
import { C } from '@/lib/config';
import { prisma } from '@/lib/db';
import type { Session } from './session';
import { loginAllowedNow } from '@/lib/login-scope';

/** Session-checking helpers without any Next.js request API, so the database scripts in tests/ can call them directly. */

export function sessionKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error('SESSION_SECRET must be set to a random string of at least 32 characters (see .env.example).');
  return new TextEncoder().encode(secret);
}

/**
 * Short keyed fingerprint of the stored password hash, carried in the session cookie. It changes whenever the password is changed
 * or reset, so cookies issued earlier stop working — no extra column or migration needed.
 */
export function passwordVersion(passwordHash: string): string {
  return createHmac('sha256', sessionKey()).update(passwordHash).digest('base64url').slice(0, 22);
}

/**
 * The account behind a (signature-checked) session cookie, but only if it may still use this app: it exists, is active, has one of
 * this app's roles and its password has not changed since the cookie was issued. Used by every page, action and API route, and by
 * the login page (so a leftover cookie of a disabled or deleted account cannot bounce between "/" and "/login").
 */
export async function verifiedUser(s: Session | null): Promise<(Session & { mustChangePassword: boolean }) | null> {
  if (!s || !Number.isInteger(s.userId)) return null;
  const u = await prisma.user.findUnique({ where: { id: s.userId }, select: { id: true, active: true, placeholder: true, role: true, name: true, email: true, passwordHash: true, mustChangePassword: true } });
  if (!u || !u.active || u.placeholder || !C.roles.some(r => r.id === u.role) || !loginAllowedNow(u.role) || !s.pv || s.pv !== passwordVersion(u.passwordHash)) return null;
  return { userId: u.id, role: u.role as Session['role'], name: u.name, email: u.email, pv: s.pv, mustChangePassword: u.mustChangePassword };
}
