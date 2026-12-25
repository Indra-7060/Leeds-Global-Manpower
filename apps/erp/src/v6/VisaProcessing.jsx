import { useCallback, useEffect, useMemo, useState } from 'react';
import { useToast } from '@lgm/shared';
import { useV6 } from './store';
import { FLIGHT_STATUSES, VISA_STATUSES } from './schema';
import { val } from './util';
import { Dialog, EditDialog, ViewRecord } from './Register';
import { F as VF, VC, VCM } from './vcRules';

/**
 * Corporate → Visa Processing workflow (server: services/visaProcessing.ts and services/visaReminders.ts):
 *  • Add Record — Order ID first (searchable by order, company, agency), the order's trade lines with their allocated agencies,
 *    the Order Summary, then candidates (from Candidate Visa Data Management with checkboxes, or typed in) added in one operation;
 *    Candidate IDs are given by the server.
 *  • Import Excel (.xlsx) — the Candidate Visa Data Management workbook: preview, order line per company / agency / trade, import.
 *  • Filters of the Visa Processing list, and the Visa & Deployment Reminders (dashboard + list).
 */
export const LINK = { line: 'Job Order Line ID', agency: 'Agency ID', candidate: 'Visa Candidate ID' };
const s = (v) => (v === null || v === undefined ? '' : String(v).trim());
const low = (v) => s(v).toLowerCase().replace(/\s+/g, ' ');
const same = (a, b) => low(a) === low(b);
const sameTrade = (a, b) => { const x = low(a).replace(/s$/, ''), y = low(b).replace(/s$/, ''); return !!x && (x === y || (['labor', 'labour'].includes(x) && ['labor', 'labour'].includes(y))); };
const pp = (v) => s(v).replace(/\s+/g, '').toUpperCase();
const comboKey = (c) => (c ? `${c.lineId}:${c.agencyId}` : '');
const fromKey = (k) => { const [lineId, agencyId] = String(k).split(':').map(Number); return lineId && agencyId ? { lineId, agencyId } : null; };
const comboLabel = (lines, c) => {
  const l = lines.find((x) => x.lineId === c.lineId), a = l?.agencies.find((x) => x.agencyId === c.agencyId);
  return l && a ? `${l.orderId} · ${l.trade} (${l.nationality}) · ${a.agency} — ${a.remaining} of ${a.allocated} left · ${l.company}` : '';
};

function useLines() {
  const { api } = useV6();
  const [state, setState] = useState({ lines: null, error: '' });
  useEffect(() => { api.get('/v6/visa-processing/lines').then((b) => setState({ lines: b.lines, error: '' })).catch((e) => setState({ lines: [], error: e.message })); }, [api]);
  return state;
}

/** The order's details (compact, expandable). */
function OrderSummary({ line, agency }) {
  const d = line.details;
  const extra = Object.entries(d).filter(([k, v]) => v && !['Selection method', 'Approval number', 'Approval date', 'Sponsor ID'].includes(k));
  return (
    <div className="vp-summary">
      <div className="vp-sum-grid">
        {[['Company', line.company], ['Division', line.division], ['Order ID', line.orderId], ['Trade', line.trade], ['Nationality', line.nationality], ['Agency', agency?.agency],
          ['Required quantity', agency ? `${agency.allocated} (line ${line.quantity})` : line.quantity], ['Filled', agency ? agency.processed : line.processed], ['Remaining vacancies', agency ? agency.remaining : line.remaining],
          ['Selection method', d['Selection method']], ['Approval number', d['Approval number']], ['Approval date', d['Approval date']], ['Sponsor ID', d['Sponsor ID']]].map(([k, v]) => <div key={k}><small>{k}</small><b>{v === '' || v === undefined ? '—' : v}</b></div>)}
      </div>
      {extra.length > 0 && (
        <details><summary>Order Summary — more recruitment details</summary>
          <div className="vp-sum-grid">{extra.map(([k, v]) => <div key={k}><small>{k === 'Age range' ? 'Age' : k}</small><b>{v}</b></div>)}</div>
        </details>
      )}
    </div>
  );
}

const MANUAL = ['Name', 'Passport', 'Date of birth', 'Passport expiry', 'Visa number', 'Visa expiry', 'Remarks'];
const blankManual = () => Object.fromEntries(MANUAL.map((k) => [k, '']));

/** Visa Processing → Add Record. */
export function VisaAddForm({ onClose }) {
  const { api, db, reload } = useV6();
  const toast = useToast();
  const { lines, error } = useLines();
  const [q, setQ] = useState('');
  const [orderKey, setOrderKey] = useState('');
  const [combo, setCombo] = useState('');
  const [allTrades, setAllTrades] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [manual, setManual] = useState([]);
  const [status, setStatus] = useState('Selected');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [msg, setMsg] = useState('');

  const orders = useMemo(() => {
    const m = new Map();
    for (const l of lines ?? []) {
      const k = low(l.company) + '|' + low(l.orderId);
      if (!m.has(k)) m.set(k, { key: k, company: l.company, division: l.division, orderId: l.orderId, lines: [] });
      m.get(k).lines.push(l);
    }
    return [...m.values()];
  }, [lines]);
  const found = orders.filter((o) => !q || [o.orderId, o.company, o.division, ...o.lines.flatMap((l) => [l.trade, l.nationality, ...l.agencies.map((a) => a.agency)])].join(' ').toLowerCase().includes(q.toLowerCase()));
  const order = orders.find((o) => o.key === orderKey) ?? null;
  const combos = order ? order.lines.flatMap((l) => l.agencies.map((a) => ({ l, a }))) : [];
  const chooseOrder = (o) => {
    setOrderKey(o.key); setPicked(new Set()); setResult(null); setMsg('');
    const c = o.lines.flatMap((l) => l.agencies.map((a) => ({ lineId: l.lineId, agencyId: a.agencyId })));
    setCombo(c.length === 1 ? comboKey(c[0]) : ''); // one valid trade line → chosen automatically
  };
  const sel = fromKey(combo), line = sel && order?.lines.find((l) => l.lineId === sel.lineId), agency = line?.agencies.find((a) => a.agencyId === sel.agencyId);

  // candidates of Candidate Visa Data Management for this company + agency (+ trade), not yet in Visa Processing
  const clientName = (id) => db.Clients.find((c) => c.id === Number(id))?.Company;
  const inVp = (c) => db['Visa Processing'].some((v) => Number(v[LINK.candidate]) === c.id || (s(v.Passport) && pp(v.Passport) === pp(c[VF.passport])));
  const pool = line && agency ? db[VC].filter((c) => Number(c['Agency ID']) === agency.agencyId && same(clientName(c['Company ID']) ?? c[VF.company], line.company) && (!s(c[VF.nationality]) || same(c[VF.nationality], line.nationality))) : [];
  const offered = pool.filter((c) => !inVp(c) && (allTrades || sameTrade(c[VF.category], line?.trade)));
  const already = pool.filter(inVp).length;
  const toggle = (id) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = offered.length > 0 && offered.every((c) => picked.has(c.id));
  const typed = manual.filter((m) => s(m.Name));
  const adding = [...picked].filter((id) => offered.some((c) => c.id === id)).length + typed.length;

  const save = async (e) => {
    e.preventDefault();
    setMsg('');
    if (!sel || !line || !agency) { setMsg('Select the Order ID, then its trade line and agency.'); return; }
    if (!adding) { setMsg('Select candidates or enter at least one candidate.'); return; }
    if (manual.some((m) => !s(m.Name) && MANUAL.some((k) => s(m[k])))) { setMsg('Enter the name of every typed candidate (or remove the row).'); return; }
    if (agency.remaining < adding && !window.confirm(`This adds ${adding} candidate(s); ${agency.remaining} vacancy(ies) remain for ${agency.agency} on the ${line.trade} line. Add them anyway?`)) return;
    setBusy(true);
    try {
      const b = await api.post('/v6/visa-processing/add', { lineId: sel.lineId, agencyId: sel.agencyId, status, candidateIds: [...picked].filter((id) => offered.some((c) => c.id === id)), manual: typed.map((m) => ({ ...m, Name: s(m.Name) })) });
      await reload();
      if (b.created.length) toast(`${b.created.length} candidate(s) added to Visa Processing`);
      if (!b.skipped.length) { onClose(); return; }
      setResult(b); setPicked(new Set()); setManual([]);
    } catch (err) { setMsg(err.message); }
    setBusy(false);
  };

  return (
    <form className="vp-form" onSubmit={save} noValidate>
      <h2>Add Visa Processing</h2>
      {error && <p className="vc-err-box">{error}</p>}
      <section>
        <label className="vp-order-search">Order ID *
          <input autoFocus placeholder="Search by Order ID, company, agency or trade" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search Order ID" />
        </label>
        {lines === null ? <p className="note">Loading job orders…</p> : !orders.length ? <p className="note">No job orders yet. Add the order in Overseas Recruitment → Job Orders first.</p> : (
          <div className="vp-orders" role="listbox" aria-label="Job orders">
            {found.slice(0, 50).map((o) => (
              <button type="button" role="option" aria-selected={o.key === orderKey} key={o.key} className={o.key === orderKey ? 'on' : ''} onClick={() => chooseOrder(o)}>
                <b>{o.orderId}</b> · {o.company}{o.division ? ` (${o.division})` : ''}<small>{o.lines.map((l) => `${l.trade} ${l.quantity}`).join(' · ')} · {[...new Set(o.lines.flatMap((l) => l.agencies.map((a) => a.agency)))].join(', ') || 'no agency allocated'}</small>
              </button>
            ))}
            {!found.length && <p className="note">No order matches “{q}”.</p>}
          </div>
        )}
      </section>

      {order && (
        <section>
          <h3>Trade lines of {order.orderId}</h3>
          <div className="table-wrap">
            <table className="vp-lines">
              <thead><tr><th></th><th>Trade</th><th>Nationality</th><th>Agency</th><th>Required</th><th>Processed</th><th>Remaining</th></tr></thead>
              <tbody>
                {combos.map(({ l, a }) => {
                  const k = comboKey({ lineId: l.lineId, agencyId: a.agencyId });
                  return (
                    <tr key={k} className={k === combo ? 'on' : ''} onClick={() => { setCombo(k); setPicked(new Set()); }}>
                      <td><input type="radio" name="vp-line" checked={k === combo} onChange={() => { setCombo(k); setPicked(new Set()); }} aria-label={`${l.trade} ${a.agency}`} /></td>
                      <td>{l.trade}</td><td>{l.nationality}</td><td>{a.agency}</td><td>{a.allocated}</td><td>{a.processed}</td><td><b className={a.remaining ? '' : 'vp-full'}>{a.remaining}</b></td>
                    </tr>
                  );
                })}
                {order.lines.filter((l) => !l.agencies.length).map((l) => <tr key={l.lineId} className="vp-off"><td></td><td>{l.trade}</td><td>{l.nationality}</td><td colSpan={4}>No agency allocated — allocate one in Job Orders → Agency allocations</td></tr>)}
              </tbody>
            </table>
          </div>
          {!combo && combos.length > 1 && <p className="note">Select the trade line and agency for these candidates.</p>}
        </section>
      )}

      {line && agency && (
        <>
          <OrderSummary line={line} agency={agency} />
          <section>
            <h3>Candidates from Candidate Visa Data Management</h3>
            <p className="note" style={{ margin: '4px 0' }}>{line.company} · {agency.agency}{allTrades ? '' : ` · ${line.trade}`}{already ? ` · ${already} already in Visa Processing` : ''}</p>
            <label className="vp-inline"><input type="checkbox" checked={allTrades} onChange={(e) => setAllTrades(e.target.checked)} /> Show candidates of other trades of this agency</label>
            {offered.length ? (
              <div className="table-wrap">
                <table className="vp-cands">
                  <thead><tr><th><input type="checkbox" checked={allOn} aria-label="Select all" onChange={(e) => setPicked(e.target.checked ? new Set(offered.map((c) => c.id)) : new Set())} /> All</th><th>Name</th><th>Passport</th><th>Category</th><th>Nationality</th><th>Visa number</th><th>Flight</th></tr></thead>
                  <tbody>{offered.map((c) => (
                    <tr key={c.id} onClick={() => toggle(c.id)}>
                      <td><input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${c[VF.name]}`} /></td>
                      <td>{c[VF.name]}</td><td>{c[VF.passport]}</td><td>{c[VF.category]}</td><td>{c[VF.nationality]}</td><td>{c[VF.visa]}</td><td>{c[VF.flight]}{c[VF.flightDate] ? ` ${c[VF.flightDate]}` : ''}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="note">No candidate of this company and agency{allTrades ? '' : ' for this trade'} is waiting in Candidate Visa Data Management. Enter candidates below.</p>}
          </section>
          <section>
            <h3>Enter candidates manually</h3>
            {manual.map((m, i) => (
              <div key={i} className="vp-manual">
                {MANUAL.map((k) => <label key={k}>{k}{k === 'Name' ? ' *' : ''}<input type={/date|expiry/i.test(k) ? 'date' : 'text'} value={m[k]} onChange={(e) => setManual((ms) => ms.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))} /></label>)}
                <button type="button" onClick={() => setManual((ms) => ms.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
            <button type="button" onClick={() => setManual((ms) => [...ms, blankManual()])}>+ Add candidate manually</button>
            <p className="note" style={{ margin: '6px 0 0' }}>Candidate IDs are created automatically when you save.</p>
          </section>
          <label className="vp-inline">Visa status for these candidates <select value={status} onChange={(e) => setStatus(e.target.value)}>{VISA_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></label>
        </>
      )}
      {result && (
        <div className="pr-warn" role="status">
          <b>{result.created.length} added{result.created.length ? `: ${result.created.map((c) => c.id).join(', ')}` : ''}. {result.skipped.length} not added:</b>
          <ul>{result.skipped.map((x, i) => <li key={i}>{x.name} — {x.reason}</li>)}</ul>
        </div>
      )}
      {msg && <p className="vc-err-box" role="alert">{msg}</p>}
      <div className="toolbar" style={{ marginTop: 16 }}>
        <button type="submit" className="primary" disabled={busy || !agency}>{busy ? 'Adding…' : `Add ${adding || ''} candidate${adding === 1 ? '' : 's'} to Visa Processing`}</button>
        <button type="button" onClick={onClose} disabled={busy}>{result ? 'Close' : 'Cancel'}</button>
      </div>
    </form>
  );
}

/* ── Import Excel (.xlsx) ── */
const STATUS_TAG = { invalid: ['Invalid', 'overdue'], duplicate: ['Duplicate in file', 'fee'], unmatched: ['Order line needed', 'fee'], skip: ['Already in Visa Processing — will be skipped', 'pending'], update: ['Already in Visa Processing — will be updated', 'partial'], new: ['New in Visa Processing', 'paid'] };

export function VpImport({ onClose }) {
  const { api, reload } = useV6();
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [pv, setPv] = useState(null);
  const [mapping, setMapping] = useState({});
  const [existing, setExisting] = useState('update');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState(null);
  const [show, setShow] = useState('');

  const load = async (f) => {
    setFile(f); setPv(null); setDone(null); setMsg('');
    if (!f) return;
    if (!/\.xlsx$/i.test(f.name)) { setMsg('Choose an Excel workbook (.xlsx).'); return; }
    setBusy(true);
    try {
      const fd = new FormData(); fd.append('file', f);
      const b = await api.upload('/v6/visa-processing/import/preview', fd);
      setPv(b);
      setMapping(Object.fromEntries(b.groups.filter((g) => g.auto).map((g) => [g.key, comboKey(g.auto)])));
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const stateOf = (r) => (r.error ? 'invalid' : r.duplicate ? 'duplicate' : !mapping[r.group] ? 'unmatched' : r.vpId ? existing : 'new');
  const counts = useMemo(() => {
    if (!pv) return null;
    const c = { total: pv.rows.length, newC: 0, existingC: 0, newVc: 0, duplicate: 0, invalid: 0, unmatched: 0, ready: 0 };
    for (const r of pv.rows) {
      const st = stateOf(r);
      if (st === 'invalid') c.invalid++; else if (st === 'duplicate') c.duplicate++;
      else { if (r.vpId) c.existingC++; else c.newC++; if (!r.vcId) c.newVc++; if (st === 'unmatched') c.unmatched++; else if (st !== 'skip') c.ready++; }
    }
    return c;
  }, [pv, mapping, existing]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async () => {
    if (!pv || !counts.ready) return;
    if (!window.confirm(`Import ${counts.ready} record(s) into Visa Processing?${counts.unmatched ? `\n${counts.unmatched} row(s) without an order line are left out.` : ''}`)) return;
    setBusy(true); setMsg('');
    try {
      const fd = new FormData(); fd.append('file', file);
      fd.append('mapping', JSON.stringify(Object.fromEntries(Object.entries(mapping).filter(([, v]) => v).map(([k, v]) => [k, fromKey(v)]))));
      fd.append('existing', existing);
      const b = await api.upload('/v6/visa-processing/import', fd);
      await reload();
      setDone(b);
      toast(`Excel imported: ${b.created} added, ${b.updated} updated`);
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };
  const rowsShown = pv ? pv.rows.filter((r) => !show || stateOf(r) === show || (show === 'existing' && r.vpId && !r.error && !r.duplicate) || (show === 'new' && !r.vpId && !r.error && !r.duplicate)) : [];
  const keyRow = pv ? Object.fromEntries(pv.rows.map((r) => [r.key, r])) : {};
  return (
    <div className="vp-form">
      <h2>Import Excel into Visa Processing</h2>
      <p className="note" style={{ marginTop: 0 }}>Use a workbook made by Candidate Visa Data Management → Generate Excel (Master File, agency, company or filtered export; every worksheet is read). Nothing is saved until you press Import.</p>
      <label>Excel workbook (.xlsx) <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => load(e.target.files[0] ?? null)} disabled={busy} /></label>
      {busy && !pv && <p className="note">Reading the workbook…</p>}
      {msg && <p className="vc-err-box" role="alert">{msg}</p>}
      {pv && !done && (
        <>
          <p className="note">{pv.file} · {pv.sheets.length} worksheet(s): {pv.sheets.join(', ')}</p>
          <div className="cards pr-sum">
            {[['Total records', counts.total, ''], ['New in Visa Processing', counts.newC, 'new'], ['Already in Visa Processing', counts.existingC, 'existing'], ['Duplicate records', counts.duplicate, 'duplicate'], ['Invalid records', counts.invalid, 'invalid'], ['Unmatched recruitment records', counts.unmatched, 'unmatched'], ['Ready to import', counts.ready, '']]
              .map(([l, v, k]) => <button type="button" key={l} className={'card' + (show === k && k ? ' card-red' : '')} onClick={() => setShow(show === k ? '' : k)}>{l}<b>{v}</b></button>)}
          </div>
          <p className="note" style={{ marginTop: 0 }}>{counts.newVc} of these candidate(s) are not yet in Candidate Visa Data Management and will be added there too; the others are already there and are linked.</p>
          <h3>Order line for each company, agency and trade</h3>
          <div className="table-wrap">
            <table className="vp-map">
              <thead><tr><th>Company</th><th>Agency</th><th>Trade</th><th>Rows</th><th>Order ID and trade line</th></tr></thead>
              <tbody>{pv.groups.map((g) => {
                const other = pv.lines.flatMap((l) => l.agencies.map((a) => ({ lineId: l.lineId, agencyId: a.agencyId }))).filter((c) => !g.suggestions.some((x) => comboKey(x) === comboKey(c)));
                return (
                  <tr key={g.key} className={mapping[g.key] ? '' : 'vp-need'}>
                    <td>{g.company || '—'}</td><td>{g.agency || '—'}</td><td>{g.category || '—'}</td><td>{g.rows}</td>
                    <td>
                      <select value={mapping[g.key] ?? ''} onChange={(e) => setMapping((m) => ({ ...m, [g.key]: e.target.value }))} aria-label={`Order line for ${g.company} ${g.agency} ${g.category}`}>
                        <option value="">{g.suggestions.length ? 'Select the order line…' : 'No matching order line — select one…'}</option>
                        {g.suggestions.length > 0 && <optgroup label="Matching this company">{g.suggestions.map((c) => <option key={comboKey(c)} value={comboKey(c)}>{comboLabel(pv.lines, c)}</option>)}</optgroup>}
                        {other.length > 0 && <optgroup label="Other order lines">{other.map((c) => <option key={comboKey(c)} value={comboKey(c)}>{comboLabel(pv.lines, c)}</option>)}</optgroup>}
                      </select>
                      {g.auto && mapping[g.key] === comboKey(g.auto) && <small className="vp-auto"> matched automatically</small>}
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <p className="note">A different company, agency or nationality than the chosen line is refused for that row. Companies, agencies and job orders are never created by the import.</p>
          <fieldset className="vp-existing"><legend>Candidates already in Visa Processing</legend>
            <label><input type="radio" checked={existing === 'update'} onChange={() => setExisting('update')} /> Update them with the filled cells of the workbook (empty cells never clear saved values)</label>
            <label><input type="radio" checked={existing === 'skip'} onChange={() => setExisting('skip')} /> Skip them</label>
          </fieldset>
          <h3>Rows{show ? ` — ${show}` : ''} ({rowsShown.length})</h3>
          <div className="table-wrap vp-rows">
            <table>
              <thead><tr><th>Sheet / row</th><th>Status</th><th>Name</th><th>Passport</th><th>Visa number</th><th>Nationality</th><th>Category</th><th>Agency</th><th>QVC date</th><th>Flight</th><th>Problem</th></tr></thead>
              <tbody>{rowsShown.slice(0, 300).map((r) => {
                const [label, tone] = STATUS_TAG[stateOf(r)];
                return <tr key={r.key}><td>{r.sheet} / {r.row}</td><td><span className={'pr-tag pr-tag-' + tone}>{label}</span></td><td>{r.data[VF.name]}</td><td>{r.data[VF.passport]}</td><td>{r.data[VF.visa]}</td><td>{r.data[VF.nationality]}</td><td>{r.data[VF.category]}</td><td>{r.data[VF.agency]}</td><td>{r.data[VF.qvcDate]}</td><td>{r.data[VF.flight]} {r.data[VF.flightDate]}</td><td>{r.error || (r.duplicate ? 'Same passport earlier in the workbook' : '')}</td></tr>;
              })}</tbody>
            </table>
            {rowsShown.length > 300 && <p className="note">First 300 rows shown.</p>}
          </div>
        </>
      )}
      {done && (
        <div className="pr-warn" role="status" style={{ background: '#f1fbf5', borderColor: '#bfe5cf', color: '#1b5e3b' }}>
          <b>Import finished: {done.created} added to Visa Processing, {done.updated} updated, {done.candidatesCreated} new and {done.candidatesUpdated} updated in Candidate Visa Data Management, {done.skipped.length} skipped.</b>
          {done.skipped.length > 0 && <ul>{done.skipped.slice(0, 100).map((x) => <li key={x.key}>{x.key.replace('!', ' / row ')}{keyRow[x.key] ? ` (${keyRow[x.key].data[VF.name]})` : ''} — {x.reason}</li>)}</ul>}
        </div>
      )}
      <div className="toolbar" style={{ marginTop: 16 }}>
        {pv && !done && <button className="primary" disabled={busy || !counts.ready} onClick={run}>{busy ? 'Importing…' : `Import ${counts.ready} record(s)`}</button>}
        <button onClick={onClose} disabled={busy}>{done ? 'Close' : 'Cancel'}</button>
      </div>
    </div>
  );
}

/* ── Filters of the Visa Processing list ── */
export const VP_BLANK = { 'Order ID': '', Company: '', Agency: '', Trade: '', Nationality: '', name: '', cid: '', passport: '', visa: '', Status: '', 'QVC status': '', flight: '', flightFrom: '', flightTo: '', visaFrom: '', visaTo: '', ppFrom: '', ppTo: '' };
const flightOf = (db, r) => { const f = db['Flight & Deployment'].filter((x) => same(x['Candidate ID'], r['Candidate ID'])); return f[f.length - 1] ?? null; };
const inRange = (v, from, to) => (!from || (v && v >= from)) && (!to || (v && v <= to));
export function vpMatch(db, r, f) {
  for (const k of ['Order ID', 'Company', 'Agency', 'Trade', 'Nationality', 'Status', 'QVC status']) if (f[k] && val(r, k) !== f[k]) return false;
  const has = (k, field) => !f[k] || val(r, field).toLowerCase().includes(f[k].toLowerCase());
  if (!has('name', 'Name') || !has('cid', 'Candidate ID') || !has('passport', 'Passport') || !has('visa', 'Visa number')) return false;
  if (f.flight || f.flightFrom || f.flightTo) {
    const fl = flightOf(db, r);
    if (f.flight && (f.flight === 'No flight' ? !!fl : fl?.Status !== f.flight)) return false;
    if ((f.flightFrom || f.flightTo) && !inRange(fl?.Departure, f.flightFrom, f.flightTo)) return false;
  }
  if (!inRange(val(r, 'Visa expiry'), f.visaFrom, f.visaTo) && (f.visaFrom || f.visaTo)) return false;
  if (!inRange(val(r, 'Passport expiry'), f.ppFrom, f.ppTo) && (f.ppFrom || f.ppTo)) return false;
  return true;
}
export function VpFilters({ db, rows, f, set, clear }) {
  const opts = (k) => [...new Set(rows.map((r) => val(r, k)).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sel = (k, label, list) => <label key={k}>{label}<select value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)}><option value="">All</option>{list.map((x) => <option key={x}>{x}</option>)}</select></label>;
  const txt = (k, label) => <label key={k}>{label}<input value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} placeholder="Contains…" /></label>;
  const range = (a, b, label) => <label key={a} className="vp-range">{label}<span><input type="date" value={f[a] ?? ''} onChange={(e) => set(a, e.target.value)} aria-label={label + ' from'} /> – <input type="date" value={f[b] ?? ''} onChange={(e) => set(b, e.target.value)} aria-label={label + ' to'} /></span></label>;
  const active = Object.entries(f).filter(([, v]) => v).length;
  return (
    <details className="vp-filters" open={active > 0 || undefined}>
      <summary>Filters{active ? ` (${active} active)` : ''}</summary>
      <div className="vp-filter-grid">
        {sel('Order ID', 'Order ID', opts('Order ID'))}{sel('Company', 'Company', opts('Company'))}{sel('Agency', 'Agency', opts('Agency'))}{sel('Trade', 'Trade', opts('Trade'))}{sel('Nationality', 'Nationality', opts('Nationality'))}
        {txt('name', 'Candidate name')}{txt('cid', 'Candidate ID')}{txt('passport', 'Passport number')}{txt('visa', 'Visa number')}
        {sel('Status', 'Visa status', [...new Set([...VISA_STATUSES, ...opts('Status')])])}{sel('QVC status', 'QVC status', [...new Set(['Pending', 'Paid', ...opts('QVC status')])])}{sel('flight', 'Flight status', [...FLIGHT_STATUSES, 'No flight'])}
        {range('flightFrom', 'flightTo', 'Flight date')}{range('visaFrom', 'visaTo', 'Visa expiry')}{range('ppFrom', 'ppTo', 'Passport expiry')}
      </div>
      {active > 0 && <button type="button" onClick={clear}>Clear all filters</button>}
    </details>
  );
}

const Item = ({ k, v }) => <div><small>{k}</small><b>{v || '—'}</b></div>;
/** View → the candidate's Candidate Visa Data, QVC appointment and flight (fields Visa Processing itself does not have). */
export function VpLinked({ row }) {
  const { db } = useV6();
  const vc = db[VC].find((c) => c.id === Number(row[LINK.candidate])) ?? db[VC].find((c) => s(row.Passport) && pp(c[VF.passport]) === pp(row.Passport));
  const q = db['QVC Appointments'].find((x) => same(x['Candidate ID'], row['Candidate ID'])), fl = flightOf(db, row);
  return (
    <div style={{ gridColumn: '1/-1' }} className="vp-linked">
      <b>Order line</b> <small>{row[LINK.line] ? 'linked to the job order line and agency (company, order, trade, nationality and agency follow the order)' : 'not linked to a job order line (older entry)'}</small>
      {vc && <><h4>Candidate Visa Data Management</h4><div className="vp-sum-grid">{[['I.O.L', VF.iol], ['S.O.L', VF.sol], ['Apply visa', VF.apply], ['Category', VF.category], ['QVC date', VF.qvcDate], ['QVC update', VF.qvcUpdate], ['MER', VF.mer], ['MOI details', VF.moi], ['Flight date', VF.flightDate], ['Flight', VF.flight], ['Update of email', VF.email], ['Remarks', VF.remarks]].map(([k, f]) => <Item key={k} k={k} v={vc[f]} />)}</div></>}
      {q && <><h4>QVC appointment</h4><div className="vp-sum-grid"><Item k="Appointment date" v={q['Appointment date']} /><Item k="Centre" v={q.Centre} /><Item k="Medical status" v={q['Medical status']} /><Item k="QVC status" v={q['QVC status']} /></div></>}
      {fl && <><h4>Flight & Deployment</h4><div className="vp-sum-grid"><Item k="Departure" v={fl.Departure} /><Item k="Flight" v={[fl.Airline, fl['Flight number']].filter(Boolean).join(' ')} /><Item k="Status" v={fl.Status} /><Item k="Arrival" v={fl.Arrival} /></div></>}
    </div>
  );
}

/* ── Visa & Deployment Reminders ── */
export const REMINDERS_PAGE = 'Visa & Deployment Reminders';
const BUCKETS = [['upcoming', 'Upcoming', 'Reminder date in the next 7 days', 'blue', '📅'], ['today', 'Due Today', 'Reminder date reached', 'orange', '⏰'], ['overdue', 'Overdue', 'Date passed, still open', 'red', '⚠️']];
const TYPES = ['Flight', 'QVC Appointment', 'Visa Expiry', 'Passport Expiry', 'Ready to Print', 'Warranty Expiry'];
export function useReminders() {
  const { api, db } = useV6();
  const [state, setState] = useState({ items: null, today: '', error: '' });
  const load = useCallback(() => api.get('/v6/reminders').then((b) => setState({ items: b.items, today: b.today, error: '' })).catch((e) => setState({ items: [], today: '', error: e.message })), [api]);
  useEffect(() => { load(); }, [load, db]); // recalculated after every save (db reloads)
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const t = setInterval(tick, 60000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(t); window.removeEventListener('focus', tick); };
  }, [load]);
  return { ...state, reload: load };
}
/** Dashboard → "Visa & Deployment Reminders" (same design as Payment Reminders). */
export function VisaReminders({ onShow }) {
  const { items, error } = useReminders();
  return (
    <div className="panel"><h2>Visa &amp; Deployment Reminders</h2>
      {error && <p className="note">{error}</p>}
      <div className="cards">
        {BUCKETS.map(([k, label, hint, tone, icon]) => {
          const rows = (items ?? []).filter((r) => r.bucket === k);
          const flights = rows.filter((r) => r.type === 'Flight').length;
          return (
            <button key={k} type="button" className={'card pr-card pr-' + tone} onClick={() => onShow(REMINDERS_PAGE, { f: k })}>
              <span className="pr-icon" aria-hidden="true">{icon}</span>{label}<small>{hint}</small>
              <b>{items ? rows.length : '…'}</b><span className="pr-amt">{items ? `${flights} flight reminder${flights === 1 ? '' : 's'}` : 'Loading…'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
const REG_OF = { 'Visa Processing': 'Visa Processing', 'Flight & Deployment': 'Flight & Deployment', 'QVC Appointments': 'QVC Appointments', Warranty: 'Warranty' };
const fmtD = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : d || '—');
const daysText = (r) => (r.days === null ? (r.date ? `since ${fmtD(r.date)}` : 'now') : r.days < 0 ? `${-r.days} day${r.days === -1 ? '' : 's'} overdue` : r.days === 0 ? 'today' : `${r.days} day${r.days === 1 ? '' : 's'} left`);

/** Visa Processing → Visa & Deployment Reminders: the list behind the dashboard counts. */
export function VisaRemindersPage({ quick, onShow }) {
  const { db, api } = useV6();
  const toast = useToast();
  const { items, today, error, reload } = useReminders();
  const blank = { bucket: '', type: '', company: '', agency: '', status: '', from: '', to: '', q: '' };
  const [f, setF] = useState(() => ({ ...blank, bucket: BUCKETS.some((b) => b[0] === quick) ? quick : '' }));
  const [open, setOpen] = useState(null); // { page, row, edit }
  const [busy, setBusy] = useState('');
  const all = items ?? [];
  const opts = (k) => [...new Set(all.map((r) => r[k]).filter(Boolean))].sort();
  const rows = all.filter((r) => (!f.bucket || r.bucket === f.bucket) && (!f.type || r.type === f.type) && (!f.company || r.company === f.company) && (!f.agency || r.agency === f.agency) && (!f.status || r.status === f.status)
    && (!f.from || (r.date && r.date >= f.from)) && (!f.to || (r.date && r.date <= f.to)) && (!f.q || [r.name, r.candidateId, r.company, r.agency, r.orderId, r.trade, r.type].join(' ').toLowerCase().includes(f.q.toLowerCase())));
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const view = (r) => {
    if (r.register === VC) { onShow(VCM, { f: 'manage' }); return; }
    const page = REG_OF[r.register], row = page && db[page].find((x) => x.id === r.recordId);
    if (row) setOpen({ page, row }); else window.alert('The linked record is not available any more. Reload the page.');
  };
  const markDone = async (r) => {
    if (!window.confirm(`Mark this ${r.type} reminder for ${r.name || r.candidateId} as done?`)) return;
    setBusy(r.key);
    try { await api.post('/v6/reminders/done', { key: r.key }); toast('Reminder marked done'); await reload(); } catch (e) { window.alert(e.message); }
    setBusy('');
  };
  return (
    <div className="panel">
      <p className="note" style={{ marginTop: 0 }}>Today (Qatar): {fmtD(today)} · Flight and QVC reminders 1 day before · Visa expiry 30 / 15 / 7 days · Passport expiry 180 / 90 days · Warranty expiry 30 / 7 days · Ready to print as soon as the status is reached.</p>
      {error && <p className="vc-err-box">{error}</p>}
      <div className="cards">
        {BUCKETS.map(([k, label, hint, tone, icon]) => <button key={k} type="button" className={'card pr-card pr-' + tone + (f.bucket === k ? ' vp-on' : '')} onClick={() => set('bucket', f.bucket === k ? '' : k)}><span className="pr-icon" aria-hidden="true">{icon}</span>{label}<small>{hint}</small><b>{items ? all.filter((r) => r.bucket === k).length : '…'}</b></button>)}
      </div>
      <div className="toolbar pr-filters">
        <input placeholder="Search candidate, ID, order…" value={f.q} onChange={(e) => set('q', e.target.value)} />
        <select value={f.type} onChange={(e) => set('type', e.target.value)} aria-label="Reminder type"><option value="">All reminder types</option>{TYPES.map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.company} onChange={(e) => set('company', e.target.value)} aria-label="Company"><option value="">All companies</option>{opts('company').map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.agency} onChange={(e) => set('agency', e.target.value)} aria-label="Agency"><option value="">All agencies</option>{opts('agency').map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.status} onChange={(e) => set('status', e.target.value)} aria-label="Status"><option value="">All statuses</option>{opts('status').map((x) => <option key={x}>{x}</option>)}</select>
        <label className="range">Date from <input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /> to <input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
        {Object.values(f).some(Boolean) && <button onClick={() => setF(blank)}>Clear filters</button>}
      </div>
      <div className="table-wrap">
        <table className="pr-table vp-rem">
          <thead><tr><th>Candidate</th><th>Candidate ID</th><th>Company</th><th>Agency</th><th>Order ID</th><th>Trade</th><th>Reminder</th><th>Date</th><th>Days</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.key}>
              <td>{r.name || '—'}</td><td>{r.candidateId || '—'}</td><td>{r.company || '—'}</td><td>{r.agency || '—'}</td><td>{r.orderId || '—'}</td><td>{r.trade || '—'}</td>
              <td><span className={'pr-tag pr-tag-' + (r.bucket === 'overdue' ? 'overdue' : r.bucket === 'today' ? 'fee' : 'partial')}>{r.type}</span><small className="vp-note">{r.note}</small></td>
              <td>{fmtD(r.date)}{r.remindOn && r.remindOn !== r.date ? <small className="vp-note">remind {fmtD(r.remindOn)}</small> : null}</td>
              <td>{daysText(r)}</td><td>{r.status || '—'}</td>
              <td><button onClick={() => view(r)}>View / Take action</button> <button disabled={busy === r.key} onClick={() => markDone(r)}>{busy === r.key ? '…' : 'Mark done'}</button></td>
            </tr>
          ))}</tbody>
        </table>
        {items && !rows.length && <p className="note" style={{ textAlign: 'center' }}>No reminders{Object.values(f).some(Boolean) ? ' match the filters' : ''}.</p>}
        {!items && <p className="note">Loading…</p>}
      </div>
      <Dialog open={!!open} onClose={() => setOpen(null)}>
        {open && (open.edit
          ? <EditDialog key={open.row.id} page={open.page} row={open.row} onClose={() => { setOpen(null); reload(); }} />
          : <ViewRecord page={open.page} row={open.row} onClose={() => setOpen(null)} onEdit={() => setOpen({ ...open, edit: true })} />)}
      </Dialog>
    </div>
  );
}
