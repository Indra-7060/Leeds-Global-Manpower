import { describe, expect, it } from 'vitest';
import { addDays, daysOf, feeOf, trackerRows } from '../server/src/services/professional';

const P = (id: number, d: Record<string, unknown>) => ({ id, data: { Company: 'Acme', 'Candidate name': 'C' + id, Status: 'Joined', 'Payment days': '30', 'Placement fee': '1000', ...d } });
const pay = (id: number, alloc: { receivable: string; amount: number }[], date = '2027-01-05') => ({ id, data: { kind: 'Received', module: 'Professional', party: 'Acme', date, amount: alloc.reduce((t, a) => t + a.amount, 0), method: 'Bank transfer', ref: 'R' + id, alloc } });
const T = '2027-02-10';
const rows = (placements: ReturnType<typeof P>[], receipts: ReturnType<typeof pay>[] = [], collections: { id: number; data: unknown }[] = []) => trackerRows({ placements, requirements: [], receipts, collections }, T);

describe('Professional Recruitment payment tracking', () => {
  it('due date = actual joining date + payment days (calendar days)', () => {
    expect(addDays('2027-01-01', 30)).toBe('2027-01-31');
    expect(addDays('2027-01-31', 30)).toBe('2027-03-02');
    expect(rows([P(1, { 'Joining date': '2027-01-01' })])[0].dueDate).toBe('2027-01-31');
    expect(rows([P(1, { 'Joining date': '2027-01-01', 'Payment days': '45' })])[0]).toMatchObject({ dueDate: '2027-02-15', terms: 'Other (45 days)' });
  });
  it('days: positive whole numbers only', () => {
    expect([daysOf('30'), daysOf('30 days'), daysOf(90), daysOf('0'), daysOf('-5'), daysOf('2.5'), daysOf('abc')]).toEqual([30, 30, 90, null, null, null, null]);
  });
  it('buckets: upcoming (1–7 days), today, overdue; later beyond 7 days', () => {
    const r = rows([
      P(1, { 'Joining date': addDays(T, -23) }), // due in 7 days
      P(2, { 'Joining date': addDays(T, -29) }), // due tomorrow
      P(3, { 'Joining date': addDays(T, -30) }), // due today
      P(4, { 'Joining date': addDays(T, -31) }), // overdue 1 day
      P(5, { 'Joining date': addDays(T, -40) }), // overdue 10 days
      P(6, { 'Joining date': addDays(T, -22) }), // due in 8 days
    ]);
    expect(r.map((x) => x.bucket)).toEqual(['upcoming', 'upcoming', 'today', 'overdue', 'overdue', 'later']);
    expect(r.map((x) => x.status)).toEqual(['Pending', 'Pending', 'Pending', 'Overdue', 'Overdue', 'Pending']);
  });
  it('partial and full payments, overdue partial keeps its balance', () => {
    const r = rows([P(1, { 'Joining date': addDays(T, -40) }), P(2, { 'Joining date': addDays(T, -10) }), P(3, { 'Joining date': addDays(T, -40) })],
      [pay(10, [{ receivable: 'PR-1', amount: 400 }, { receivable: 'PR-2', amount: 250 }]), pay(11, [{ receivable: 'PR-3', amount: 1000 }])]);
    expect(r[0]).toMatchObject({ received: 400, outstanding: 600, status: 'Overdue', partial: true, bucket: 'overdue' });
    expect(r[1]).toMatchObject({ received: 250, outstanding: 750, status: 'Partially Paid', bucket: 'later' });
    expect(r[2]).toMatchObject({ received: 1000, outstanding: 0, status: 'Paid', bucket: null });
  });
  it('no joining date, cancelled or no payment days → not tracked; missing fee → Fee required, never zero', () => {
    const r = rows([P(1, {}), P(2, { 'Joining date': '2027-01-01', Status: 'Cancelled' }), P(3, { 'Joining date': '2027-01-01', 'Payment days': '' }), P(4, { 'Joining date': '2027-01-01', 'Placement fee': '' })]);
    expect(r.map((x) => x.placementId)).toEqual([4]);
    expect(r[0]).toMatchObject({ fee: null, outstanding: null, status: 'Fee required', bucket: null });
  });
  it('older placements: Salary basis amount × Fee multiplier; older Local Collections count once', () => {
    expect(feeOf({ 'Salary basis amount': '8000', 'Fee multiplier': '0.5' })).toBe(4000);
    expect(feeOf({ 'Placement fee': '3000', 'Salary basis amount': '8000', 'Fee multiplier': '1' })).toBe(3000);
    const r = rows([P(1, { 'Joining date': '2027-01-01', 'Candidate ID': 'LC-1' })], [], [{ id: 9, data: { Company: 'acme', 'Candidate ID': 'lc-1', Date: '2027-01-20', Amount: '300' } }]);
    expect(r[0]).toMatchObject({ received: 300, outstanding: 700 });
    expect(r[0].history).toHaveLength(1);
  });
  it('ignores overseas Money Received entries', () => {
    const r = rows([P(1, { 'Joining date': '2027-01-01' })], [{ id: 5, data: { kind: 'Received', party: 'Agency', amount: 500, alloc: [{ company: 'Acme', amount: 500 }] } } as never]);
    expect(r[0].received).toBe(0);
  });
});
