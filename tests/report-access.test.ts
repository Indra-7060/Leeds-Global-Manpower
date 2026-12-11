import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MODULES, REPORT_MODULES, buildMatrix, reportAccessError } from '../src/lib/access-config';
import { defs } from '../src/lib/domain/reports';
import { quickReports } from '../src/lib/quick';

// V8 report names, read from the source (the module itself imports the database client)
const v8Names = [...readFileSync('src/lib/repo/reports-v8.ts', 'utf8').matchAll(/^ {2}'([^']+)': \{ (?:permission: '[^']+', )?build:/gm)].map(m => m[1]);
const MONEY = { 'Private Finance': 'finance', 'Receipts Ledger': 'finance', 'Agency Deposits': 'finance', 'Domestic Balances': 'domestic_payments',
  'Domestic Collections': 'domestic_payments', 'Refund Claims': 'domestic_payments', 'Placement Fees': 'corporate_fees', 'Service Charges': 'service_fees', 'Contract Expiry': 'contracts' } as const;

describe('report → module map (G1–G3 of the 2026-12-11 review)', () => {
  it('covers every report the export route can build, and only known modules', () => {
    expect(v8Names.length).toBeGreaterThan(10);
    const all = [...Object.keys(defs), ...v8Names];
    for (const name of all) expect(REPORT_MODULES, name).toHaveProperty([name]);
    const ids = new Set(MODULES.map(m => m.id));
    for (const [name, mods] of Object.entries(REPORT_MODULES)) for (const id of mods) expect(ids.has(id), `${name} → ${id}`).toBe(true);
    const pages = ['candidates', 'orders', 'clients', 'visits', 'warranty', 'domestic', 'corporate', 'tickets', 'interviews', 'agencies', 'demands', 'tasks', 'contracts', 'service-fees', 'finance', 'visa-master', 'cv-inbox'];
    for (const p of pages) for (const n of quickReports(p)) expect(REPORT_MODULES, `quick report ${n} on /${p}`).toHaveProperty([n]);
  });
  it('maps each money / contract report to its own module', () => {
    for (const [name, id] of Object.entries(MONEY)) expect(REPORT_MODULES[name], name).toEqual([id]);
    expect(REPORT_MODULES['Demand & Sales Visits']).toEqual(expect.arrayContaining(['visits', 'clients']));
  });
  it('standard levels change nothing: every report a role could run before is still allowed', () => {
    for (const role of ['nitija', 'staff'] as const) {
      const m = buildMatrix(role);
      for (const name of Object.keys(REPORT_MODULES)) {
        if (role === 'staff' && name in MONEY) continue; // never allowed for staff (role permission + hard ceiling)
        expect(reportAccessError(role, m, name), `${role} ${name}`).toBeNull();
      }
    }
  });
  it('a lowered level closes that module’s reports; View only still exports; the MD is never refused', () => {
    const closed = buildMatrix('nitija', { finance: 'none', visits: 'none', contracts: 'none' });
    expect(reportAccessError('nitija', closed, 'Private Finance')).toMatch(/Private Finance/);
    expect(reportAccessError('nitija', closed, 'Receipts Ledger')).toMatch(/no access/);
    expect(reportAccessError('nitija', closed, 'Demand & Sales Visits')).toMatch(/Visits/);
    expect(reportAccessError('nitija', closed, 'Contract Expiry')).toMatch(/Contract/);
    expect(reportAccessError('nitija', closed, 'Domestic Balances')).toBeNull(); // other money module still open
    expect(reportAccessError('nitija', buildMatrix('nitija', { finance: 'view' }), 'Private Finance')).toBeNull();
    expect(reportAccessError('md', buildMatrix('md'), 'Private Finance')).toBeNull();
    expect(reportAccessError('staff', buildMatrix('staff'), 'Not a report')).toMatch(/no access rule/);
  });
});
