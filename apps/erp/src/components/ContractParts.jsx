import { useState } from 'react';
import { Badge, Button, ErrorBox, Input, Modal, Select, Textarea, useLoad } from '@lgm/shared';
import { api } from '../api';
import { Lookup } from './common';

/** Contract library helpers shared by Contracts.jsx and ContractDetail.jsx (mirrors the Next.js contracts page). */
let metaCache = null;
export const useContractMeta = () => useLoad(() => (metaCache ??= api.get('/contracts/meta').catch((e) => { metaCache = null; throw e; })), []);
export const NO_VIEW = 'Contracts are available to the Managing Director and Admin Manager.';

const BAND_TONE = { Expired: 'red', 'Within 7 days': 'red', 'Within 30 days': 'amber', 'Within 90 days': 'amber', OK: 'green' };
/** Expired / ≤ 7 / ≤ 30 / ≤ 90 days (V.expiryBand, alert days 90 / 30 / 7). */
export const ExpiryBadge = ({ band }) => (band ? <Badge tone={BAND_TONE[band] || 'gray'}>{band}</Badge> : <span className="text-muted">No expiry</span>);
export const fmtSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`);
const iso = (d) => (d ? String(d).slice(0, 10) : '');

/** Create / edit form — same fields and rules as the Next.js “Contract” form (forms-v8.ts) and saveContract. */
export function ContractForm({ contract, defaults = {}, onClose, onSaved }) {
  const meta = useContractMeta();
  const c = contract || {};
  const [v, setV] = useState({
    division: c.division || defaults.division || 'labour', title: c.title || '', agreementType: c.agreementType || 'Manpower supply agreement',
    signedDate: iso(c.signedDate), effectiveDate: iso(c.effectiveDate), expiryDate: iso(c.expiryDate), billingTerms: c.billingTerms || '', warrantyTerms: c.warrantyTerms || '', notes: c.notes || '',
  });
  const [client, setClient] = useState(c.client ? { id: c.client.id, label: c.client.name } : null);
  const [sponsor, setSponsor] = useState(c.domesticCase ? { id: c.domesticCase.id, label: `${c.domesticCase.code} · ${c.domesticCase.customer || '(no name)'}` } : null);
  const [order, setOrder] = useState(c.order ? { id: c.order.id, label: c.order.code } : null);
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const dom = v.division === 'domestic';
  const f = err?.fields || {};
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { ...v, clientId: dom ? null : client?.id ?? null, domesticCaseId: dom ? sponsor?.id ?? null : null, orderId: order?.id ?? null };
    try { onSaved(contract ? await api.put(`/contracts/${contract.id}`, body) : await api.post('/contracts', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open wide onClose={onClose} title={contract ? `Edit contract ${contract.code}` : 'New contract'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Division" required options={(meta.data?.divisions || []).map((d) => [d.value, d.label])} value={v.division} onChange={(e) => { setV({ ...v, division: e.target.value }); setOrder(null); }} error={f.division} />
        {dom
          ? <Lookup label="Individual sponsor (Domestic)" required value={sponsor} onChange={setSponsor} error={f.domesticCaseId} search={(q) => api.get(`/contracts/lookup/cases?q=${encodeURIComponent(q)}`)} render={(x) => `${x.code} · ${x.customer || '(no name)'}`} placeholder="Case code or sponsor name" />
          : <Lookup label="Company (Blue-Collar / Corporate)" required value={client} onChange={(x) => { setClient(x); if (!x || x.id !== client?.id) setOrder(null); }} error={f.clientId} search={(q) => api.get(`/contracts/lookup/clients?q=${encodeURIComponent(q)}`)} render={(x) => x.name} placeholder="Type the company name" />}
        <Input label="Title" required className="sm:col-span-2" maxLength={200} value={v.title} onChange={set('title')} error={f.title} />
        <Select label="Agreement type" required options={meta.data?.agreementTypes || [v.agreementType]} value={v.agreementType} onChange={set('agreementType')} error={f.agreementType} />
        <Lookup label="Linked order" value={order} onChange={setOrder} error={f.orderId} placeholder={dom || client ? 'Order code or trade' : 'Choose the company first'}
          search={(q) => (dom || client ? api.get(`/contracts/lookup/orders?q=${encodeURIComponent(q)}${!dom && client ? `&clientId=${client.id}` : ''}`) : Promise.resolve([]))} render={(x) => `${x.code} · ${x.client?.name ?? ''} · ${x.trade}`} />
        <Input label="Signed date" type="date" value={v.signedDate} onChange={set('signedDate')} error={f.signedDate} />
        <Input label="Effective date" type="date" value={v.effectiveDate} onChange={set('effectiveDate')} error={f.effectiveDate} />
        <Input label="Expiry date" type="date" value={v.expiryDate} onChange={set('expiryDate')} error={f.expiryDate} hint={`Alerts at ${(meta.data?.alertDays || [90, 30, 7]).join(' / ')} days.`} />
        <Textarea label="Billing terms" className="sm:col-span-2" maxLength={2000} value={v.billingTerms} onChange={set('billingTerms')} error={f.billingTerms} />
        <Textarea label="Warranty terms" className="sm:col-span-2" maxLength={2000} value={v.warrantyTerms} onChange={set('warrantyTerms')} error={f.warrantyTerms} />
        <Textarea label="Notes" className="sm:col-span-2" maxLength={2000} value={v.notes} onChange={set('notes')} error={f.notes} />
      </div>
      <p className="mt-3 text-xs text-muted">{dom ? 'Domestic contracts are filed by sponsor, never by company.' : 'Filed under the company folder.'}</p>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Upload a NEW version (the earlier files are never overwritten). */
export function UploadVersion({ contract, onClose, onSaved }) {
  const meta = useContractMeta();
  const [file, setFile] = useState(null); const [note, setNote] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const exts = meta.data?.uploadExtensions || []; const maxMB = meta.data?.uploadMaxMB;
  const go = async () => {
    if (!file) return;
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.append('file', file); if (note.trim()) fd.append('note', note.trim());
    try { onSaved(await api.upload(`/contracts/${contract.id}/versions`, fd)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const next = (contract.versions?.reduce((m, x) => Math.max(m, x.version), 0) ?? 0) + 1;
  return (
    <Modal open onClose={onClose} title={`Upload ${contract.code} — version ${next}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!file} onClick={go}>Upload</Button></>}>
      <p className="mb-3 text-sm text-ink-2">The file is stored <b>encrypted</b> as a new version; earlier versions are kept and stay downloadable.</p>
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink-2">File <span className="text-bad">*</span>
          <input type="file" accept={exts.map((e) => '.' + e).join(',')} onChange={(e) => { setFile(e.target.files?.[0] || null); setErr(null); }} className="field-input" />
          <span className="text-xs font-normal text-muted">Allowed: {exts.join(', ') || '…'}{maxMB ? ` · max ${maxMB} MB` : ''}</span>
        </label>
        <Input label="Note (optional)" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. signed copy, amendment 1" />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
