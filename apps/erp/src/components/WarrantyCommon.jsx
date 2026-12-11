import { useState } from 'react';
import { Badge, Button, ErrorBox, Input, Modal, Select, Textarea, cx, useLoad } from '@lgm/shared';
import { api } from '../api';
import { Lookup, searchAllCompanies } from './common';

let metaCache = null;
/** Lists and wording from the server (Next.js C.warrantyStatuses, C.warrantyMonths, C.warrantyAlertDays, claim types …). */
export const useWarrantyMeta = () => useLoad(() => (metaCache ??= api.get('/warranty/meta').catch((e) => { metaCache = null; throw e; })), []);

const STATUS_TONE = { Pending: 'amber', 'Under Review': 'blue', 'Evidence Recorded': 'blue', 'Decision Made': 'teal', 'Agency Coordinated': 'teal', Closed: 'green' };
export const WarrantyStatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status] || 'gray'}>{status || '—'}</Badge>;
/** Same pill as the Next.js list: Expired, or "n d left" within the alert days; nothing for Closed cases. */
export function ExpiryBadge({ expiry }) {
  if (!expiry?.state) return null;
  return expiry.state === 'expired' ? <Badge tone="red">Expired</Badge> : <Badge tone="amber">{expiry.daysLeft} d left</Badge>;
}
export const searchCandidates = (q) => api.get(`/candidates?pageSize=20&q=${encodeURIComponent(q)}`).then((r) => r.items);
export const candidateLabel = (c) => `${c.code} · ${c.name}${c.client?.name ? ` · ${c.client.name}` : ''}`;
const searchDomestic = (q) => api.get(`/warranty/lookup/domestic?q=${encodeURIComponent(q)}`);
const domesticLabel = (d) => `${d.code} · ${d.customer || '—'}${d.workerName ? ` · ${d.workerName}` : ''}`;

/** Labour default = start + months (same day-clamping as the Next.js addMonths helper). */
function addMonths(isoDate, n) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
const iso = (d) => (d ? String(d).slice(0, 10) : '');

/** Create / edit form – the Next.js "Warranty case" form plus the recorded link and fact fields. */
export function WarrantyForm({ record, initial = {}, onClose, onSaved }) {
  const meta = useWarrantyMeta(); const m = meta.data;
  const w = record || {};
  const [mode, setMode] = useState(record ? (record.clientId ? 'company' : 'label') : initial.company ? 'company' : 'label');
  const [company, setCompany] = useState(record?.client ? { id: record.client.id, label: record.client.name } : initial.company || null);
  const [cand, setCand] = useState(record?.candidate ? { id: record.candidate.id, label: `${record.candidate.code} · ${record.candidate.name}` } : initial.candidate || null);
  const [dom, setDom] = useState(record?.domesticCase ? { id: record.domesticCase.id, label: domesticLabel(record.domesticCase) } : null);
  const [v, setV] = useState({
    division: w.division || initial.division || 'Labour', clientLabel: w.clientId ? '' : w.clientLabel || '', issue: w.issue || '', status: w.status || 'Pending',
    warrantyStart: iso(w.warrantyStart), warrantyExpiry: iso(w.warrantyExpiry), orderId: w.orderId || '', complaintDate: iso(w.complaintDate), claimType: w.claimType || '',
    resolvedAt: iso(w.resolvedAt), resolution: w.resolution || '', notes: w.notes || '',
  });
  const orders = useLoad(() => (mode === 'company' && company?.id ? api.get(`/orders?clientId=${company.id}&pageSize=200`).then((r) => r.items) : Promise.resolve([])), [mode, company?.id]);
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const f = err?.fields || {};
  const set = (k) => (e) => setV((s) => ({ ...s, [k]: e.target.value }));
  const months = m?.months?.[v.division];
  const preview = !v.warrantyExpiry && v.warrantyStart && months ? addMonths(v.warrantyStart, months) : '';
  const save = async () => {
    setBusy(true); setErr(null);
    const b = {
      division: v.division, issue: v.issue, status: v.status, warrantyStart: v.warrantyStart || null, warrantyExpiry: v.warrantyExpiry || null,
      candidateId: cand?.id ?? null, complaintDate: v.complaintDate || null, claimType: v.claimType, resolvedAt: v.resolvedAt || null, resolution: v.resolution, notes: v.notes,
      ...(mode === 'company' ? { clientId: company?.id ?? null, clientLabel: '', orderId: v.orderId ? Number(v.orderId) : null } : { clientId: null, clientLabel: v.clientLabel, orderId: null }),
      domesticCaseId: v.division === 'Domestic' ? dom?.id ?? null : null,
    };
    try { onSaved(record ? await api.put(`/warranty/${record.id}`, b) : await api.post('/warranty', b)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const canSave = v.issue.trim() && (mode === 'company' ? company : v.clientLabel.trim());
  return (
    <Modal wide open onClose={onClose} title={record ? `Edit ${record.code}` : 'New warranty case'}
      footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!canSave || !m} onClick={save}>Save</Button></>}>
      <ErrorBox error={meta.error} />
      <div className="flex flex-col gap-4">
        <div className="grid gap-3 md:grid-cols-3">
          <Select label="Division" required options={m?.divisions || [v.division]} value={v.division} onChange={set('division')} error={f.division} />
          <Select label="Status" required options={m?.statuses || [v.status]} value={v.status} onChange={set('status')} error={f.status} />
          <Input label="Issue" required maxLength={190} value={v.issue} onChange={set('issue')} error={f.issue} />
        </div>
        <div className="rounded-2xl border border-line p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold">Client / household
            <span className="ml-auto inline-flex overflow-hidden rounded-xl ring-1 ring-line">
              {[['company', 'Registered company'], ['label', 'Household / other']].map(([k, l]) => (
                <button key={k} type="button" onClick={() => setMode(k)} className={cx('px-3 py-1 text-xs font-semibold', mode === k ? 'bg-ink text-white' : 'bg-white text-ink-2')}>{l}</button>))}
            </span>
          </div>
          {mode === 'company'
            ? <div className="grid gap-3 md:grid-cols-2">
                <Lookup label="Company" required value={company} onChange={(c) => { setCompany(c); setV((s) => ({ ...s, orderId: '' })); }} search={searchAllCompanies} error={f.clientId} />
                <Select label="Linked order (optional)" placeholder="—" options={(orders.data || []).map((o) => [o.id, `${o.code} · ${o.qty} × ${o.trade}`])} value={v.orderId} onChange={set('orderId')} error={f.orderId}
                  hint={company ? 'Only orders of this company are listed.' : 'Choose the company first.'} disabled={!company} />
              </div>
            : <Input label="Client / household name" required maxLength={190} value={v.clientLabel} onChange={set('clientLabel')} error={f.clientLabel}
                hint="A name that matches a registered company is linked to that company automatically (as in the Next.js app)." />}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Lookup label="Candidate (optional)" value={cand} onChange={setCand} search={searchCandidates} render={candidateLabel} error={f.candidateId} />
          {v.division === 'Domestic' && <Lookup label="Domestic sponsor case (optional)" value={dom} onChange={setDom} search={searchDomestic} render={domesticLabel} error={f.domesticCaseId} />}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <Input label="Warranty start" type="date" value={v.warrantyStart} onChange={set('warrantyStart')} error={f.warrantyStart} />
          <Input label="Warranty expiry" type="date" value={v.warrantyExpiry} onChange={set('warrantyExpiry')} error={f.warrantyExpiry}
            hint={preview ? `Will be saved as ${preview} (start + ${months} months – illustrative, OQ-8).` : m?.expiryHelp} />
        </div>
        <div className="rounded-2xl border border-line p-3">
          <div className="mb-2 text-sm font-semibold">Complaint &amp; resolution <span className="font-normal text-muted">(facts only – no warranty or replacement rule is applied)</span></div>
          <div className="grid gap-3 md:grid-cols-3">
            <Input label="Complaint date" type="date" value={v.complaintDate} onChange={set('complaintDate')} error={f.complaintDate} />
            <Select label="Claim type" placeholder="—" options={m?.claimTypes || []} value={v.claimType} onChange={set('claimType')} error={f.claimType} />
            <Input label="Resolved date" type="date" value={v.resolvedAt} onChange={set('resolvedAt')} error={f.resolvedAt} />
            <Textarea label="Resolution" className="md:col-span-3" maxLength={2000} value={v.resolution} onChange={set('resolution')} error={f.resolution} />
            <Textarea label="Notes" className="md:col-span-3" value={v.notes} onChange={set('notes')} error={f.notes} />
          </div>
        </div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** "Next step" with a confirmation (Next.js AdvanceButton moves one status along C.warrantyStatuses). */
export function AdvanceDialog({ record, onClose, onDone }) {
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr(null);
    try { onDone(await api.post(`/warranty/${record.id}/advance`, { expected: record.status })); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Move to the next step?" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={go}>Move to {record.nextStatus}</Button></>}>
      <p className="text-sm"><b>{record.code}</b> moves from <b>{record.status}</b> to <b>{record.nextStatus}</b>. The change is recorded in the case history.</p>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
