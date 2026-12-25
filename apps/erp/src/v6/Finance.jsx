import { useMemo, useRef, useState } from 'react';
import { useV6 } from './store';
import { PrReceipts } from './Professional';
import { downloadCsv, downloadXlsx, fmt, norm, num, readWorkbook, today } from './util';
import { k13, key69, ledger, lines13, summary } from './logic';

/** Finance & Accounts (prototype V6.10 – V6.14): accounts entry bar, commercial register, and the page's own panel. */
const Table = ({ headers, rows }) => (
  <div style={{ overflow: 'auto' }}><table><thead><tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table></div>
);
const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);

export function FinancePage({ page, role, onShow }) {
  const { keyed } = useV6();
  const accountsSheet = page === 'Company Accounts' || page === 'Agency Accounts';
  return (
    <>
      <EntryBar page={page} hideRate={accountsSheet} onShow={onShow} />
      {accountsSheet && <CommercialRegister key={JSON.stringify(keyed.tradeRates13 ?? {})} role={role} />}
      <div className="panel" id="fin69">
        {page === 'Money Received' || page === 'Money Paid' ? <MoneyForm received={page === 'Money Received'} />
          : page === 'Payable Accounts' ? <Payables />
            : page === 'Cash Register' ? <CashRegister />
              : <Accounts page={page} />}
      </div>
    </>
  );
}

function EntryBar({ hideRate, onShow }) {
  const { db, keyed, commit } = useV6();
  const [rateForm, setRateForm] = useState(false);
  const rows = useMemo(() => ledger(db, keyed).filter((r) => r.o && r.c && r.a), [db, keyed]);
  const [line, setLine] = useState(0), [rate, setRate] = useState(''), [adv, setAdv] = useState('0');
  const fill = (i) => { const r = rows[i]; setLine(i); setRate(String(r?.rate ?? '')); setAdv(String(r?.advance ?? 0)); };
  return (
    <div className="panel">
      <h3>Enter accounts details</h3>
      <div className="toolbar">
        <button className="primary" style={hideRate ? { display: 'none' } : undefined} onClick={() => { setRateForm(true); fill(0); }}>+ Set agency rate</button>
        <button className="primary" onClick={() => onShow('Money Received')}>+ Receive cash</button>
        <button className="primary" onClick={() => onShow('Payable Accounts')}>+ Add expense / payable</button>
        <button className="primary" onClick={() => onShow('Money Paid')}>+ Pay cash</button>
      </div>
      <div>
        {rateForm && (rows.length === 0 ? 'Create a job order and agency allocation first.' : (
          <form className="toolbar" onSubmit={async (e) => { e.preventDefault(); const r = rows[line]; if (await commit([{ op: 'setKey', register: 'rates69', key: key69(r.c, r.a, r.o), data: { rate: num(rate), advance: num(adv) } }])) setRateForm(false); }}>
            <label>Company / agency / order<select value={line} onChange={(e) => fill(+e.target.value)}>{rows.map((r, i) => <option key={i} value={i}>{r.c + ' / ' + r.a + ' / ' + r.o}</option>)}</select></label>
            <label>Rate per candidate<input type="number" min="0" step=".01" required value={rate} onChange={(e) => setRate(e.target.value)} /></label>
            <label>Optional QVC advance %<input type="number" min="0" max="100" required value={adv} onChange={(e) => setAdv(e.target.value)} /></label>
            <button className="primary" type="submit">Save rate</button>
          </form>
        ))}
      </div>
    </div>
  );
}

const HEADS13 = ['Company', 'Division', 'Order', 'Trade', 'Nationality', 'Agency', 'Rate', 'Advance %', 'Initial cost estimate', 'Other cost estimate'];
const F13 = ['rate', 'advance', 'initial', 'other'];

/** Trade-wise commercial register with locked terms after milestones and a revision history (prototype V6.14). */
function CommercialRegister({ role }) {
  const { db, keyed, commit } = useV6();
  const all = useMemo(() => lines13(db, keyed), [db, keyed]);
  const [draft, setDraft] = useState(() => new Map(all.map((g) => [g.k, { ...g }])));
  const [co, setCo] = useState(''), [ag, setAg] = useState(''), [hist, setHist] = useState(false);
  const file = useRef(null);
  const filtered = [...draft.values()].filter((g) => (!co || g.c === co) && (!ag || g.a === ag));
  const setField = (k, f, v) => setDraft((m) => { const n = new Map(m); n.set(k, { ...n.get(k), [f]: v }); return n; });
  const importXlsx = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const rows = await readWorkbook(f);
      if ((rows[0] ?? []).map(norm).join() !== HEADS13.map(norm).join()) throw Error('Use the exported template with unchanged headers');
      const changes = [], seen = new Set();
      for (const r of rows.slice(1)) {
        if (!r.some(Boolean)) continue;
        const k = k13(...r.slice(0, 6).map((x) => x ?? ''));
        if (!draft.has(k) || seen.has(k)) throw Error('Unknown or duplicate allocation: ' + r.slice(0, 6).join(' / '));
        seen.add(k);
        const vs = r.slice(6, 10).map(Number);
        if (vs.length !== 4 || vs.some((x) => !Number.isFinite(x) || x < 0) || vs[1] > 100) throw Error('Invalid numeric terms');
        changes.push([k, vs]);
      }
      setDraft((m) => { const n = new Map(m); for (const [k, vs] of changes) n.set(k, { ...n.get(k), ...Object.fromEntries(F13.map((x, i) => [x, vs[i]])) }); return n; });
      window.alert(changes.length + ' rows loaded for review. Click Save changes to commit.');
    } catch (err) { window.alert(err.message); }
  };
  const save = async () => {
    const changes = all.filter((g) => F13.some((k) => g[k] !== draft.get(g.k)[k]));
    if (!changes.length) return window.alert('No changes');
    if (changes.some((g) => g.dep > 0 || g.qvc > 0)) return window.alert('Existing milestone reached: rates locked to protect historical balances. Create a separate allocation for future candidates.');
    const reason = window.prompt('Reason for revision (applies to the selected allocation before milestones):');
    if (!reason?.trim() || !window.confirm('Apply revised terms to ' + changes.length + ' allocation(s)?')) return;
    const ops = [];
    for (const g of changes) {
      const n = draft.get(g.k), before = Object.fromEntries(F13.map((k) => [k, g[k]])), after = Object.fromEntries(F13.map((k) => [k, n[k]]));
      ops.push({ op: 'create', register: 'revisions13', data: { date: new Date().toISOString(), key: g.k, before, after, reason, role } });
      ops.push({ op: 'setKey', register: 'tradeRates13', key: g.k, data: after });
    }
    await commit(ops);
  };
  return (
    <div className="panel sheet13">
      <h2>Trade-wise commercial register</h2>
      <p>Edit yellow cells or upload Excel. Quantities come from recruitment records. Cost estimates are separate from recorded payables.</p>
      <div className="toolbar">
        <select value={co} onChange={(e) => setCo(e.target.value)}><option value="">All companies</option>{[...new Set(all.map((g) => g.c).filter(Boolean))].map((x) => <option key={x}>{x}</option>)}</select>
        <select value={ag} onChange={(e) => setAg(e.target.value)}><option value="">All agencies</option>{[...new Set(all.map((g) => g.a).filter(Boolean))].map((x) => <option key={x}>{x}</option>)}</select>
        <button onClick={() => downloadXlsx('Commercial_terms', [HEADS13, ...filtered.map((g) => [g.c, g.d, g.o, g.t, g.n, g.a, ...F13.map((k) => g[k])])])}>Export / template XLSX</button>
        <button onClick={() => file.current.click()}>Import XLSX</button><input type="file" accept=".xlsx" hidden ref={file} onChange={importXlsx} />
        <button className="primary" onClick={save}>Save changes</button>
        <button onClick={() => setHist(true)}>Rate history</button>
      </div>
      <div style={{ overflow: 'auto' }}>
        <table>
          <thead><tr>{['Company', 'Division / Order', 'Trade', 'Nationality', 'Agency', 'Allocated', 'Printed', 'Deployed', 'Rate', 'Advance %', 'Initial cost est.', 'Other cost est.', 'Earned'].map((x) => <th key={x}>{x}</th>)}</tr></thead>
          <tbody>{filtered.map((g) => (
            <tr key={g.k}>
              {[g.c, g.d + ' / ' + g.o, g.t, g.n, g.a, g.q, g.printed, g.dep].map((x, i) => <td key={i}>{x}</td>)}
              {F13.map((k) => <td key={k}><input type="number" min="0" max={k === 'advance' ? 100 : undefined} step=".01" defaultValue={g[k]} onChange={(e) => {
                const v = Number(e.target.value);
                if (e.target.value === '' || !Number.isFinite(v) || v < 0 || (k === 'advance' && v > 100)) return;
                setField(g.k, k, v);
              }} onBlur={(e) => { const v = Number(e.target.value); if (e.target.value === '' || !Number.isFinite(v) || v < 0 || (k === 'advance' && v > 100)) e.target.value = draft.get(g.k)[k]; }} /></td>)}
              <td>{fmt(g.dep * g.rate)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div>{hist && <Table headers={['Date', 'Allocation', 'Old terms', 'New terms', 'Reason']} rows={db.revisions13.slice().reverse().map((r) => [r.date, JSON.parse(r.key).join(' / '), JSON.stringify(r.before), JSON.stringify(r.after), r.reason])} />}</div>
    </div>
  );
}

/** Money Received (from an agency, allocated to companies) and Money Paid (to a payee), cash only (V6.10 – V6.12). */
function MoneyForm({ received }) {
  const { db, keyed, commit } = useV6();
  const rows = useMemo(() => ledger(db, keyed), [db, keyed]);
  const companies = [...new Set([...db.Clients.map((r) => r.Company), ...rows.map((r) => r.c)].filter(Boolean))];
  const agencies = [...new Set([...db.Agencies.map((r) => r.Agency), ...rows.map((r) => r.a)].filter(Boolean))];
  const blank = () => ({ date: today(), party: received ? agencies[0] ?? '' : '', amount: '', ref: '', remarks: '', alloc: [{ uid: Math.random(), company: '', amount: '' }] });
  const [f, setF] = useState(blank);
  const kind = received ? 'Received' : 'Paid';
  const save = async () => {
    const alloc0 = f.alloc;
    let alloc = alloc0.map((x) => ({ company: x.company, amount: num(x.amount) }));
    if (alloc0.length === 1 && alloc0[0].company && !alloc0[0].amount) alloc = [{ company: alloc0[0].company, amount: num(f.amount) }];
    if (!received && (!f.remarks.trim() || !f.ref.trim())) return window.alert('Enter actual payment purpose and cash acknowledgement reference.');
    const amount = num(f.amount), party = f.party.trim(), total = alloc.reduce((s, x) => s + x.amount, 0);
    if (!party || !f.date || amount <= 0 || alloc.some((x) => x.amount < 0) || total > amount + 0.00001) return window.alert('Check date, party, amount and allocations.');
    if (total < amount) alloc.push({ company: '', amount: amount - total });
    const ref = f.ref.trim();
    if (ref && db.cash69.some((x) => x.ref === ref && x.party === party && x.kind === kind)) return window.alert('Duplicate reference for this party.');
    if (await commit([{ op: 'create', register: 'cash69', data: { kind, party, date: f.date, amount, method: 'Cash', ref, remarks: f.remarks, alloc } }])) setF(blank());
  };
  const hist = db.cash69.filter((x) => x.kind === kind && x.module !== 'Professional'); // Professional Recruitment payments are listed below
  const payees = [...new Set(db.payables11.map((x) => x.name))];
  return (
    <>
      <h2>{received ? 'Money Received' : 'Money Paid'}</h2>
      <div className="toolbar">
        <label>Date<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label>{received ? 'Agency' : 'Payee / supplier'}
          {received ? <select value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })}>{agencies.map((a) => <option key={a}>{a}</option>)}</select>
            : <><input list="payees11" value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })} /><datalist id="payees11">{payees.map((p) => <option key={p}>{p}</option>)}</datalist></>}
        </label>
        <label>Total QAR<input type="number" min=".01" step=".01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label>Method<select value="Cash" onChange={() => {}}><option>Cash</option></select></label>
        <label>Reference<input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
        <label>Remarks<input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></label>
      </div>
      <div>
        {f.alloc.map((a) => (
          <div key={a.uid} className="toolbar">
            <select value={a.company} onChange={(e) => setF({ ...f, alloc: f.alloc.map((x) => (x.uid === a.uid ? { ...x, company: e.target.value } : x)) })}><option value="">Select company / unallocated</option>{companies.map((c) => <option key={c}>{c}</option>)}</select>
            <input type="number" min="0" step=".01" placeholder="Allocated QAR" value={a.amount} onChange={(e) => setF({ ...f, alloc: f.alloc.map((x) => (x.uid === a.uid ? { ...x, amount: e.target.value } : x)) })} />
            <button onClick={() => setF({ ...f, alloc: f.alloc.filter((x) => x.uid !== a.uid) })}>Remove</button>
          </div>
        ))}
      </div>
      <button onClick={() => setF({ ...f, alloc: [...f.alloc, { uid: Math.random(), company: '', amount: '' }] })}>+ Company allocation</button>{' '}
      <button className="primary" onClick={save}>Save transaction</button>
      <p className="note">Any unallocated receipt remains agency advance credit. No mandatory advance.</p>
      <Table headers={['Date', 'Party', 'Amount', 'Method', 'Reference', 'Allocation']} rows={hist.map((x) => [x.date, x.party, fmt(x.amount), x.method, x.ref, (x.alloc ?? []).map((a) => (a.company || 'Unallocated') + ': ' + fmt(a.amount)).join('; ')])} />
      {received && <PrReceipts />}
    </>
  );
}

function Payables() {
  const { db, keyed, commit } = useV6();
  const companies = [...new Set(ledger(db, keyed).map((r) => r.c).filter(Boolean))];
  const [f, setF] = useState({ name: '', company: companies[0] ?? '', date: today(), amount: '', purpose: '' });
  const [pf, setPf] = useState('');
  const paidOut = db.cash69.filter((x) => x.kind === 'Paid');
  const li = db.payables11.filter((x) => !pf || x.name === pf), ps = paidOut.filter((x) => !pf || x.party === pf);
  const keys = [...new Set([...li.map((x) => JSON.stringify([x.name, x.company])), ...ps.flatMap((x) => (x.alloc ?? []).map((a) => JSON.stringify([x.party, a.company])))])];
  const record = async () => {
    const name = f.name.trim(), amount = num(f.amount), purpose = f.purpose.trim();
    if (!name || !f.company || !f.date || amount <= 0 || !purpose) return window.alert('Complete all fields, including actual purpose and authorization reference.');
    if (await commit([{ op: 'create', register: 'payables11', data: { name, company: f.company, date: f.date, amount, purpose } }])) setF({ ...f, name: '', amount: '', purpose: '' });
  };
  return (
    <>
      <h2>Payable accounts</h2>
      <p>Record documented, authorized liabilities. Cash payments are entered once in Money Paid.</p>
      <div className="toolbar">
        <label>Payee<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>Company<select value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })}>{companies.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Date<input type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label>Amount QAR<input type="number" min=".01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label>Actual purpose / authorization reference<input value={f.purpose} onChange={(e) => setF({ ...f, purpose: e.target.value })} /></label>
        <button onClick={record}>Record liability</button>
      </div>
      <div className="toolbar"><select value={pf} onChange={(e) => setPf(e.target.value)}><option value="">All payees</option>{[...new Set([...db.payables11.map((x) => x.name), ...paidOut.map((x) => x.party)])].map((p) => <option key={p}>{p}</option>)}</select></div>
      <div>
        <Table headers={['Payee', 'Company', 'Incurred', 'Cash paid', 'Balance']} rows={keys.map((k) => {
          const [n, c] = JSON.parse(k), v = sum(li.filter((x) => x.name === n && x.company === c), (x) => num(x.amount)), b = sum(ps.filter((x) => x.party === n), (x) => sum((x.alloc ?? []).filter((a) => a.company === c), (a) => num(a.amount)));
          return [n, c || 'Unallocated', fmt(v), fmt(b), fmt(v - b)];
        })} />
        <h3>Liability history</h3>
        <Table headers={['Date', 'Payee', 'Company', 'Purpose / authorization', 'Amount']} rows={li.map((x) => [x.date, x.name, x.company, x.purpose, fmt(x.amount)])} />
        <h3>Payment history</h3>
        <Table headers={['Date', 'Payee', 'Amount', 'Reference', 'Remarks', 'Allocation']} rows={ps.map((x) => [x.date, x.party, fmt(x.amount), x.ref, x.remarks, (x.alloc ?? []).map((a) => a.company + ': ' + fmt(a.amount)).join('; ')])} />
      </div>
    </>
  );
}

function CashRegister() {
  const { db } = useV6();
  const a = db.cash69.filter((x) => x.method === 'Cash' && x.module !== 'Professional'); // overseas only
  return (
    <>
      <h2>Overseas cash register</h2>
      <Table headers={['Date', 'Party', 'Received', 'Paid', 'Reference']} rows={a.map((x) => [x.date, x.party, x.kind === 'Received' ? fmt(x.amount) : '', x.kind === 'Paid' ? fmt(x.amount) : '', x.ref])} />
      <p>Net recorded cash movement: QAR {fmt(sum(a, (x) => (x.kind === 'Received' ? num(x.amount) : -num(x.amount))))}</p>
      <small>Excludes opening balance and legacy payment register.</small>
    </>
  );
}

/** Finance Overview, Company Accounts, Agency Accounts, Collection Reports: company / agency balances (V6.11). */
function Accounts({ page }) {
  const { db, keyed } = useV6();
  const rows = useMemo(() => ledger(db, keyed), [db, keyed]);
  const [c, setC] = useState(''), [a, setA] = useState('');
  const companies = [...new Set(rows.map((r) => r.c).filter(Boolean))], agencies = [...new Set(rows.map((r) => r.a).filter(Boolean))];
  const rr = rows.filter((r) => (!c || r.c === c) && (!a || r.a === a));
  const h = ['Company / Agency', 'Allocated', 'Printed', 'Deployed', 'Printed value', 'Earned', 'Due', 'Received', 'Balance'];
  const data = summary(rr, 'pair').map((g) => {
    let printed = 0, value = 0;
    for (const r of rr.filter((x) => x.c + ' / ' + x.a === g.name)) {
      if (!r.o) continue;
      const n = db['Visa Processing'].filter((x) => x.Company === r.c && x.Agency === r.a && x['Order ID'] === r.o && (x['Visa number'] || ['Visa printed', 'Flight booked', 'Deployed'].includes(x.Status))).length;
      printed += n; value += n * r.rate;
    }
    return [g.name, g.q, printed, g.d, fmt(value), fmt(g.earned), fmt(g.due), fmt(g.received), fmt(g.due - g.received)];
  });
  const paid = (co) => sum(db.cash69.filter((x) => x.kind === 'Paid'), (x) => sum((x.alloc ?? []).filter((al) => !co || al.company === co), (al) => num(al.amount)));
  const cs = [...new Set(rr.map((r) => r.c).filter(Boolean))];
  return (
    <>
      <h2>{page}</h2>
      <div className="toolbar">
        <select value={c} onChange={(e) => setC(e.target.value)}><option value="">All companies</option>{companies.map((x) => <option key={x}>{x}</option>)}</select>
        <select value={a} onChange={(e) => setA(e.target.value)}><option value="">All agencies</option>{agencies.map((x) => <option key={x}>{x}</option>)}</select>
        <button onClick={() => downloadCsv(page + '.csv', [h, ...data], '\n')}>Export CSV</button>
      </div>
      <div>
        <Table headers={h} rows={data} />
        {page !== 'Agency Accounts' && (
          <>
            <h3>Internal company results</h3>
            <Table headers={['Company', 'Earned revenue', 'Recorded liabilities', 'Cash paid', 'Surplus before other costs']} rows={cs.map((co) => {
              const earned = sum(rr.filter((r) => r.c === co), (r) => r.earned), cost = sum(db.payables11.filter((x) => x.company === co), (x) => num(x.amount));
              return [co, fmt(earned), fmt(cost), fmt(paid(co)), fmt(earned - cost)];
            })} />
            <small>Company-wide liabilities are not allocated by agency. Surplus excludes other costs; existing estimates remain in Financial Terms.</small>
          </>
        )}
      </div>
    </>
  );
}
