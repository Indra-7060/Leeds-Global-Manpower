import argon2 from 'argon2';
import bcrypt from 'bcryptjs';
import { badRequest } from '../lib/errors';
import { LEGACY_ROLES, type Role } from '../lib/roles';

const ARGON = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

/**
 * md / nitija / staff also sign in to the existing Next.js app, which verifies bcrypt — so their hashes stay bcrypt (cost 12).
 * The CRM/ERP-only roles get Argon2id. verifyPassword accepts both formats.
 */
export const hashPassword = (p: string, role: string) => (LEGACY_ROLES.includes(role as Role) ? bcrypt.hash(p, 12) : argon2.hash(p, ARGON));
export async function verifyPassword(hash: string, p: string): Promise<boolean> {
  try {
    if (hash.startsWith('$2')) return await bcrypt.compare(p, hash);
    if (hash.startsWith('$argon2')) return await argon2.verify(hash, p);
    return false;
  } catch { return false; }
}
// Constant-time dummy so unknown accounts cost the same as wrong passwords.
let dummy: string | null = null;
export async function burnTime(p: string) { dummy ??= await argon2.hash('dummy-password-x1', ARGON); await argon2.verify(dummy, p).catch(() => false); }
export function assertStrong(p: unknown): asserts p is string {
  if (typeof p !== 'string' || p.length < 10 || p.length > 128 || !/[a-z]/.test(p) || !/[A-Z]/.test(p) || !/\d/.test(p)) {
    throw badRequest('Password must be 10–128 characters with upper-case, lower-case letters and a number', { newPassword: 'Too weak' });
  }
}
