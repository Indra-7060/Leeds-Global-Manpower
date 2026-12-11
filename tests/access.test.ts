import { describe, expect, it } from 'vitest';
import { LOG_ENTITY_MODULE, MODULES, activityVisible, buildMatrix, ceiling, moduleForPath, modulesForEntity, resolve, rank } from '@/lib/access-config';

describe('level-wise access (pure rules)', () => {
  const mod = (id: string) => MODULES.find(m => m.id === id)!;
  it('the Managing Director is always full, whatever is stored', () => {
    expect(resolve('md', mod('finance'), 'none')).toBe('full');
    expect(Object.values(buildMatrix('md', { orders: 'none' })).every(l => l === 'full')).toBe(true);
  });
  it('standard levels: staff operate the pipeline but never see money or contracts; managers have everything', () => {
    const staff = buildMatrix('staff'), nitija = buildMatrix('nitija');
    expect(staff.orders).toBe('edit'); expect(staff.reports).toBe('view');
    for (const id of ['finance', 'domestic_payments', 'corporate_fees', 'service_fees', 'contracts']) expect(staff[id], id).toBe('none');
    expect(Object.values(nitija).every(l => l === 'full')).toBe(true);
  });
  it('a stored level can lower access but can never lift staff above the hard ceiling on money modules', () => {
    expect(resolve('staff', mod('orders'), 'view')).toBe('view');
    expect(resolve('staff', mod('finance'), 'full')).toBe('none');   // tampered / forced value is clamped
    expect(resolve('staff', mod('contracts'), 'edit')).toBe('none');
    expect(resolve('nitija', mod('finance'), 'view')).toBe('view');
    expect(ceiling('staff', mod('finance'))).toBe('none'); expect(ceiling('nitija', mod('finance'))).toBe('full');
  });
  it('unknown stored values fall back to the default', () => expect(resolve('staff', mod('orders'), 'banana' as never)).toBe('edit'));
  it('every screen resolves to the right module (longest path wins)', () => {
    expect(moduleForPath('/domestic')?.id).toBe('domestic');
    expect(moduleForPath('/domestic/warranty')?.id).toBe('domestic');
    expect(moduleForPath('/domestic/payments')?.id).toBe('domestic_payments');
    expect(moduleForPath('/corporate/fees')?.id).toBe('corporate_fees');
    expect(moduleForPath('/corporate/candidates')?.id).toBe('corporate');
    expect(moduleForPath('/visas')?.id).toBe('candidates');
    expect(moduleForPath('/visa-master')?.id).toBe('reports');
    expect(moduleForPath('/contracts/')?.id).toBe('contracts');
    for (const open of ['/', '/settings', '/automations']) expect(moduleForPath(open)).toBeNull();
  });
  it('every record type belongs to a module; clients are also editable from Corporate', () => {
    const all = ['clients', 'orders', 'candidates', 'visits', 'demands', 'allocations', 'interviews', 'tickets', 'warranties', 'domestic', 'finance', 'credentials', 'domAccount', 'domPayments', 'refunds', 'vacancies', 'placements', 'placementFees', 'placePayments', 'serviceTerms', 'serviceInvoices', 'servicePayments', 'fundAllocations', 'contracts', 'tasks', 'interviewEntries', 'agencyRecords'];
    for (const e of all) expect(modulesForEntity(e).length, e).toBeGreaterThan(0);
    expect(modulesForEntity('clients')).toContain('corporate');
  });
  it('levels are ordered none < view < edit < full', () => expect(['none', 'view', 'edit', 'full'].map(l => rank(l as never))).toEqual([0, 1, 2, 3]));
});

describe('activity feeds follow the role matrix (dashboard, Reports audit log, audit-log export, ERP dashboard)', () => {
  const staff = buildMatrix('staff'), nitija = buildMatrix('nitija'), md = buildMatrix('md');
  const S = { seeAllTasks: false, seeMoney: false }, N = { seeAllTasks: true, seeMoney: true };
  it('maps every entity the apps write to an existing module', () => {
    for (const id of Object.values(LOG_ENTITY_MODULE)) expect(MODULES.some(m => m.id === id), id).toBe(true);
  });
  it('Operations Staff never see finance, refunds, service fees, contracts, task assignments or access changes', () => {
    for (const entity of ['finance', 'refunds', 'servicefees', 'contracts', 'tasks', 'access', 'users']) expect(activityVisible('staff', staff, { entity, text: 'x' }, S), entity).toBe(false);
  });
  it('…nor amounts written by modules they may open (domestic fee agreements and payments, placement fees and receipts)', () => {
    for (const text of ['Fee agreement for DW-001: QAR 9000 (government fees 500)', 'Incoming QAR 2500 Fee on DW-001 — receipt R-1', 'Placement fee for PL-1: QAR 4000 (fixed), due 3 month(s)', 'Received QAR 100 against PL-1 — receipt R-2'])
      expect(activityVisible('staff', staff, { entity: text.includes('PL-') ? 'placements' : 'domestic', text }, S), text).toBe(false);
  });
  it('…nor exports of money reports (report name and row count)', () => {
    expect(activityVisible('staff', staff, { entity: 'export', text: 'Exported “Private Finance” as XLSX — 7 row(s)' }, S)).toBe(false);
    expect(activityVisible('staff', staff, { entity: 'export', text: 'Exported “Audit Log” as CSV — 18 row(s)' }, S)).toBe(true);
    expect(activityVisible('nitija', nitija, { entity: 'export', text: 'Exported “Private Finance” as XLSX — 7 row(s)' }, N)).toBe(true);
  });
  it('Operations Staff still see their operational modules', () => {
    for (const [entity, text] of [['candidates', 'Candidate C-1 moved to Visa Applied'], ['domestic', 'Domestic case DW-001 opened'], ['placements', 'Placement PL-1 updated (Interview)'], ['tickets', 'Flight details for C-1'], ['warranties', 'Warranty W-1 opened']])
      expect(activityVisible('staff', staff, { entity, text }, S), entity).toBe(true);
  });
  it('a module the Managing Director closes for a role disappears from that role’s feed', () => {
    expect(activityVisible('staff', { ...staff, warranty: 'none' }, { entity: 'warranties', text: 'Warranty W-1 opened' }, S)).toBe(false);
    expect(activityVisible('nitija', { ...nitija, finance: 'none' }, { entity: 'finance', text: 'Outgoing 100 Rent' }, N)).toBe(false);
  });
  it('the Admin Manager sees management rows; the Managing Director sees everything', () => {
    for (const entity of ['finance', 'contracts', 'tasks', 'access', 'refunds']) expect(activityVisible('nitija', nitija, { entity, text: 'QAR 100' }, N), entity).toBe(true);
    expect(activityVisible('md', md, { entity: 'anything', text: 'QAR 1' }, S)).toBe(true);
  });
});
