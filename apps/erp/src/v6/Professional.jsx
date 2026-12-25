import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@lgm/shared';
import { SCHEMAS } from './schema';
import { fields, useV6 } from './store';
import { today } from './util';
import { Control, Dialog } from './Register';
import { JobOrderDocs } from './JobOrderDocs';
import { VisitingCards, certificatesOf, saveCertificates } from './VisitingCards';

/**
 * Professional Recruitment (client change): Local Requirements → Local Placements → Payment Tracker, the Dashboard
 * "Payment Reminders" and Management's employee profiles. Data stays in the existing registers; the server checks every rule
 * (server/src/services/professional.ts) and calculates the payment tracking (GET /v6/pr/tracker).
 */
export const LR = 'Local Requirements';
export const LP = 'Local Placements';
export const LR_DOCS = 'Requirement files';
export const LR_DOC_TYPES = ['Computer Card', 'Sponsor ID', 'Visa Approval Copy', 'CR (Commercial Registration)', 'Signed Contract (Company / Agency)'];
export const LR_CERTS = 'Qualification certificates';
export const EMP_CATEGORIES = ['Sales', 'Corporate', 'Professional Recruiter', 'Domestic', 'Finance', 'Management'];
const DAY_CHOICES = ['30', '60', '90'];

const s = (v) => String(v ?? '').trim();
export const daysOf = (v) => { const m = /^(\d+)(\s*days?)?$/i.exec(s(v)); const n = m ? Number(m[1]) : NaN; return Number.isInteger(n) && n > 0 ? n : null; };
const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(s(v));
export const addDays = (date, n) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const fmtDate = (d) => (isDate(d) ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : s(d) || '—');
export const qar = (n) => (n === null || n === undefined ? '—' : 'QAR ' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }));
const termsLabel = (v) => { const n = daysOf(v); return !n ? s(v) : DAY_CHOICES.includes(String(n)) ? `${n} Days` : `Other (${n} days)`; };
/** Placements of a requirement that count against its quantity (not cancelled). */
export const filledOf = (db, reqId) => db[LP].filter((p) => Number(p['Requirement ID']) === Number(reqId) && p.Status !== 'Cancelled').length;

/** Searchable dropdown: type to filter, pick from the list. options: [{ value, label, hint? }]. */
export function SearchSelect({ options, value, onChange, placeholder, disabled }) {
  const cur = options.find((o) => String(o.value) === String(value));
  const [text, setText] = useState(cur?.label ?? '');
  const [open, setOpen] = useState(false);
  useEffect(() => { setText(cur?.label ?? ''); }, [cur?.label]);
  const q = text.toLowerCase();
  const list = open ? options.filter((o) => !q || cur?.label === text || o.label.toLowerCase().includes(q)).slice(0, 50) : [];
  return (
    <div className="ss">
      <input value={text} placeholder={placeholder} disabled={disabled} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => { setOpen(false); setText(cur?.label ?? ''); }, 150)}
        onChange={(e) => { setText(e.target.value); setOpen(true); if (!e.target.value) onChange(''); }} />
      {open && (
        <ul className="ss-list">
          {list.length ? list.map((o) => <li key={o.value} onMouseDown={(e) => { e.preventDefault(); onChange(o.value); setText(o.label); setOpen(false); }}>{o.label}{o.hint && <small>{o.hint}</small>}</li>)
            : <li className="ss-none">No matches</li>}
        </ul>
      )}
    </div>
  );
}

/** "30 Days / 60 Days / 90 Days / Other" with "Enter Payment Days" for Other; value is the number of days as text. */
function PaymentDays({ value, onChange }) {
  const n = daysOf(value);
  const [other, setOther] = useState(() => !!s(value) && !DAY_CHOICES.includes(String(n)));
  const choice = other ? 'Other' : n ? String(n) : '';
  return (
    <>
      <label>Payment Days
        <select value={choice} onChange={(e) => { const x = e.target.value; setOther(x === 'Other'); onChange(x === 'Other' ? (DAY_CHOICES.includes(String(n)) ? '' : s(value)) : x); }}>
          <option value="">Select payment days</option>{DAY_CHOICES.map((d) => <option key={d} value={d}>{d} Days</option>)}<option value="Other">Other</option>
        </select>
      </label>
      {other && <label>Enter Payment Days *<input type="number" min="1" step="1" required value={s(value)} onChange={(e) => onChange(e.target.value)} /></label>}
    </>
  );
}

/** Fee Basis: Half-basis / Full-basis / Other, with "Specify Fee Basis" for Other. */
function FeeBasis({ db, page, v, set }) {
  return (
    <>
      <label>Fee Basis<Control db={db} page={page} h="Fee basis" value={v['Fee basis'] ?? ''} placeholder="Select fee basis" onChange={(x) => set({ 'Fee basis': x, ...(x !== 'Other' ? { 'Fee basis details': '' } : {}) })} /></label>
      {v['Fee basis'] === 'Other' && <label>Specify Fee Basis *<input required value={v['Fee basis details'] ?? ''} onChange={(e) => set({ 'Fee basis details': e.target.value })} /></label>}
    </>
  );
}

const nextRef = (db) => {
  const n = Math.max(0, ...db[LR].map((r) => Number(/^LR-(\d+)$/i.exec(s(r['Order ID']))?.[1]) || 0));
  return 'LR-' + String(n + 1).padStart(4, '0');
};

/** Local Requirements add / edit (client change). Experience, Fee multiplier and the old document fields are kept on save. */
export function RequirementForm({ row, onClose }) {
  const { db, commit, api, recruiters } = useV6();
  const toast = useToast();
  const [v, setV] = useState(() => ({ Status: 'Active', ...(row ? fields(row) : {}) }));
  const set = (patch) => setV((x) => ({ ...x, ...patch }));
  const [certs, setCerts] = useState(() => certificatesOf(row));
  const [docs, setDocs] = useState(() => ({ ...(row?.[LR_DOCS] ?? {}) }));
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const days = daysOf(v['Payment days']);
  const suggested = isDate(v['Expected joining date']) && days ? addDays(v['Expected joining date'], days) : '';
  const recOptions = [...(recruiters ?? []).filter((r) => r.active), ...(recruiters ?? []).filter((r) => !r.active && Number(r.id) === Number(v['Recruiter ID']))]
    .map((r) => ({ value: r.id, label: r.name + (r.active ? '' : ' (inactive)') }));
  const text = (h, label = h, extra = {}) => <label key={h}>{label}<input value={v[h] ?? ''} onChange={(e) => set({ [h]: e.target.value })} {...extra} /></label>;

  const save = async (e) => {
    e.preventDefault();
    if (uploading) { window.alert('Wait for the document upload to finish.'); return; }
    if (!s(v.Company) || !s(v.Position)) { window.alert('Enter the company and the job position.'); return; }
    if (v['Fee basis'] === 'Other' && !s(v['Fee basis details'])) { window.alert('Specify the fee basis.'); return; }
    if (s(v['Payment days']) && !days) { window.alert('Enter payment days as a positive whole number.'); return; }
    setSaving(true);
    let list;
    try { list = await saveCertificates(api, certs); setCerts(list.map((c, i) => ({ ...c, key: certs[i].key }))); } catch (err) { window.alert(err.message); setSaving(false); return; }
    const data = { ...v, 'Order ID': s(v['Order ID']) || nextRef(db), 'Payment days': days ? String(days) : s(v['Payment days']), [LR_CERTS]: list, [LR_DOCS]: docs };
    if (!v['Recruiter ID']) delete data['Recruiter ID'];
    delete data.id;
    const ok = await commit([row ? { op: 'update', id: row.id, data } : { op: 'create', register: LR, data }], { register: LR, action: row ? 'Edited' : 'Added', record: `${data['Order ID']} / ${data.Company}` });
    setSaving(false);
    if (ok) { toast(`Requirement ${row ? 'updated' : 'added'}`); onClose(); }
  };
  return (
    <form onSubmit={save}>
      <h2>{row ? 'Edit' : 'Add'} Local Requirement</h2>
      <div className="fields">
        {text('Company', 'Company *', { required: true, list: 'lr-companies' })}
        {text('Order ID', 'Requirement reference', { placeholder: 'Created on save, e.g. ' + nextRef(db) })}
        {text('Position', 'Job position *', { required: true })}
        {text('Quantity', 'Quantity', { type: 'number', min: 1, step: 1 })}
        <label>Nationality<Control db={db} page={LR} h="Nationality" value={v.Nationality ?? ''} placeholder="Select nationality" onChange={(x) => set({ Nationality: x })} /></label>
        {text('Basic salary', 'Basic salary (QAR)')}
        {text('Total salary', 'Total salary (QAR)')}
        <label>Food<Control db={db} page="Job Orders" h="Food" value={v.Food ?? ''} placeholder="Select food" onChange={(x) => set({ Food: x })} /></label>
        <FeeBasis db={db} page={LR} v={v} set={set} />
        <PaymentDays value={v['Payment days'] ?? ''} onChange={(x) => set({ 'Payment days': x })} />
        <label>Expected Joining Date<input type="date" value={v['Expected joining date'] ?? ''} onChange={(e) => set({ 'Expected joining date': e.target.value })} /></label>
        <label>Deadline<input type="date" value={v.Deadline ?? ''} onChange={(e) => set({ Deadline: e.target.value })} />
          {suggested && <small className="lr-hint">Suggested Deadline: {fmtDate(suggested)} ({days} days from expected joining date){v.Deadline !== suggested && <> · <button type="button" className="linkish" onClick={() => set({ Deadline: suggested })}>Use this date</button></>}</small>}
        </label>
        <label>Recruiter<SearchSelect options={recOptions} value={v['Recruiter ID'] ?? ''} placeholder={recOptions.length ? 'Search recruiter' : 'No active recruiters yet'} onChange={(x) => { const r = (recruiters ?? []).find((y) => y.id === Number(x)); set({ 'Recruiter ID': x ? Number(x) : '', Recruiter: r?.name ?? '' }); }} />
          {!v['Recruiter ID'] && s(v.Recruiter) && <small className="lr-hint">Saved earlier as “{v.Recruiter}”. Select the recruiter from the list to link the profile.</small>}
        </label>
        <label>Status<Control db={db} page={LR} h="Status" value={v.Status ?? ''} onChange={(x) => set({ Status: x })} /></label>
      </div>
      <datalist id="lr-companies">{[...new Set(db.Clients.map((c) => c.Company).filter(Boolean))].map((c) => <option key={c} value={c} />)}</datalist>
      <section className="ag-row lr-qual">
        <div className="ag-col"><label>Qualification<input value={v.Qualifications ?? ''} placeholder="e.g. B.E. Mechanical" onChange={(e) => set({ Qualifications: e.target.value })} /></label></div>
        <div className="ag-col">{s(v.Qualifications) || certs.length
          ? <VisitingCards kind="certificate" items={certs} onChange={setCerts} busy={saving} />
          : <div className="ag-wait"><b>Upload Qualification Certificate</b><small>Enter the qualification first. The certificate is optional.</small></div>}</div>
      </section>
      <JobOrderDocs value={docs} onChange={setDocs} onBusy={setUploading} types={LR_DOC_TYPES} endpoint="/v6/requirement-docs" owner="requirement" />
      <div className="toolbar"><button className="primary" type="submit" disabled={saving || uploading}>{saving ? 'Saving…' : uploading ? 'Uploading…' : 'Save record'}</button><button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

/** Requirement terms copied onto a placement when it is made (the placement keeps them if the requirement changes later). */
const COPY = ['Company', 'Order ID', 'Position', 'Recruiter', 'Recruiter ID', 'Food', 'Basic salary', 'Total salary', 'Fee basis', 'Fee basis details', 'Payment days', 'Expected joining date', 'Nationality'];

/** Local Placements add / edit (client change): pick a requirement, its terms fill in, then the candidate and the actual joining date. */
export function PlacementForm({ row, onClose, onShow }) {
  const { db, commit } = useV6();
  const toast = useToast();
  const [v, setV] = useState(() => ({ Status: 'Selected', ...(row ? fields(row) : {}) }));
  const set = (patch) => setV((x) => ({ ...x, ...patch }));
  const [saving, setSaving] = useState(false);
  const req = db[LR].find((r) => r.id === Number(v['Requirement ID']));
  const options = db[LR].filter((r) => r.id === Number(row?.['Requirement ID']) || (r.Status === 'Active' && (!(Number(r.Quantity) > 0) || filledOf(db, r.id) < Number(r.Quantity))))
    .map((r) => ({ value: r.id, label: `${s(r['Order ID']) || 'REQ ' + r.id} · ${s(r.Company)} · ${s(r.Position)}`, hint: Number(r.Quantity) > 0 ? `${filledOf(db, r.id)} of ${r.Quantity} filled` : '' }));
  const pick = (id) => {
    const r = db[LR].find((x) => x.id === Number(id));
    if (!r) { set({ 'Requirement ID': '' }); return; }
    set({ 'Requirement ID': r.id, ...Object.fromEntries(COPY.map((h) => [h, r[h] ?? ''])) });
  };
  const days = daysOf(v['Payment days']);
  const due = isDate(v['Joining date']) && days ? addDays(v['Joining date'], days) : '';
  const text = (h, label = h, extra = {}) => <label key={h}>{label}<input value={v[h] ?? ''} onChange={(e) => set({ [h]: e.target.value })} {...extra} /></label>;
  const save = async (e) => {
    e.preventDefault();
    if (!v['Requirement ID']) { window.alert('Select the local requirement.'); return; }
    if (!s(v['Candidate name'])) { window.alert('Enter the candidate name.'); return; }
    if (v['Joining date'] && v['Joining date'] > today()) { window.alert('The actual joining date cannot be in the future.'); return; }
    if (v['Fee basis'] === 'Other' && !s(v['Fee basis details'])) { window.alert('Specify the fee basis.'); return; }
    setSaving(true);
    const data = { ...v, 'Payment days': days ? String(days) : s(v['Payment days']) };
    delete data.id;
    const ok = await commit([row ? { op: 'update', id: row.id, data } : { op: 'create', register: LP, data }], { register: LP, action: row ? 'Edited' : 'Added', record: `${s(data['Candidate name'])} / ${s(data.Company)}` });
    setSaving(false);
    if (ok) { toast(`Placement ${row ? 'updated' : 'added'}`); onClose(); }
  };
  return (
    <form onSubmit={save}>
      <h2>{row ? 'Edit' : 'Add'} Local Placement</h2>
      <div className="fields">
        <label style={{ gridColumn: '1/-1' }}>Local Requirement *<SearchSelect options={options} value={v['Requirement ID'] ?? ''} placeholder="Search by reference, company or position" onChange={pick} /></label>
        {req && <div className="lp-terms" style={{ gridColumn: '1/-1' }}>
          <b>{s(req['Order ID'])} · {s(req.Company)} · {s(req.Position)}</b>
          <span>Recruiter: {s(v.Recruiter) || '—'}</span><span>Salary: {s(v['Basic salary']) || '—'} / {s(v['Total salary']) || '—'}</span><span>Food: {s(v.Food) || '—'}</span>
          <span>Expected joining: {fmtDate(v['Expected joining date'])}</span>
          {Number(req.Quantity) > 0 && <span>{filledOf(db, req.id)} of {req.Quantity} filled</span>}
          {onShow && <button type="button" className="linkish" onClick={() => onShow(LR)}>Open requirements</button>}
        </div>}
        {text('Candidate name', 'Candidate name *', { required: true })}
        {text('Mobile', 'Mobile')}
        {text('Email', 'Email', { type: 'email' })}
        {text('Candidate ID', 'Candidate ID (optional)')}
        {text('Position', 'Job position')}
        <label>Actual Joining Date<input type="date" max={today()} value={v['Joining date'] ?? ''} onChange={(e) => set({ 'Joining date': e.target.value, ...(e.target.value && v.Status === 'Selected' ? { Status: 'Joined' } : {}) })} />
          {due ? <small className="lr-hint">Payment due: {fmtDate(due)} ({days} days from the actual joining date)</small> : <small className="lr-hint">Payment tracking starts once the actual joining date is entered.</small>}
        </label>
        <label>Status<Control db={db} page={LP} h="Status" value={v.Status ?? ''} onChange={(x) => set({ Status: x })} /></label>
        <FeeBasis db={db} page={LP} v={v} set={set} />
        <PaymentDays key={String(v['Requirement ID'])} value={v['Payment days'] ?? ''} onChange={(x) => set({ 'Payment days': x })} />
        <label>Agreed placement fee (QAR)<input type="number" min="0" step="0.01" value={v['Placement fee'] ?? ''} onChange={(e) => set({ 'Placement fee': e.target.value })} />
          {!s(v['Placement fee']) && <small className="lr-hint">Without the agreed fee, the Payment Tracker shows “Fee required”.</small>}
        </label>
        {text('Remarks', 'Remarks')}
      </div>
      <div className="toolbar"><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save record'}</button><button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

/** Extra details on View: requirement files, certificates, linked placements / requirement and payment due. */
export function ProfessionalExtras({ page, row, onOpen }) {
  const { db } = useV6();
  const Item = ({ h, children }) => <div style={{ display: 'grid', gap: 4 }}><small style={{ color: '#65778b' }}>{h}</small><b style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{children || '—'}</b></div>;
  if (page === LR) {
    const placed = db[LP].filter((p) => Number(p['Requirement ID']) === row.id);
    const filled = placed.filter((p) => p.Status !== 'Cancelled').length, qty = Number(row.Quantity);
    return (
      <>
        <Item h="Food">{row.Food}</Item>
        <Item h="Fee basis">{row['Fee basis'] === 'Other' ? `Other — ${s(row['Fee basis details'])}` : row['Fee basis']}</Item>
        <Item h="Payment terms">{termsLabel(row['Payment days'])}</Item>
        <Item h="Expected joining date">{fmtDate(row['Expected joining date'])}</Item>
        <Item h="Filled / remaining">{qty > 0 ? `${filled} filled · ${Math.max(0, qty - filled)} remaining` : `${filled} placed`}</Item>
        <div style={{ gridColumn: '1/-1' }}><VisitingCards kind="certificate" items={certificatesOf(row)} readOnly /></div>
        <div style={{ gridColumn: '1/-1' }}><JobOrderDocs value={row[LR_DOCS] ?? {}} readOnly types={LR_DOC_TYPES} endpoint="/v6/requirement-docs" owner="requirement" /></div>
        {placed.length > 0 && <div style={{ gridColumn: '1/-1' }}><small style={{ color: '#65778b' }}>Placements</small>
          {placed.map((p) => <p key={p.id} style={{ margin: '6px 0' }}>{s(p['Candidate name']) || s(p['Candidate ID'])} · {s(p.Status) || '—'} · joined {fmtDate(p['Joining date'])} {onOpen && <button type="button" onClick={() => onOpen(LP, p)}>View placement</button>}</p>)}
        </div>}
      </>
    );
  }
  const req = db[LR].find((r) => r.id === Number(row['Requirement ID']));
  const days = daysOf(row['Payment days']);
  return (
    <>
      <Item h="Candidate">{s(row['Candidate name'])}</Item>
      <Item h="Contact">{[row.Mobile, row.Email].filter(Boolean).join(' · ')}</Item>
      <Item h="Job position">{row.Position}</Item>
      <Item h="Recruiter">{row.Recruiter}</Item>
      <Item h="Fee basis">{row['Fee basis'] === 'Other' ? `Other — ${s(row['Fee basis details'])}` : row['Fee basis']}</Item>
      <Item h="Payment terms">{termsLabel(row['Payment days'])}</Item>
      <Item h="Agreed placement fee">{s(row['Placement fee']) ? qar(row['Placement fee']) : '—'}</Item>
      <Item h="Payment due date">{isDate(row['Joining date']) && days ? fmtDate(addDays(row['Joining date'], days)) : 'After the actual joining date'}</Item>
      {row.Remarks && <Item h="Remarks">{row.Remarks}</Item>}
      {req && <div style={{ gridColumn: '1/-1' }}><small style={{ color: '#65778b' }}>Requirement</small><p style={{ margin: '6px 0' }}>{s(req['Order ID'])} · {s(req.Company)} · {s(req.Position)} {onOpen && <button type="button" onClick={() => onOpen(LR, req)}>View requirement</button>}</p></div>}
    </>
  );
}

/** Payment tracking rows from the server, refreshed after changes, every minute and when the tab comes back into view. */
export function usePrTracker() {
  const { api, db } = useV6();
  const [state, setState] = useState({ items: null, today: today(), full: false, error: null });
  const load = useCallback(() => api.get('/v6/pr/tracker').then((b) => setState({ items: b.items, today: b.today, full: b.full, error: null })).catch((e) => setState((x) => ({ ...x, items: x.items ?? [], error: e.message }))), [api]);
  // db returns a new empty list for a register the user has none of, so only real lists are watched
  const placements = db && LP in db ? db[LP] : null, cash = db && 'cash69' in db ? db.cash69 : null;
  useEffect(() => { load(); }, [load, placements, cash]);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') load(); };
    const t = setInterval(tick, 60000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(t); window.removeEventListener('focus', tick); };
  }, [load]);
  return { ...state, reload: load };
}
const sumOut = (rows) => rows.reduce((t, r) => t + (r.outstanding ?? 0), 0);
const BUCKETS = [
  ['upcoming', 'Upcoming Payments', 'Due in the next 7 days', 'blue', '📅'],
  ['today', 'Payments Due Today', 'Due today', 'orange', '⏰'],
  ['overdue', 'Overdue Payments', 'Past the due date', 'red', '⚠️'],
];

/** Dashboard → "Payment Reminders": Upcoming (blue), Due Today (orange), Overdue (red); each opens the Payment Tracker filtered. */
export function PaymentReminders({ onShow }) {
  const { items, error } = usePrTracker();
  return (
    <div className="panel"><h2>Payment Reminders</h2>
      {error && <p className="note">{error}</p>}
      <div className="cards">
        {BUCKETS.map(([k, label, hint, tone, icon]) => {
          const rows = (items ?? []).filter((r) => r.bucket === k);
          return (
            <button key={k} type="button" className={'card pr-card pr-' + tone} onClick={() => onShow('Payment Tracker', { f: k })}>
              <span className="pr-icon" aria-hidden="true">{icon}</span>{label}<small>{hint}</small>
              <b>{items ? rows.length : '…'}</b><span className="pr-amt">{items ? qar(sumOut(rows)) + ' outstanding' : 'Loading…'}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const STATUS_CLASS = { Pending: 'pending', 'Partially Paid': 'partial', Paid: 'paid', Overdue: 'overdue', 'Fee required': 'fee' };
const StatusTag = ({ r }) => <span className={'pr-tag pr-tag-' + STATUS_CLASS[r.status]}>{r.status}{r.status === 'Overdue' && r.partial ? ' · partly paid' : ''}</span>;
const PER = 15;
const COLS = [['company', 'Company'], ['candidate', 'Candidate'], ['position', 'Job position'], ['recruiter', 'Recruiter'], ['joiningDate', 'Actual joining'], ['terms', 'Terms'], ['dueDate', 'Due date'], ['fee', 'Total fee'], ['received', 'Received'], ['outstanding', 'Outstanding'], ['status', 'Status']];

/** Professional Recruitment → Payment Tracker. */
export function PaymentTracker({ quick: quick0, onShow }) {
  const { items, full, error } = usePrTracker();
  const blank = { q: '', company: '', candidate: '', position: '', recruiter: '', status: '', terms: '', joinFrom: '', joinTo: '', dueFrom: '', dueTo: '', quick: '' };
  const [f, setF] = useState(() => ({ ...blank, quick: ['upcoming', 'today', 'overdue'].includes(quick0) ? quick0 : '' }));
  useEffect(() => { if (['upcoming', 'today', 'overdue'].includes(quick0)) setF((x) => ({ ...x, quick: quick0 })); }, [quick0]);
  const [more, setMore] = useState(false);
  const [sort, setSort] = useState({ k: 'dueDate', dir: 1 });
  const [pageNo, setPageNo] = useState(0);
  const [view, setView] = useState(null);
  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setPageNo(0); };
  const all = items ?? [];
  const opts = (k) => [...new Set(all.map((r) => r[k]).filter(Boolean))].sort();
  const rows = useMemo(() => all.filter((r) => {
    const q = f.q.toLowerCase();
    if (q && ![r.ref, r.company, r.candidate, r.position, r.recruiter, r.requirementRef, r.status].join(' ').toLowerCase().includes(q)) return false;
    if (f.company && r.company !== f.company) return false;
    if (f.candidate && !r.candidate.toLowerCase().includes(f.candidate.toLowerCase())) return false;
    if (f.position && r.position !== f.position) return false;
    if (f.recruiter && r.recruiter !== f.recruiter) return false;
    if (f.status && r.status !== f.status) return false;
    if (f.terms && (f.terms === 'Other' ? [30, 60, 90].includes(r.paymentDays) : `${r.paymentDays}` !== f.terms)) return false;
    if (f.joinFrom && r.joiningDate < f.joinFrom) return false;
    if (f.joinTo && r.joiningDate > f.joinTo) return false;
    if (f.dueFrom && r.dueDate < f.dueFrom) return false;
    if (f.dueTo && r.dueDate > f.dueTo) return false;
    if (f.quick && r.bucket !== f.quick) return false;
    return true;
  }), [all, f]); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = [...rows].sort((a, b) => {
    const x = a[sort.k], y = b[sort.k];
    return sort.dir * (typeof x === 'number' || typeof y === 'number' ? (x ?? -1) - (y ?? -1) : String(x ?? '').localeCompare(String(y ?? ''), undefined, { numeric: true }));
  });
  const pages = Math.max(1, Math.ceil(sorted.length / PER)), at = Math.min(pageNo, pages - 1), shown = sorted.slice(at * PER, at * PER + PER);
  const known = rows.filter((r) => r.fee !== null);
  const totals = { receivable: known.reduce((t, r) => t + r.fee, 0), received: known.reduce((t, r) => t + Math.min(r.received, r.fee), 0), outstanding: sumOut(known), overdue: sumOut(known.filter((r) => r.bucket === 'overdue')) };
  const missing = rows.filter((r) => r.fee === null).length;
  const filtering = JSON.stringify(f) !== JSON.stringify(blank);
  const sortBy = (k) => setSort((x) => (x.k === k ? { k, dir: -x.dir } : { k, dir: 1 }));
  return (
    <div className="panel">
      <div className="cards pr-sum">
        <div className="card">Total Receivable<b>{qar(totals.receivable)}</b></div>
        <div className="card">Total Received<b>{qar(totals.received)}</b></div>
        <div className="card">Outstanding Amount<b>{qar(totals.outstanding)}</b></div>
        <div className="card card-red">Overdue Amount<b>{qar(totals.overdue)}</b></div>
      </div>
      {missing > 0 && <p className="note pr-warn">{missing} placement(s) need the agreed placement fee and are not included in these amounts. Open the placement and enter the fee.</p>}
      <div className="toolbar pr-filters">
        <input placeholder="Search company, candidate, reference…" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        <select value={f.quick} onChange={(e) => set({ quick: e.target.value })}><option value="">All due dates</option><option value="upcoming">Upcoming payments (7 days)</option><option value="today">Payments due today</option><option value="overdue">Overdue payments</option></select>
        <select value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="">All statuses</option>{['Pending', 'Partially Paid', 'Paid', 'Overdue', 'Fee required'].map((x) => <option key={x}>{x}</option>)}</select>
        <select value={f.company} onChange={(e) => set({ company: e.target.value })}><option value="">All companies</option>{opts('company').map((x) => <option key={x}>{x}</option>)}</select>
        <button type="button" onClick={() => setMore((x) => !x)}>{more ? 'Fewer filters' : 'More filters'}</button>
        {filtering && <button type="button" onClick={() => { setF(blank); setPageNo(0); onShow?.('Payment Tracker'); }}>Clear filters</button>}
      </div>
      {more && (
        <div className="toolbar pr-filters">
          <input placeholder="Candidate name" value={f.candidate} onChange={(e) => set({ candidate: e.target.value })} />
          <select value={f.position} onChange={(e) => set({ position: e.target.value })}><option value="">All positions</option>{opts('position').map((x) => <option key={x}>{x}</option>)}</select>
          <select value={f.recruiter} onChange={(e) => set({ recruiter: e.target.value })}><option value="">All recruiters</option>{opts('recruiter').map((x) => <option key={x}>{x}</option>)}</select>
          <select value={f.terms} onChange={(e) => set({ terms: e.target.value })}><option value="">All payment terms</option><option value="30">30 Days</option><option value="60">60 Days</option><option value="90">90 Days</option><option value="Other">Other</option></select>
          <label className="range">Joining <input type="date" value={f.joinFrom} onChange={(e) => set({ joinFrom: e.target.value })} /> to <input type="date" value={f.joinTo} onChange={(e) => set({ joinTo: e.target.value })} /></label>
          <label className="range">Due <input type="date" value={f.dueFrom} onChange={(e) => set({ dueFrom: e.target.value })} /> to <input type="date" value={f.dueTo} onChange={(e) => set({ dueTo: e.target.value })} /></label>
        </div>
      )}
      {error && <p className="note">{error}</p>}
      <div className="table-wrap">
        <table className="pr-table">
          <thead><tr>{COLS.map(([k, l]) => <th key={k} onClick={() => sortBy(k)} style={{ cursor: 'pointer', userSelect: 'none' }}>{l}{sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</th>)}<th /></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.ref}>
                <td>{r.company}</td><td>{r.candidate}</td><td>{r.position}</td><td>{r.recruiter}</td><td>{fmtDate(r.joiningDate)}</td><td>{r.terms}</td>
                <td>{fmtDate(r.dueDate)}</td><td>{r.fee === null ? '—' : qar(r.fee)}</td><td>{qar(r.received)}</td><td>{r.outstanding === null ? '—' : qar(r.outstanding)}</td>
                <td><StatusTag r={r} /></td><td><button type="button" onClick={() => setView(r)}>View details</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {items === null ? <p className="note" style={{ textAlign: 'center' }}>Loading…</p> : !shown.length && <p className="note" style={{ textAlign: 'center' }}>No records found.</p>}
        {sorted.length > PER && (
          <div className="toolbar" style={{ justifyContent: 'flex-end', alignItems: 'center', marginTop: 10 }}>
            <span>{at * PER + 1}–{Math.min(sorted.length, at * PER + PER)} of {sorted.length}</span>
            <button disabled={at === 0} onClick={() => setPageNo(at - 1)}>‹ Previous</button>
            <button disabled={at >= pages - 1} onClick={() => setPageNo(at + 1)}>Next ›</button>
          </div>
        )}
      </div>
      <p className="note">Payment due date = actual joining date + payment days (calendar days, Qatar time). Payments are recorded by Finance in Finance &amp; Accounts → Money Received.</p>
      <Dialog open={!!view} onClose={() => setView(null)}>{view && <PaymentDetails r={view} full={full} onClose={() => setView(null)} onShow={onShow} />}</Dialog>
    </div>
  );
}

function PaymentDetails({ r, full, onClose, onShow }) {
  const Item = ({ h, children }) => <div style={{ display: 'grid', gap: 4 }}><small style={{ color: '#65778b' }}>{h}</small><b style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{children ?? '—'}</b></div>;
  return (
    <div>
      <h2>Payment {r.ref} — {r.candidate}</h2>
      <div className="fields">
        <Item h="Payment reference ID">{r.ref}</Item><Item h="Company">{r.company}</Item><Item h="Candidate">{r.candidate}</Item><Item h="Job position">{r.position || '—'}</Item>
        <Item h="Recruiter">{r.recruiter || '—'}</Item><Item h="Requirement reference">{r.requirementRef || '—'}</Item><Item h="Placement reference">{'Placement #' + r.placementId}</Item>
        <Item h="Actual joining date">{fmtDate(r.joiningDate)}</Item><Item h="Fee basis">{r.feeBasis || '—'}</Item><Item h="Total placement fee">{r.fee === null ? 'Fee required' : qar(r.fee)}</Item>
        <Item h="Payment terms">{r.terms}</Item><Item h="Payment due date">{fmtDate(r.dueDate)}</Item><Item h="Total received">{qar(r.received)}</Item>
        <Item h="Outstanding amount">{r.outstanding === null ? '—' : qar(r.outstanding)}</Item>
        <Item h={r.days < 0 ? 'Overdue days' : 'Remaining days'}>{r.status === 'Paid' ? '—' : r.days < 0 ? `${-r.days} day(s) overdue` : r.days === 0 ? 'Due today' : `${r.days} day(s)`}</Item>
        <Item h="Payment status"><StatusTag r={r} /></Item>
        {r.remarks && <Item h="Remarks">{r.remarks}</Item>}
      </div>
      <h3 style={{ marginTop: 16 }}>Payment history</h3>
      {r.history.length ? (
        <table><thead><tr><th>Date</th><th>Amount</th>{full && <><th>Method</th><th>Reference</th><th>Recorded in</th><th>Remarks</th></>}</tr></thead>
          <tbody>{r.history.map((h, i) => <tr key={i}><td>{fmtDate(h.date)}</td><td>{qar(h.amount)}</td>{full && <><td>{h.method}</td><td>{h.ref}</td><td>{h.source}</td><td>{h.remarks}</td></>}</tr>)}</tbody></table>
      ) : <p className="note">No payments received yet.</p>}
      <div className="toolbar" style={{ marginTop: 16 }}>
        {onShow && <button type="button" onClick={() => onShow(LP)}>Open placements</button>}
        {onShow && r.requirementId && <button type="button" onClick={() => onShow(LR)}>Open requirements</button>}
        <button type="button" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

/** Reports & Settings → Employees (Management): choose a role / category, then add, view, edit, activate / deactivate or remove. */
export function EmployeesAdmin() {
  const { db, commit, remove, canRemove } = useV6();
  const toast = useToast();
  const [cat, setCat] = useState('Professional Recruiter');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const catOf = (r) => s(r.Category) || 'Uncategorised';
  const cats = [...EMP_CATEGORIES, ...(db.Employees.some((r) => !s(r.Category)) ? ['Uncategorised'] : [])];
  const list = db.Employees.filter((r) => catOf(r) === cat && [r.Employee, r.Email, r.Mobile, r.Department, r.Assignment].join(' ').toLowerCase().includes(q.toLowerCase()));
  const toggle = async (r) => {
    const next = r.Status === 'Active' ? 'Inactive' : 'Active';
    if (!window.confirm(`${next === 'Active' ? 'Activate' : 'Deactivate'} ${r.Employee}?`)) return;
    if (await commit([{ op: 'update', id: r.id, data: { ...fields(r), Category: catOf(r) === 'Uncategorised' ? '' : r.Category, Status: next } }], { register: 'Employees', action: next === 'Active' ? 'Activated' : 'Deactivated', record: r.Employee })) toast(`${r.Employee} ${next === 'Active' ? 'activated' : 'deactivated'}`);
  };
  const drop = async (r) => {
    const reason = window.prompt(`Reason for removing ${r.Employee} (the profile goes to the Recycle Bin and its history is kept)`);
    if (reason && await remove(r.id, reason, r.Employee)) toast(`${r.Employee} removed`);
  };
  return (
    <div className="panel">
      <div className="toolbar">
        <label>Role / category <select value={cat} onChange={(e) => setCat(e.target.value)}>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
        <input placeholder="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="primary" onClick={() => setEditing({ row: null })}>+ Add Employee</button>
      </div>
      <div className="cards"><div className="card">{cat}<b>{db.Employees.filter((r) => catOf(r) === cat).length}</b></div><div className="card">Active<b>{db.Employees.filter((r) => catOf(r) === cat && r.Status === 'Active').length}</b></div></div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Name</th><th>Department</th><th>Assignment</th><th>Mobile</th><th>Email</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{list.map((r) => (
            <tr key={r.id}><td>{r.Employee}</td><td>{r.Department}</td><td>{r.Assignment}</td><td>{r.Mobile}</td><td>{r.Email}</td><td><span className={'pr-tag ' + (r.Status === 'Active' ? 'pr-tag-paid' : 'pr-tag-fee')}>{r.Status || '—'}</span></td>
              <td><button onClick={() => setViewing(r)}>View</button> <button onClick={() => setEditing({ row: r })}>Edit</button> <button onClick={() => toggle(r)}>{r.Status === 'Active' ? 'Deactivate' : 'Activate'}</button> {canRemove && <button className="danger" onClick={() => drop(r)}>Remove</button>}</td></tr>
          ))}</tbody>
        </table>
        {!list.length && <p className="note" style={{ textAlign: 'center' }}>No employees in this category yet.</p>}
      </div>
      <p className="note">Employee profiles are used in assignment lists (for example, active Professional Recruiters in Local Requirements). Sign-in accounts and their permissions are not changed here.</p>
      <Dialog open={!!editing} onClose={() => setEditing(null)}>{editing && <EmployeeForm row={editing.row} category={cat === 'Uncategorised' ? '' : cat} onClose={() => setEditing(null)} />}</Dialog>
      <Dialog open={!!viewing} onClose={() => setViewing(null)}>{viewing && (
        <div><h2>Employee — {viewing.Employee}</h2>
          <div className="fields">{['Employee', 'Category', 'Department', 'Role', 'Assignment', 'Mobile', 'Email', 'Status'].map((h) => <div key={h} style={{ display: 'grid', gap: 4 }}><small style={{ color: '#65778b' }}>{h === 'Role' ? 'Job title' : h === 'Category' ? 'Role / category' : h}</small><b style={{ fontWeight: 600 }}>{viewing[h] || '—'}</b></div>)}</div>
          <div className="toolbar" style={{ marginTop: 16 }}><button className="primary" onClick={() => { setEditing({ row: viewing }); setViewing(null); }}>Edit</button><button onClick={() => setViewing(null)}>Close</button></div>
        </div>)}</Dialog>
    </div>
  );
}

function EmployeeForm({ row, category, onClose }) {
  const { commit } = useV6();
  const toast = useToast();
  const [v, setV] = useState(() => ({ Employee: '', Category: category, Department: '', Role: '', Assignment: '', Mobile: '', Email: '', Status: 'Active', Documents: '', ...(row ? fields(row) : {}) }));
  const [saving, setSaving] = useState(false);
  const text = (h, label, extra = {}) => <label>{label}<input value={v[h] ?? ''} onChange={(e) => setV((x) => ({ ...x, [h]: e.target.value }))} {...extra} /></label>;
  const save = async (e) => {
    e.preventDefault();
    if (!s(v.Employee) || !v.Category) { window.alert('Enter the name and choose the role / category.'); return; }
    setSaving(true);
    const data = { ...v, Employee: s(v.Employee) };
    const ok = await commit([row ? { op: 'update', id: row.id, data } : { op: 'create', register: 'Employees', data }], { register: 'Employees', action: row ? 'Edited employee' : 'Added employee', record: data.Employee });
    setSaving(false);
    if (ok) { toast(`Employee ${row ? 'updated' : 'added'}`); onClose(); }
  };
  return (
    <form onSubmit={save}>
      <h2>{row ? 'Edit' : 'Add'} Employee</h2>
      <div className="fields">
        {text('Employee', 'Name *', { required: true })}
        <label>Role / category *<select required value={v.Category} onChange={(e) => setV((x) => ({ ...x, Category: e.target.value }))}><option value="">Select</option>{EMP_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        {text('Department', 'Department')}
        {text('Role', 'Job title')}
        {text('Assignment', 'Assignment')}
        {text('Mobile', 'Mobile')}
        {text('Email', 'Email', { type: 'email' })}
        <label>Status<select value={v.Status} onChange={(e) => setV((x) => ({ ...x, Status: e.target.value }))}><option>Active</option><option>Inactive</option></select></label>
      </div>
      <div className="toolbar"><button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button><button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

/** Finance → Money Received → Professional Recruitment: allocate a company's payment to its payment references. */
export function PrReceipts() {
  const { api, db, commit, remove, canRemove } = useV6();
  const toast = useToast();
  const [items, setItems] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api.get('/v6/pr/receivables').then((b) => { setItems(b.items); setErr(''); }).catch((e) => { setItems([]); setErr(e.message); }), [api]);
  const cash = 'cash69' in db ? db.cash69 : null; // a stable list (db gives a new empty one when there are none)
  useEffect(() => { load(); }, [load, cash]);
  const blank = () => ({ company: '', date: today(), amount: '', method: 'Bank transfer', ref: '', remarks: '', alloc: [] });
  const [f, setF] = useState(blank);
  const uid = useRef(0);
  const open = (items ?? []).filter((x) => x.fee !== null && x.outstanding > 0);
  const companies = [...new Set(open.map((x) => x.company))].sort();
  const choose = (company) => setF((x) => ({ ...x, company, alloc: open.filter((r) => r.company === company).slice(0, 1).map((r) => ({ uid: ++uid.current, receivable: r.ref, amount: '' })) }));
  const allocated = f.alloc.reduce((t, a) => t + (Number(a.amount) || 0), 0);
  const save = async () => {
    const amount = Number(f.amount);
    if (!f.company || !f.date || !(amount > 0)) { window.alert('Select the company and enter the date and amount received.'); return; }
    const alloc = f.alloc.filter((a) => a.receivable).map((a) => ({ receivable: a.receivable, company: f.company, amount: f.alloc.length === 1 && !a.amount ? amount : Number(a.amount) }));
    if (!alloc.length) { window.alert('Allocate the payment to a payment reference.'); return; }
    if (await commit([{ op: 'create', register: 'cash69', data: { kind: 'Received', module: 'Professional', party: f.company, date: f.date, amount, method: f.method, ref: f.ref.trim(), remarks: f.remarks.trim(), alloc } }], { register: 'Money Received', action: 'Professional Recruitment payment recorded', record: `${f.company} / QAR ${amount}` })) {
      toast('Payment recorded'); setF(blank());
    }
  };
  const reverse = async (x) => {
    const reason = window.prompt(`Reason for reversing the payment of QAR ${x.amount} from ${x.party}`);
    if (reason && await remove(x.id, 'Reversed: ' + reason, `${x.party} / QAR ${x.amount}`)) toast('Payment reversed — balances recalculated');
  };
  const hist = db.cash69.filter((x) => x.module === 'Professional');
  return (
    <div className="panel">
      <h2>Professional Recruitment — payment received</h2>
      {err && <p className="note">{err}</p>}
      <div className="toolbar">
        <label>Company<select value={f.company} onChange={(e) => choose(e.target.value)}><option value="">Select company</option>{companies.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label>Date<input type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label>Amount QAR<input type="number" min=".01" step=".01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label>Method<select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{['Bank transfer', 'Cheque', 'Cash'].map((m) => <option key={m}>{m}</option>)}</select></label>
        <label>Reference<input value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></label>
        <label>Remarks<input value={f.remarks} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></label>
      </div>
      {f.company && f.alloc.map((a) => {
        const r = open.find((x) => x.ref === a.receivable);
        return (
          <div key={a.uid} className="toolbar">
            <select value={a.receivable} onChange={(e) => setF({ ...f, alloc: f.alloc.map((x) => (x.uid === a.uid ? { ...x, receivable: e.target.value } : x)) })}>
              <option value="">Select payment reference</option>
              {open.filter((x) => x.company === f.company).map((x) => <option key={x.ref} value={x.ref}>{x.ref} · due {fmtDate(x.dueDate)} · outstanding {qar(x.outstanding)} of {qar(x.fee)}</option>)}
            </select>
            <input type="number" min="0" step=".01" placeholder={r ? `Up to ${r.outstanding}` : 'Allocated QAR'} value={a.amount} onChange={(e) => setF({ ...f, alloc: f.alloc.map((x) => (x.uid === a.uid ? { ...x, amount: e.target.value } : x)) })} />
            <button type="button" onClick={() => setF({ ...f, alloc: f.alloc.filter((x) => x.uid !== a.uid) })}>Remove</button>
          </div>
        );
      })}
      {f.company && <button type="button" onClick={() => setF({ ...f, alloc: [...f.alloc, { uid: ++uid.current, receivable: '', amount: '' }] })}>+ Allocate to another reference</button>}{' '}
      <button className="primary" onClick={save}>Save payment</button>
      {f.alloc.length > 1 && <p className="note">Allocated QAR {allocated.toLocaleString('en-US')} of {Number(f.amount || 0).toLocaleString('en-US')} — the allocations must equal the amount received.</p>}
      {!companies.length && items && <p className="note">No open Professional Recruitment receivables.</p>}
      <table style={{ marginTop: 12 }}><thead><tr><th>Date</th><th>Company</th><th>Amount</th><th>Method</th><th>Reference</th><th>Allocation</th><th /></tr></thead>
        <tbody>{hist.map((x) => <tr key={x.id}><td>{fmtDate(x.date)}</td><td>{x.party}</td><td>{qar(x.amount)}</td><td>{x.method}</td><td>{x.ref}</td><td>{(x.alloc ?? []).map((a) => `${a.receivable}: ${qar(a.amount)}`).join('; ')}</td><td>{canRemove && <button className="danger" onClick={() => reverse(x)}>Reverse</button>}</td></tr>)}</tbody></table>
    </div>
  );
}

/** Columns of the two lists (the CSV template / import / export keep the prototype fields). */
export const PR_COLUMNS = {
  [LR]: [['Order ID', 'Reference'], ['Company'], ['Position', 'Job position'], ['Quantity'], ['Filled'], ['Recruiter'], ['Payment days', 'Payment terms'], ['Expected joining date', 'Expected joining'], ['Deadline'], ['Status']],
  [LP]: [['Candidate name', 'Candidate'], ['Company'], ['Order ID', 'Requirement'], ['Position', 'Job position'], ['Recruiter'], ['Joining date', 'Actual joining'], ['Payment due'], ['Status']],
};
export function prCell(db, page, r, h) {
  if (page === LR && h === 'Filled') return Number(r.Quantity) > 0 ? `${filledOf(db, r.id)} / ${r.Quantity}` : String(filledOf(db, r.id));
  if (h === 'Payment days') return termsLabel(r[h]);
  if (h === 'Payment due') { const d = daysOf(r['Payment days']); return isDate(r['Joining date']) && d && r.Status !== 'Cancelled' ? fmtDate(addDays(r['Joining date'], d)) : '—'; }
  if (h === 'Candidate name') return s(r['Candidate name']) || s(r['Candidate ID']);
  if (['Expected joining date', 'Deadline', 'Joining date'].includes(h)) return fmtDate(r[h]);
  return s(r[h]);
}
export const PR_PAGES = [LR, LP];
export const prSchema = (page) => SCHEMAS[page];
