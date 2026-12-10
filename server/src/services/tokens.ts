import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { env } from '../env';
import { unauthorized } from '../lib/errors';
import type { App } from '../lib/roles';

export interface AccessClaims { sub: number; role: string; app: App; name: string }
export function signAccessToken(user: { id: number; role: string; name: string }, app: App): string {
  return jwt.sign({ role: user.role, app, name: user.name }, env.JWT_ACCESS_SECRET, { subject: String(user.id), expiresIn: env.ACCESS_TOKEN_TTL as any, algorithm: 'HS256', audience: `lgm-${app.toLowerCase()}` });
}
export function verifyAccessToken(token: string | null | undefined, app?: App): AccessClaims {
  if (!token) throw unauthorized();
  try {
    const c = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'], ...(app ? { audience: `lgm-${app.toLowerCase()}` } : {}) }) as any;
    return { sub: Number(c.sub), role: c.role, app: c.app, name: c.name };
  } catch (e: any) { throw unauthorized(e?.name === 'TokenExpiredError' ? 'Session expired' : 'Invalid session'); }
}
export const randomToken = () => crypto.randomBytes(32).toString('base64url');
export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
