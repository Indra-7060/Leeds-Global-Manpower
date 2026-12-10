import { describe, expect, it } from 'vitest';
import { financeLock, isCancelledEntry } from '@/lib/domain/finance-guards';

describe('finance record protections (shared by the cashbook page and the server mutations)', () => {
  it('open entries are editable; missing status (sample data) counts as open', () => {
    expect(financeLock({})).toBeNull();
    expect(financeLock({ status: 'COMPLETED', agencyOrderId: null, openAllocations: 0 })).toBeNull();
    expect(financeLock({ status: 'PENDING' })).toBeNull(); // only CANCELLED locks
    expect(isCancelledEntry({ status: 'COMPLETED' })).toBe(false);
  });
  it('cancelled entries are read-only and keep their reason', () => {
    const l = financeLock({ status: 'CANCELLED', cancelReason: 'duplicate' });
    expect(l?.kind).toBe('cancelled'); expect(l?.label).toBe('Cancelled'); expect(l?.message).toMatch(/duplicate/);
    expect(financeLock({ status: 'CANCELLED' })?.message).not.toMatch(/reason/);
    expect(isCancelledEntry({ status: 'CANCELLED' })).toBe(true);
  });
  it('ERP agency-order payments are managed only in the ERP', () => {
    const l = financeLock({ status: 'COMPLETED', agencyOrderId: 7, agencyOrderCode: 'AO-1007' });
    expect(l?.kind).toBe('agency'); expect(l?.label).toBe('Agency order AO-1007'); expect(l?.message).toMatch(/Recruitment ERP/);
    expect(financeLock({ agencyOrderId: 7 })?.label).toBe('Agency order #7');
  });
  it('deposits with proposed/approved allocations are locked', () => {
    expect(financeLock({ openAllocations: 1 })?.message).toMatch(/1 proposed or approved allocation,/);
    expect(financeLock({ openAllocations: 2 })?.message).toMatch(/2 proposed or approved allocations/);
  });
  it('cancelled wins over the other reasons (the reason shown is the most important one)', () => {
    expect(financeLock({ status: 'CANCELLED', agencyOrderId: 3, openAllocations: 2 })?.kind).toBe('cancelled');
    expect(financeLock({ agencyOrderId: 3, openAllocations: 2 })?.kind).toBe('agency');
  });
});
