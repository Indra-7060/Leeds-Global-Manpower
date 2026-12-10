import { describe, it, expect } from 'vitest';
import { dueFor } from '../src/services/followups';
import { stageFromProcess, currentStep, earned } from '../src/services/process';
import { toCsv } from '../src/lib/http';
import { guessFields, nameFromFile } from '../src/services/extract';
import { splitMbox } from '../src/services/emailImport';
import { localToUtc, addMonthsStr } from '../src/lib/dates';
import { can, APP_ROLES } from '../src/lib/roles';

describe('follow-up scheduling (Asia/Qatar)', () => {
  const from = new Date('2026-12-10T08:00:00Z'); // 11:00 in Qatar
  it('2 days / 1 week / months land on 10:00 Qatar time', () => {
    expect(dueFor('DAYS_2', null, from).toISOString()).toBe('2026-12-12T07:00:00.000Z');
    expect(dueFor('WEEK_1', null, from).toISOString()).toBe('2026-12-17T07:00:00.000Z');
    expect(dueFor('MONTH_4', null, from).toISOString()).toBe('2027-04-10T07:00:00.000Z');
    expect(dueFor('NOT_AVAILABLE', null, from).toISOString()).toBe('2026-12-13T07:00:00.000Z');
  });
  it('custom needs a future local date-time', () => {
    expect(dueFor('CUSTOM', '2099-01-02T15:30').toISOString()).toBe('2099-01-02T12:30:00.000Z');
    expect(() => dueFor('CUSTOM', '')).toThrow();
    expect(() => dueFor('CUSTOM', '2020-01-01T10:00')).toThrow();
    expect(() => dueFor('SOMETIME', null)).toThrow();
  });
  it('month arithmetic clamps to the last day', () => {
    expect(addMonthsStr('2027-01-31', 1)).toBe('2027-02-28');
    expect(localToUtc('2026-12-10', '00:00').toISOString()).toBe('2026-12-09T21:00:00.000Z');
  });
});
describe('V4 nine-step tracker', () => {
  it('maps the furthest DONE step to the pipeline stage', () => {
    expect(stageFromProcess({})).toBeNull();
    expect(stageFromProcess({ interviewStatus: 'IN_PROGRESS' })).toBe('Interview');
    expect(stageFromProcess({ interviewStatus: 'DONE' })).toBe('Selected');
    expect(stageFromProcess({ interviewStatus: 'DONE', offerStatus: 'DONE', medicalStatus: 'DONE' })).toBe('Pre-Medical');
    expect(stageFromProcess({ arrivalStatus: 'DONE' })).toBe('Arrived');
    expect(stageFromProcess({ deployedStatus: 'DONE' })).toBe('Joined');
  });
  it('current step is the first not DONE', () => {
    expect(currentStep({ interviewStatus: 'DONE', offerStatus: 'DONE' })).toBe('MEDICAL');
    const all = Object.fromEntries(['interview', 'offer', 'medical', 'qvc', 'visa', 'rp', 'ticket', 'arrival', 'deployed'].map((k) => [`${k}Status`, 'DONE']));
    expect(currentStep(all)).toBe('COMPLETE');
  });
  it('revenue follows the order trigger', () => {
    const o = (t: string) => ({ ratePerHead: 1500, revenueTrigger: t });
    expect(earned({ status: 'Selected' }, o('SELECTED'))).toBe(1500);
    expect(earned({ status: 'Selected' }, o('ARRIVED'))).toBe(0);
    expect(earned({ status: 'Arrived' }, o('ARRIVED'))).toBe(1500);
    expect(earned({ status: 'Arrived' }, o('DEPLOYED'))).toBe(0);
    expect(earned({ status: 'Joined' }, o('DEPLOYED'))).toBe(1500);
    expect(earned({ status: 'Rejected' }, o('SELECTED'))).toBe(0);
  });
});
describe('CSV / extraction helpers', () => {
  it('neutralises spreadsheet formulas', () => {
    expect(toCsv([['=1+1', '+x', '-y', '@z', 'ok "q"']])).toBe('﻿"\'=1+1","\'+x","\'-y","\'@z","ok ""q"""');
    // numbers stay numbers (no quote prefix); the same text is still guarded
    expect(toCsv([[-250.5, 0, '-250.5']])).toBe('﻿"-250.5","0","\'-250.5"');
  });
  it('guesses CV fields', () => {
    const g = guessFields('Name: Ram Bahadur Thapa\nNationality: Nepali\nPassport No: PA1234567\nPhone +977 9800000000\nram@example.com\nPosition: Cleaner\n5 years experience in hotels', 'cv.pdf');
    expect(g).toMatchObject({ fullName: 'Ram Bahadur Thapa', nationality: 'Nepali', passportNo: 'PA1234567', email: 'ram@example.com', position: 'Cleaner' });
    expect(nameFromFile('CV_John-Doe resume.pdf')).toBe('John Doe');
  });
  it('splits mbox files', () => {
    const mbox = Buffer.from('From a@x Mon Jan 1 00:00:00 2026\nSubject: one\n\nbody\n>From quoted\nFrom b@x Mon Jan 1 00:00:00 2026\nSubject: two\n\nbody2\n');
    const parts = splitMbox(mbox).map((b) => b.toString());
    expect(parts).toHaveLength(2);
    expect(parts[0]).toContain('From quoted');
    expect(parts[1]).toContain('Subject: two');
  });
});
describe('roles', () => {
  it('separates the two websites', () => {
    expect(APP_ROLES.CRM).toContain('mkt_exec');
    expect(APP_ROLES.ERP).not.toContain('mkt_exec');
    expect(APP_ROLES.CRM).not.toContain('staff');
    expect(can('staff', 'erp.finance')).toBe(false);
    expect(can('rec_admin', 'erp.finance')).toBe(true);
    expect(can('md', 'anything')).toBe(true);
    expect(can('hacker', 'crm.access')).toBe(false);
  });
});
