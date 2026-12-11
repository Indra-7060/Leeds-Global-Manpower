import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { env } from '../env';
import { unauthorized } from '../lib/errors';
import type { App } from '../lib/roles';

export interface AccessClaims { sub: number; role: string; app: App; name: string; pv?: string }
/**
 * Password version: a keyed hash of the stored password hash. Every access token carries it and requireAuth compares it with the
 * current password, so a password change or reset in ANY of the three apps ends existing access tokens at once (not only after
 * their 15-minute lifetime). Same idea as the Next.js session cookie (src/lib/auth/verify.ts).
 */
export const passwordVersion = (passwordHash: string) => crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update(`pv:${passwordHash}`).digest('base64url').slice(0, 22);
export function signAccessToken(user: { id: number; role: string; name: string; passwordHash: string }, app: App): string {
  return jwt.sign({ role: user.role, app, name: user.name, pv: passwordVersion(user.passwordHash) }, env.JWT_ACCESS_SECRET, { subject: String(user.id), expiresIn: env.ACCESS_TOKEN_TTL as any, algorithm: 'HS256', audience: `lgm-${app.toLowerCase()}` });
}
export function verifyAccessToken(token: string | null | undefined, app?: App): AccessClaims {
  if (!token) throw unauthorized();
  try {
    const c = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], ...(app ? { audience: `lgm-${app.toLowerCase()}` } : {}) }) as any;
    return { sub: Number(c.sub), role: c.role, app: c.app, name: c.name, pv: typeof c.pv === 'string' ? c.pv : undefined };
  } catch (e: any) { throw unauthorized(e?.name === 'TokenExpiredError' ? 'Session expired' : 'Invalid session'); }
}
export const randomToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
