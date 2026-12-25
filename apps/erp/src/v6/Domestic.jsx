import { useState } from 'react';
import { DOMESTIC_TABS, SCHEMAS, domesticLabel } from './schema';
import { addMonths, daysBetween, downloadXlsx, fmt, num, today, wDate } from './util';
import { useV6 } from './store';
import { exportRegister } from './Register';

/** Domestic Overview and Reports (prototype V4/V6.14). */
export function DomesticOverview({ page, role, onShow }) {
  const { db } = useV6();
  const tabs = DOMESTIC_TABS.filter((k) => SCHEMAS[k]);
  return (
    <>
      <div className="cards">{tabs.map((k) => <div key={k} className="card" style={{ cursor: 'pointer' }} onClick={() => onShow(k)}>{domesticLabel(k)}<b>{db[k].length}</b></div>)}</div>
      {page === 'Domestic Reports'
        ? <div className="panel"><h2>Domestic register exports</h2>{tabs.map((k) => <p key={k}><button onClick={() => exportRegister(db, k, role)}>Export {domesticLabel(k)} CSV</button></p>)}</div>
        : <div className="panel"><h2>Domestic visa pipeline</h2>{['Visa applied', 'Ready for QVC', 'QVC processing', 'Ready to print', 'Visa printed', 'Deployed'].map((v) => <p key={v}>{v}: <b>{db['Domestic Visa'].filter((r) => r.Status === v).length}</b></p>)}</div>}
    </>
  );
}

/** 9-month warranty panel and indicative refund calculator (prototype V6.8). */
export function WarrantyPanel({ onShow }) {
  const { db } = useV6();
  const day = today(), rs = db['Domestic Warranty'];
  const days = (r) => daysBetween(day, r['Expiry date']);
  const active = rs.filter((r) => r['Expiry date'] > day), soon = active.filter((r) => days(r) <= 30);
  const [c, setC] = useState({ file: '', fee: '10000', start: '', claim: day, deduct: '0' });
  const pick = (i) => { if (i === '') { setC((s) => ({ ...s, file: '' })); return; } const r = rs[+i]; setC((s) => ({ ...s, file: i, fee: r['Recruitment fee'] || '0', start: r['Start date'], claim: r['Claim date'] || day })); };
  let result = 'Enter valid commencement and claim dates.';
  if (c.start && c.claim && c.claim >= c.start && wDate(c.start)) {
    let m = 1;
    while (m <= 9 && c.claim >= addMonths(c.start, m)) m++;
    const pct = m > 9 ? 0 : m <= 3 ? 100 : 100 - (m - 3) * 15;
    const fee = Math.max(0, num(c.fee)), ded = Math.max(0, num(c.deduct));
    result = 'Expiry: ' + addMonths(c.start, 9) + ' | ' + (m > 9 ? 'Outside warranty' : 'Month ' + m) + ' | Indicative refund: QAR ' + fmt(Math.max(0, (fee * pct) / 100 - ded)) + ' (' + pct + '%)';
  }
  const stats = [['Within warranty', active.length], ['First 3 months', active.filter((r) => addMonths(r['Start date'], 3) > day).length], ['Expiring in 30 days', soon.length], ['Expiring in 15 days', soon.filter((r) => days(r) <= 15).length], ['Expiring in 7 days', soon.filter((r) => days(r) <= 7).length], ['Pending claims', rs.filter((r) => /pending/i.test(r.Status ?? '')).length]];
  return (
    <div className="panel">
      <h2>9-month domestic warranty</h2>
      <div className="cards">{stats.map(([k, v]) => <div key={k} className="card">{k}<b>{v}</b></div>)}</div>
      <p>{soon.map((r) => r.Worker + ' — ' + days(r) + ' days remaining').join(' · ') || 'No upcoming expiry alerts'}</p>
      <h3>Indicative refund calculator</h3>
      <div className="toolbar">
        <select value={c.file} onChange={(e) => pick(e.target.value)}><option value="">Select worker file</option>{rs.map((r, i) => <option key={r.id} value={i}>{r['File ID'] + ' — ' + r.Worker}</option>)}</select>
        <label>Fee received (QAR)<input type="number" min="0" value={c.fee} onChange={(e) => setC((s) => ({ ...s, fee: e.target.value }))} /></label>
        <label>Warranty start<input type="date" value={c.start} onChange={(e) => setC((s) => ({ ...s, start: e.target.value }))} /></label>
        <label>Claim date<input type="date" value={c.claim} onChange={(e) => setC((s) => ({ ...s, claim: e.target.value }))} /></label>
        <label>Applicable fee deduction<input type="number" min="0" value={c.deduct} onChange={(e) => setC((s) => ({ ...s, deduct: e.target.value }))} /></label>
      </div>
      <p>{result}</p>
      <small>Illustrative schedule only: full refund in months 1–3, then 15% reduction per month through month 9. Eligibility, partial months, fee deductions and legal commencement date require review. No automatic payment or approval.</small>
      <p><button onClick={() => onShow('Domestic Complaints')}>Complaints</button> <button onClick={() => onShow('Domestic Replacements')}>Replacements</button> <button onClick={() => onShow('Domestic Refunds')}>Refund approvals</button> <button onClick={() => onShow('Domestic Payments')}>Payments</button></p>
    </div>
  );
}

/** Worker register quick view (prototype V6.14). */
export function WorkerQuickView({ onAdd }) {
  const { db } = useV6();
  const day = today();
  const head = ['SL', 'Worker', 'Nationality', 'Sponsor', 'Status', 'Warranty start', 'Price QAR', 'Warranty expiry', 'Remaining'];
  const rows = db['Domestic Recruitment'].map((r, i) => {
    const end = addMonths(r['Warranty start'], 9), days = end ? Math.max(0, daysBetween(day, end)) : null;
    return [i + 1, r.Worker, r.Nationality, r.Sponsor, r.Status, r['Warranty start'], fmt(num(r['Recruitment fee'])), end || '—', days === null ? 'Enter date' : days === 0 ? 'Expired' : days + ' days'];
  });
  return (
    <div className="panel">
      <h2>Worker register — quick view</h2>
      <p>One worker file. Select Edit in the detailed register below to update the same record.</p>
      <div className="toolbar"><button className="primary" onClick={onAdd}>+ Add worker</button><button onClick={() => downloadXlsx('Domestic_Workers.xlsx', [head, ...rows])}>Export Excel</button></div>
      <div style={{ overflow: 'auto' }}><table><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r[0]}>{r.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table></div>
    </div>
  );
}
