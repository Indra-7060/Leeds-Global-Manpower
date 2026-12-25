import { afterEach, describe, expect, it, vi } from 'vitest';
import { loginAllowedNow, managementOnlyLogin } from '../src/lib/login-scope';
import { ROLE_LABELS, canSignIn } from '../server/src/lib/roles';

afterEach(() => vi.unstubAllEnvs());
const ALL = ['md', 'nitija', 'staff', 'mkt_admin', 'mkt_exec', 'rec_admin', 'rec_team', 'dom_team', 'fin_team'];

describe('sign-in scope (V6.14 production release)', () => {
  it('Production: only Management (md) may sign in, on every website', () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    expect(managementOnlyLogin()).toBe(true);
    expect(ALL.filter((r) => loginAllowedNow(r))).toEqual(['md']);
    expect(ALL.filter((r) => canSignIn('ERP', r))).toEqual(['md']);
    expect(ALL.filter((r) => canSignIn('CRM', r))).toEqual(['md']);
  });
  it('Preview and local development keep every role', () => {
    vi.stubEnv('VERCEL_ENV', 'preview'); vi.stubEnv('LOGIN_MANAGEMENT_ONLY', '');
    expect(ALL.every((r) => loginAllowedNow(r))).toBe(true);
    expect(canSignIn('ERP', 'fin_team')).toBe(true);
  });
  it('LOGIN_MANAGEMENT_ONLY=1 turns it on anywhere (local testing)', () => {
    vi.stubEnv('VERCEL_ENV', ''); vi.stubEnv('LOGIN_MANAGEMENT_ONLY', '1');
    expect(loginAllowedNow('rec_team')).toBe(false);
    expect(loginAllowedNow('md')).toBe(true);
  });
  it('user-facing roles are the five V6.14 roles', () => {
    expect([...new Set(Object.values(ROLE_LABELS).map((l) => l.split(' — ')[0]))].sort()).toEqual(['Corporate', 'Domestic', 'Finance', 'Management', 'Sales']);
  });
});
