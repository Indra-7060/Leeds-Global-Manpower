import { useEffect, useRef, useState } from 'react';
import { Badge, Button, DataTable, ErrorBox, Input, Modal, Select, Textarea, cx, fmtDate, useAuth, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, money } from './common';

/**
 * Domestic Workers – forms and pieces shared by pages/Domestic.jsx and pages/DomesticDetail.jsx.
 * Wording follows the Next.js V8 screens (src/app/(app)/domestic/**, src/lib/forms.ts, src/lib/forms-v8.ts, src/components/V8Controls.tsx).
 */
export const useDomesticMeta = () => useLoad(() => api.get('/domestic/meta'), []);

const STATUS_TONE = ['gray', 'blue', 'blue', 'teal', 'gold', 'amber', 'green', 'green'];
export function StatusBadge({ status, statuses = [] }) {
  const i = statuses.indexOf(status);
  return <Badge tone={STATUS_TONE[i] || 'gray'}>{status || '—'}</Badge>;
}
const G_TONE = { Active: 'green', 'Expiring soon': 'amber', Expired: 'red', 'No handover date': 'gray' };
export const GuaranteeBadge = ({ state }) => <Badge tone={G_TONE[state] || 'gray'}>{state}</Badge>;
const R_TONE = { 'Pending review': 'amber', Approved: 'green', Rejected: 'red' };
export const RefundBadge = ({ status }) => <Badge tone={R_TONE[status] || 'gray'}>{status}</Badge>;
export const Notice = ({ children, tone = 'info' }) => (
  <div className={cx('rounded-2xl border px-4 py-3 text-sm', tone === 'warn' ? 'border-warn/30 bg-warn-l text-ink' : 'border-line bg-surface-2 text-ink-2')}>{children}</div>
);

/** Domestic worker workflow (C.domesticStatuses) with the current step highlighted. */
export function WorkflowStrip({ statuses = [], current }) {
  const at = statuses.indexOf(current);
  return (
    <ol className="flex flex-wrap gap-1.5 text-xs" aria-label="Domestic worker workflow">
      {statuses.map((s, i) => (
        <li key={s} className={cx('rounded-full px-3 py-1 font-semibold ring-1 ring-inset', i === at ? 'bg-primary text-white ring-primary' : i < at ? 'bg-primary-l text-primary-d ring-primary/20' : 'bg-white text-muted ring-line')} aria-current={i === at ? 'step' : undefined}>
          {i + 1}. {s}
        </li>
      ))}
    </ol>
  );
}

/** Next.js /domestic/warranty notice – same wording, values from C.v8.refundRule (rule is UNVERIFIED). */
export function RefundRuleNotice({ rule }) {
  if (!rule) return null;
  return (
    <Notice tone="warn">
      <b>Legal rule status: {rule.effective}.</b> The estimate below follows the rule as written in the client’s V8 package ({rule.source}, version {rule.version}): full fee less government fees in the first {rule.fullRefundMonths} months, then {rule.deductionPerMonth * 100}% of the fee per additional month up to month {rule.totalMonths}, plus government fees. Reviewer: {rule.reviewer}. <b>It must be verified with a local legal / compliance reviewer before it is relied on.</b> Eligibility, deductions and the refund itself are always decided manually.
    </Notice>
  );
}

const isoOf = (d) => (d ? String(d).slice(0, 10) : '');
const errOf = (e) => e?.fields || {};

// ───────────── sponsor case form ─────────────
export function CaseForm({ item, meta, onClose, onSaved }) {
  const m = meta || {};
  const [v, setV] = useState({
    sponsorType: item?.sponsorType || 'Qatari Citizen', customer: item?.customer || '', qid: '', mobile: item?.mobile || '', address: item?.address || '',
    category: item?.category || '', origin: item?.origin || '', status: item?.status || 'Customer Enquiry', nextAction: item?.nextAction || '',
    arrivalDate: isoOf(item?.arrivalDate), handoverDate: isoOf(item?.handoverDate), handoverNote: item?.handoverNote || '',
    workerName: item?.workerName || '', workerPassport: item?.workerPassport || '', notes: item?.notes || '',
  });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const f = errOf(err);
  const save = async () => {
    setBusy(true); setErr(null);
    if (v.arrivalDate && v.handoverDate && v.handoverDate < v.arrivalDate) { setErr({ message: 'Please correct the highlighted fields', fields: { handoverDate: 'Handover cannot be before arrival.' } }); setBusy(false); return; }
    const body = { ...v }; if (!body.qid) delete body.qid; // blank on edit keeps the stored (encrypted) value
    try { onSaved(item ? await api.put(`/domestic/${item.id}`, body) : await api.post('/domestic', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal wide open onClose={onClose} title={item ? `Edit sponsor case ${item.code}` : 'New sponsor case'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <p className="mb-3 text-xs text-muted">The sponsor is an individual — there are no company, CR or purchase-order fields.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Sponsor type" required options={m.sponsorTypes || []} value={v.sponsorType} onChange={set('sponsorType')} error={f.sponsorType} />
        <Input label="Sponsor full name" required maxLength={191} value={v.customer} onChange={set('customer')} error={f.customer} />
        <Input label="QID / sponsor reference" autoComplete="off" maxLength={200} value={v.qid} onChange={set('qid')} error={f.qid}
          hint={item?.hasQid ? `Saved: ${item.qidMasked}. Stored encrypted; leave blank to keep the saved value.` : 'Stored encrypted; only the last characters are ever shown.'} />
        <Input label="Mobile" type="tel" maxLength={40} value={v.mobile} onChange={set('mobile')} error={f.mobile} />
        <Input label="Address" className="sm:col-span-2" maxLength={191} value={v.address} onChange={set('address')} error={f.address} />
        <div>
          <Input label="Worker category" required list="dom-categories" maxLength={40} placeholder="e.g. Housemaid" value={v.category} onChange={set('category')} error={f.category} hint="Pick from the list or type a new one." />
          <datalist id="dom-categories">{(m.categories || []).map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        <div>
          <Input label="Worker nationality" required list="dom-countries" maxLength={60} placeholder="e.g. Philippines" value={v.origin} onChange={set('origin')} error={f.origin} />
          <datalist id="dom-countries">{(m.countries || []).map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        <Input label="Worker name" maxLength={160} value={v.workerName} onChange={set('workerName')} error={f.workerName} hint="Optional (V4 worker field)." />
        <Input label="Worker passport no." maxLength={30} value={v.workerPassport} onChange={set('workerPassport')} error={f.workerPassport} />
        <Select label="Status" required options={m.statuses || []} value={v.status} onChange={set('status')} error={f.status} hint={item ? 'Use “Next step” on the case to move one step at a time.' : undefined} />
        <Input label="Next action" maxLength={191} value={v.nextAction} onChange={set('nextAction')} error={f.nextAction} />
        <Input label="Arrival date" type="date" value={v.arrivalDate} onChange={set('arrivalDate')} error={f.arrivalDate} />
        <Input label="Handover date" type="date" min={v.arrivalDate || undefined} value={v.handoverDate} onChange={set('handoverDate')} error={f.handoverDate} hint="Starts the nine-month guarantee window." />
        <Input label="Handover evidence / note" className="sm:col-span-2" maxLength={191} value={v.handoverNote} onChange={set('handoverNote')} error={f.handoverNote} hint="Describe the evidence on file (e.g. signed handover form)." />
        <Textarea label="Notes" className="sm:col-span-2" maxLength={5000} value={v.notes} onChange={set('notes')} error={f.notes} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

// ───────────── fee agreement ─────────────
export function FeeAgreementForm({ caseRow, account, onClose, onSaved }) {
  const [v, setV] = useState({ agreedFee: account ? Number(account.agreedFee) : '', govFees: account ? Number(account.govFees) : '', notes: account?.notes || '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => {
    setBusy(true); setErr(null);
    try { onSaved(await api.put(`/domestic/${caseRow.id}/account`, { ...v, govFees: v.govFees === '' ? undefined : v.govFees })); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const f = errOf(err);
  return (
    <Modal open onClose={onClose} title={`Fee agreement — ${caseRow.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid gap-3">
        <Input label="Agreed recruitment fee (QAR)" required type="number" min="0" step="0.01" value={v.agreedFee} onChange={set('agreedFee')} error={f.agreedFee} />
        <Input label="Applicable government fees (QAR)" type="number" min="0" step="0.01" value={v.govFees} onChange={set('govFees')} error={f.govFees} hint="Used in refund estimates. Confirm against the signed contract and current rules." />
        <Input label="Notes" maxLength={191} value={v.notes} onChange={set('notes')} error={f.notes} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

// ───────────── payment (record / correct) ─────────────
export function PaymentForm({ caseRow, payment, meta, onClose, onSaved }) {
  const m = meta || {};
  const [v, setV] = useState({ direction: payment?.direction || 'Incoming', category: payment?.category || 'Advance', date: isoOf(payment?.date) || new Date().toISOString().slice(0, 10), amount: payment ? Number(payment.amount) : '', account: payment?.account || m.defaultAccount || 'QIIB', reference: payment?.reference || '', note: payment?.note || '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => {
    const val = e.target.value;
    // Outgoing is only ever a "Refund paid"; switching direction picks the matching type
    if (k === 'direction') setV({ ...v, direction: val, category: val === 'Outgoing' ? 'Refund paid' : v.category === 'Refund paid' ? 'Advance' : v.category });
    else setV({ ...v, [k]: val });
  };
  const save = async () => {
    setBusy(true); setErr(null);
    try { onSaved(payment ? await api.put(`/domestic/${caseRow.id}/payments/${payment.id}`, v) : await api.post(`/domestic/${caseRow.id}/payments`, v)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const f = errOf(err);
  const cats = (m.paymentCategories || []).filter((c) => (v.direction === 'Outgoing' ? c === 'Refund paid' : c !== 'Refund paid'));
  return (
    <Modal open onClose={onClose} title={payment ? `Correct payment ${payment.receiptNo || '#' + payment.id} — ${caseRow.code}` : `Record payment — ${caseRow.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Direction" required options={m.paymentDirections || ['Incoming', 'Outgoing']} value={v.direction} onChange={set('direction')} error={f.direction} hint="Incoming = received from the sponsor. Outgoing = a refund actually paid (record only after approval)." className="sm:col-span-2" />
        <Select label="Payment type" required options={cats} value={v.category} onChange={set('category')} error={f.category} />
        <Input label="Date" required type="date" value={v.date} onChange={set('date')} error={f.date} />
        <Input label="Amount (QAR)" required type="number" min="0.01" step="0.01" value={v.amount} onChange={set('amount')} error={f.amount} />
        <Select label="Account" required options={m.accounts || []} value={v.account} onChange={set('account')} error={f.account} />
        <Input label="Bank / QIIB reference" maxLength={191} className="sm:col-span-2" value={v.reference} onChange={set('reference')} error={f.reference} />
        <Input label="Remarks" maxLength={191} className="sm:col-span-2" value={v.note} onChange={set('note')} error={f.note} hint={payment ? 'The receipt number is kept. Payments cannot be deleted.' : 'A receipt number is issued automatically for incoming payments.'} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

// ───────────── refund claims ─────────────
const searchCases = (q) => api.get(`/domestic/lookup?q=${encodeURIComponent(q)}`);
const caseLabel = (c) => `${c.code} · ${c.customer || '(no name)'}`;

/** Server-side V.refundEstimate preview (debounced). */
function useEstimate(body, enabled) {
  const [est, setEst] = useState(null); const t = useRef();
  const key = JSON.stringify(body);
  useEffect(() => {
    if (!enabled) { setEst(null); return undefined; }
    clearTimeout(t.current);
    t.current = setTimeout(() => api.post('/domestic/refunds/estimate', JSON.parse(key)).then(setEst).catch(() => setEst(null)), 250);
    return () => clearTimeout(t.current);
  }, [key, enabled]);
  return est;
}
const EstimateBox = ({ est }) => (est ? (
  <div className="rounded-2xl border border-line bg-surface-2 p-3 text-sm">
    <div className="text-muted">{est.stage}</div>
    <div className="text-2xl font-bold">{est.estimate == null ? 'Review required' : money(est.estimate)}</div>
    <p className="mt-1 text-xs text-muted">{est.note}</p>
  </div>
) : null);
const num = (x) => (x === '' || x === null || x === undefined ? undefined : Number(x));

export function RefundForm({ claim, caseRef, meta, onClose, onSaved }) {
  const m = meta || {}; const max = m.refundRule?.totalMonths ?? 9;
  const [sel, setSel] = useState(caseRef ? { id: caseRef.id, label: caseLabel(caseRef) } : claim ? { id: claim.caseId, label: caseLabel(claim.domesticCase) } : null);
  const [v, setV] = useState({ monthsServed: claim?.monthsServed ?? '', reason: claim?.reason || '', evidence: claim?.evidence || '', feePaid: claim ? Number(claim.feePaid) : '', govFees: claim ? Number(claim.govFees) : '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const months = num(v.monthsServed);
  const est = useEstimate({ caseId: sel?.id, fee: num(v.feePaid), govFees: num(v.govFees), monthsServed: months, reason: v.reason }, !!sel && months !== undefined && months >= 0 && months <= max);
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { caseId: sel?.id, monthsServed: v.monthsServed, reason: v.reason, evidence: v.evidence, feePaid: num(v.feePaid), govFees: num(v.govFees) };
    try { onSaved(claim ? await api.put(`/domestic/refunds/${claim.id}`, body) : await api.post('/domestic/refunds', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const f = errOf(err);
  return (
    <Modal wide open onClose={onClose} title={claim ? `Edit refund claim ${claim.code}` : 'New refund claim'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!sel} onClick={save}>Save claim</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        {caseRef || claim ? <div className="text-sm sm:col-span-2"><span className="text-muted">Sponsor case:</span> <b>{sel?.label}</b></div>
          : <Lookup label="Sponsor case" required className="sm:col-span-2" value={sel} onChange={setSel} search={searchCases} render={caseLabel} error={f.caseId} placeholder="Case code or sponsor name" />}
        <Input label={`Completed months of service (0–${max})`} required type="number" min="0" max={max} step="1" value={v.monthsServed} onChange={set('monthsServed')} error={f.monthsServed} />
        <Select label="Reason for return / claim" required placeholder="Choose…" options={m.refundReasons || []} value={v.reason} onChange={set('reason')} error={f.reason} />
        <Textarea label="Evidence on file" required className="sm:col-span-2" maxLength={2000} value={v.evidence} onChange={set('evidence')} error={f.evidence} hint="What proves the reason (medical report, complaint letter, police report…). Required." />
        <Input label="Recruitment fee paid (QAR)" type="number" min="0" step="0.01" value={v.feePaid} onChange={set('feePaid')} error={f.feePaid} hint="Leave blank to use the payments received so far." />
        <Input label="Government fees (QAR)" type="number" min="0" step="0.01" value={v.govFees} onChange={set('govFees')} error={f.govFees} hint="Leave blank to use the fee agreement." />
        <div className="sm:col-span-2"><EstimateBox est={est} /></div>
        <p className="text-xs text-muted sm:col-span-2">The estimate is calculated and stored by the server. The claim then waits for the Managing Director’s decision; nothing is paid automatically.</p>
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

export function DecisionDialog({ claim, decision, onClose, onDone }) {
  const [note, setNote] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setErr(null);
    try { onDone(await api.post(`/domestic/refunds/${claim.id}/decision`, { decision, note })); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`${decision === 'Approved' ? 'Approve' : 'Reject'} refund claim ${claim.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button variant={decision === 'Approved' ? 'primary' : 'danger'} loading={busy} disabled={!note.trim()} onClick={run}>{decision === 'Approved' ? 'Approve' : 'Reject'}</Button></>}>
      <p className="mb-3 text-sm">This records your decision only. <b>No money is paid automatically</b> — record any actual refund payment separately as “Refund paid”.</p>
      <Textarea label="Decision note (required)" required maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} error={err?.fields?.note} />
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Refund claims table with the actions Next.js offers: Approve / Reject (MD), Edit / Delete while pending (finance). */
export function RefundTable({ items, canDecide, meta, onChanged, showCase = true }) {
  const toast = useToast();
  const [edit, setEdit] = useState(null); const [decide, setDecide] = useState(null);
  const del = async (r) => {
    if (!window.confirm(`Delete refund claim ${r.code}? Only pending claims can be deleted.`)) return;
    try { await api.del(`/domestic/refunds/${r.id}`); toast(`Refund claim ${r.code} deleted`); onChanged(); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <DataTable rows={items} empty="No refund claims." columns={[
        { key: 'code', label: 'Claim', render: (r) => <b>{r.code}</b> },
        ...(showCase ? [{ key: 'case', label: 'Case', render: (r) => `${r.domesticCase.code} · ${r.domesticCase.customer}` }] : []),
        { key: 'reason', label: 'Reason' },
        { key: 'monthsServed', label: 'Months', align: 'right' },
        { key: 'estimate', label: 'Estimate', align: 'right', render: (r) => (r.estimate == null ? 'Review required' : money(r.estimate)) },
        { key: 'status', label: 'Status', render: (r) => <RefundBadge status={r.status} /> },
        { key: 'decision', label: 'Decision', hideMobile: true, render: (r) => (r.decidedAt ? `${fmtDate(r.decidedAt)} — ${r.decisionNote}${r.decidedBy ? ` (${r.decidedBy})` : ''}` : '—') },
        { key: 'actions', label: '', render: (r) => (r.status === 'Pending review' ? (
          <span className="flex flex-wrap justify-end gap-1.5">
            {canDecide && <><Button size="sm" onClick={() => setDecide({ claim: r, decision: 'Approved' })}>Approve</Button><Button size="sm" variant="danger" onClick={() => setDecide({ claim: r, decision: 'Rejected' })}>Reject</Button></>}
            <Button size="sm" variant="secondary" onClick={() => setEdit(r)}>Edit</Button>
            <Button size="sm" variant="ghost" onClick={() => del(r)}>Delete</Button>
          </span>) : <span className="text-xs text-muted">Decided — kept for the audit trail</span>) },
      ]} />
      {!canDecide && <p className="mt-2 text-xs text-muted">Only the Managing Director can approve or reject a refund claim.</p>}
      {edit && <RefundForm claim={edit} meta={meta} onClose={() => setEdit(null)} onSaved={(x) => { setEdit(null); toast(`Refund claim ${x.code} updated`); onChanged(); }} />}
      {decide && <DecisionDialog {...decide} onClose={() => setDecide(null)} onDone={(x) => { setDecide(null); toast(`Refund claim ${x.code} ${x.status.toLowerCase()} — no payment was made`); onChanged(); }} />}
    </>
  );
}

/** Next.js RefundCalc – indicative estimate only (calculated by the server with the same rule). */
export function RefundCalc({ meta }) {
  const reasons = meta?.refundReasons || []; const max = meta?.refundRule?.totalMonths ?? 9;
  const [v, setV] = useState({ fee: '12000', gov: '500', months: '2', reason: reasons[1] || '' }); // same defaults as the Next.js calculator
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const months = num(v.months);
  const est = useEstimate({ fee: num(v.fee), govFees: num(v.gov), monthsServed: months, reason: v.reason }, months !== undefined && months >= 0 && months <= max);
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <Input label="Recruitment fee paid (QAR)" type="number" min="0" value={v.fee} onChange={set('fee')} />
        <Input label="Applicable government fees (QAR)" type="number" min="0" value={v.gov} onChange={set('gov')} />
        <Input label={`Completed months of service (0–${max})`} type="number" min="0" max={max} value={v.months} onChange={set('months')} />
        <Select label="Reason" options={reasons} value={v.reason} onChange={set('reason')} />
      </div>
      <EstimateBox est={est} />
    </div>
  );
}

/** Finance-only helper: true when the signed-in user may see money. */
export const useFinance = () => useAuth().moneyOpen('domestic_payments');
