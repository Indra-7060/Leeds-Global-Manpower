/** Business rules of the V6.14 prototype: record visibility, linked updates, warranty, and the finance ledgers. */
import { SCHEMAS } from './schema';
import { addMonths, num, today, val } from './util';
import { fields } from './store';

/** Entries of a register this preview role sees (Warranty by department, Corporate sees no Domestic agencies). */
export function roleRecords(db, page, role) {
  return db[page].filter((r) => {
    if (page === 'Warranty' && role === 'Domestic') return r.Department === 'Domestic';
    if (page === 'Warranty' && role === 'Corporate') return r.Department === 'Corporate';
    if (page === 'Agencies' && role === 'Corporate') return r.Division !== 'Domestic';
    return true;
  });
}

/** An entry with every field of its register (blank where missing), in the register's order. */
export const blankRow = (page, from = {}) => Object.fromEntries(SCHEMAS[page].map((h) => [h, val(from, h)]));

/** Linked updates after saving an entry (prototype V6: Selected → visa file; Handed over → Deployed). */
export function linkedOps(db, page, row) {
  const ops = [];
  if (page === 'Candidate Sourcing' && row.Status === 'Selected' && !db['Visa Processing'].some((r) => r['Candidate ID'] === row['Candidate ID'])) {
    ops.push({ op: 'create', register: 'Visa Processing', data: blankRow('Visa Processing', {
      'Candidate ID': row['Candidate ID'], Name: row.Name, Company: row.Company, Division: row.Division, 'Order ID': row['Order ID'], Trade: row.Trade,
      Nationality: row.Nationality, Agency: row.Agency, Passport: row.Passport, 'Selection method': row['Selection method'], Status: 'Selected',
      'Status date': row['Selection date'], 'QVC payer': 'Client', 'QVC status': 'Pending', 'Visa payer': 'Client', 'Visa payment': 'Pending', Documents: row.Documents,
    }) });
  }
  if (page === 'Flight & Deployment' && row.Status === 'Handed over') {
    const c = db['Visa Processing'].find((r) => r['Candidate ID'] === row['Candidate ID']);
    if (c) ops.push({ op: 'update', id: c.id, data: { ...fields(c), Status: 'Deployed', 'Status date': row.Arrival } });
  }
  return ops;
}

/** Domestic warranty sync (V6.8): 9-month warranty from the warranty start or the handover date; Active / Expired by date. */
export function warrantySyncOps(db) {
  const ops = [], day = today(), W = 'Domestic Warranty';
  const warranties = db[W].map((r) => ({ ...r })), created = [];
  for (const r of db['Domestic Recruitment']) {
    const id = r['File ID'];
    if (!id) continue;
    const f = db['Domestic Flights'].find((x) => x['File ID'] === id && x.Status === 'Handed over');
    const start = r['Warranty start'] || (f ? f['Handover date'] : '');
    if (!addMonths(start, 9)) continue;
    let existing = warranties.find((x) => x['File ID'] === id) ?? created.find((x) => x['File ID'] === id);
    if (!existing) {
      existing = blankRow(W, { 'File ID': id, Worker: r.Worker, Sponsor: r.Sponsor, 'Start date': start, 'Expiry date': addMonths(start, 9), 'Recruitment fee': r['Recruitment fee'], Status: 'Active' });
      created.push(existing);
    }
    const s = existing['Start date'], e = addMonths(s, 9);
    if (r['Warranty start'] !== s || r['Warranty expiry'] !== e) ops.push({ op: 'update', id: r.id, data: { ...fields(r), 'Warranty start': s, 'Warranty expiry': e } });
  }
  for (const r of [...warranties, ...created]) {
    const next = { ...r };
    if (addMonths(next['Start date'], 9)) next['Expiry date'] = addMonths(next['Start date'], 9);
    if (['Active', 'Expired', ''].includes(next.Status ?? '') && next['Expiry date']) next.Status = next['Expiry date'] <= day ? 'Expired' : 'Active';
    if (!r.id) ops.push({ op: 'create', register: W, data: fields(next) });
    else if (next['Expiry date'] !== r['Expiry date'] || next.Status !== r.Status) ops.push({ op: 'update', id: r.id, data: fields(next) });
  }
  return ops;
}

// ───────────── finance (V6.10 – V6.14) ─────────────
export const key69 = (c, a, o) => JSON.stringify([c, a, o]);
export const k13 = (c, d, o, t, n, a) => JSON.stringify([c, d, o, t, n, a]);
const QVC_REACHED = ['QVC fees paid', 'QVC appointment', 'QVC processing', 'Ready to print', 'Visa printed', 'Flight booked'];

/** Trade-wise commercial lines: one per company / division / order / trade / nationality / agency. */
export function lines13(db, keyed) {
  const m = new Map();
  const add = (c, d, o, t, n, a, q) => {
    const k = k13(c, d, o, t, n, a);
    if (!m.has(k)) m.set(k, { k, c, d, o, t, n, a, q: 0, printed: 0, dep: 0, qvc: 0 });
    m.get(k).q += q;
    return m.get(k);
  };
  const AA = db['Agency Allocations'];
  for (const r of AA) add(r.Company, r.Division, r['Order ID'], r.Trade, r.Nationality, r.Agency, num(r['Allocated quantity']));
  for (const r of db['Job Orders']) {
    const a = val(r, 'Agency');
    if (a && !AA.some((x) => x.Company === r.Company && x.Division === r.Division && x['Order ID'] === r['Order ID'] && x.Trade === r.Trade && x.Nationality === r.Nationality)) add(r.Company, r.Division, r['Order ID'], r.Trade, r.Nationality, a, num(r.Quantity));
  }
  const seen = new Set();
  for (const r of db['Visa Processing']) {
    if (seen.has(r['Candidate ID'])) continue;
    seen.add(r['Candidate ID']);
    const g = add(r.Company, r.Division, r['Order ID'], r.Trade, r.Nationality, r.Agency, 0);
    const dep = r.Status === 'Deployed' || db['Flight & Deployment'].some((f) => f['Candidate ID'] === r['Candidate ID'] && f.Status === 'Handed over');
    if (dep) g.dep++;
    if (dep || r['Visa number'] || ['Visa printed', 'Flight booked'].includes(r.Status)) g.printed++;
    if (dep || QVC_REACHED.includes(r.Status)) g.qvc++;
  }
  for (const g of m.values()) {
    const old = keyed.rates69?.[key69(g.c, g.a, g.o)] || {};
    const base = db['Financial Terms'].find((r) => r.Company === g.c && r['Order ID'] === g.o && r.Agency === g.a);
    Object.assign(g, { rate: num(old.rate ?? base?.['Revenue per deployment']), advance: num(old.advance), initial: 0, other: 0 }, keyed.tradeRates13?.[g.k] || {});
    for (const f of ['rate', 'advance', 'initial', 'other']) g[f] = num(g[f]);
    g.earned = g.dep * g.rate;
    g.due = g.earned + Math.max(0, g.qvc - g.dep) * g.rate * g.advance / 100;
  }
  return [...m.values()];
}

/** Commercial lines plus money received (legacy Payments and Money Received allocations) on company / agency rows. */
export function ledger(db, keyed) {
  const a = lines13(db, keyed).map((g) => ({ ...g, d: g.dep, received: 0 }));
  const rec = (c, n, v) => {
    let g = a.find((x) => x.c === c && x.a === n && !x.o);
    if (!g) { g = { c, a: n, o: '', q: 0, d: 0, earned: 0, due: 0, received: 0, rate: 0, advance: 0 }; a.push(g); }
    g.received += v;
  };
  for (const p of db.Payments) rec(p.Company, p.Agency, num(p.Amount));
  for (const p of db.cash69.filter((x) => x.kind === 'Received' && x.module !== 'Professional')) for (const x of p.alloc ?? []) rec(x.company, p.party, num(x.amount)); // Professional Recruitment payments are tracked in its Payment Tracker
  return a;
}

export function summary(rows, mode) {
  const m = new Map();
  for (const r of rows) {
    const k = mode === 'agency' ? r.a : mode === 'company' ? r.c : JSON.stringify([r.c, r.a]);
    const g = m.get(k) || { name: mode === 'agency' ? r.a : mode === 'company' ? r.c : r.c + ' / ' + r.a, q: 0, d: 0, due: 0, earned: 0, received: 0 };
    for (const f of ['q', 'd', 'due', 'earned', 'received']) g[f] += r[f];
    m.set(k, g);
  }
  return [...m.values()];
}
