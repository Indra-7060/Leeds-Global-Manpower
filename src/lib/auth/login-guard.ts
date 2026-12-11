/**
 * Sign-in protection for the Next.js app, matching the Recruitment ERP / Marketing CRM sign-in (server/src/routes/auth.ts):
 *  - account lockout: 5 wrong passwords lock the account for 15 minutes. The counter lives in the users table
 *    (failedLogins / lockedUntil), which all three apps share, so a lock set in one app holds in the others;
 *  - rate limit: at most 20 sign-in attempts per client IP address per 15 minutes.
 * The rate limit is kept in this server instance's memory: on Vercel each instance counts separately, so it only slows guessing;
 * the database lockout is what stops it.
 */
export const MAX_FAILED = 5;
export const LOCK_MINUTES = 15;
export const RATE_LIMIT = 20;
export const RATE_WINDOW_MS = 15 * 60_000;

export function createRateLimiter(limit = RATE_LIMIT, windowMs = RATE_WINDOW_MS, maxKeys = 10_000) {
  const hits = new Map<string, { n: number; reset: number }>();
  return {
    /** Counts one attempt for `key`; false when the limit for the current window is already used up. */
    hit(key: string, now = Date.now()): boolean {
      if (hits.size > maxKeys) for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
      const h = hits.get(key);
      if (!h || h.reset <= now) { hits.set(key, { n: 1, reset: now + windowMs }); return true; }
      h.n += 1;
      return h.n <= limit;
    },
  };
}

export const isLocked = (u: { lockedUntil: Date | null } | null, now = new Date()) => !!u?.lockedUntil && u.lockedUntil > now;
/** Data for the users row after one more wrong password, given the count after the increment. */
export const afterFailure = (failedLogins: number, now = Date.now()) =>
  failedLogins >= MAX_FAILED ? { failedLogins: 0, lockedUntil: new Date(now + LOCK_MINUTES * 60_000) } : null;
