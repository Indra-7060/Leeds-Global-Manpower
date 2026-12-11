import { describe, it, expect } from 'vitest';
import { afterFailure, createRateLimiter, isLocked, LOCK_MINUTES, MAX_FAILED } from '@/lib/auth/login-guard';

describe('Next.js sign-in protection (same rules as the ERP / CRM sign-in)', () => {
  it('locks the account on the 5th wrong password for 15 minutes and resets the counter', () => {
    expect(MAX_FAILED).toBe(5); expect(LOCK_MINUTES).toBe(15);
    for (let n = 1; n < 5; n++) expect(afterFailure(n)).toBeNull();
    const lock = afterFailure(5, 0)!;
    expect(lock.failedLogins).toBe(0);
    expect(lock.lockedUntil.getTime()).toBe(15 * 60_000);
  });
  it('isLocked only while lockedUntil lies in the future', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    expect(isLocked(null, now)).toBe(false);
    expect(isLocked({ lockedUntil: null }, now)).toBe(false);
    expect(isLocked({ lockedUntil: new Date('2026-12-11T10:05:00Z') }, now)).toBe(true);
    expect(isLocked({ lockedUntil: new Date('2026-12-11T09:59:00Z') }, now)).toBe(false);
  });
  it('rate limit: 20 attempts per IP per 15 minutes, counted per IP', () => {
    const l = createRateLimiter();
    for (let i = 0; i < 20; i++) expect(l.hit('1.2.3.4', 0)).toBe(true);
    expect(l.hit('1.2.3.4', 1000)).toBe(false);
    expect(l.hit('5.6.7.8', 1000)).toBe(true);
    expect(l.hit('1.2.3.4', 15 * 60_000)).toBe(true); // new window
  });
});
