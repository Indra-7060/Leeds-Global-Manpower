import { useState } from 'react';
import { Badge, Button, ErrorBox, Input, Modal, Select, Textarea, useLoad } from '@lgm/shared';
import { api } from '../api';
import { Lookup, searchCompanies } from './common';

let metaCache;
/** Statuses (C.demandStatuses), signed values and document categories from the API. */
export const useDemandMeta = () => useLoad(() => (metaCache ??= api.get('/demand-letters/meta').catch((e) => { metaCache = undefined; throw e; })), []);

const TONE = { Received: 'blue', 'Under Review': 'amber', Approved: 'green' };
export const DemandStatusBadge = ({ status }) => <Badge tone={TONE[status] || 'gray'}>{status || '—'}</Badge>;
export const SignedBadge = ({ signed }) => <Badge tone={signed === 'Yes' ? 'green' : 'gray'}>{signed === 'Yes' ? 'Signed' : 'Not signed'}</Badge>;

const iso = (d) => (d ? String(d).slice(0, 10) : '');

/**
 * Create / edit a demand letter (fields of the Next.js `demands` form, src/lib/forms.ts).
 * `company` ({ id, label }) and `order` ({ id, code, trade }) pre-fill the form from the company / order pages.
 * The order list only shows the chosen client's orders; the server enforces the same rule.
 */
export function DemandLetterForm({ letter, company, order, onClose, onSaved }) {
  const meta = useDemandMeta();
  const [co, setCo] = useState(company || (letter ? { id: letter.clientId, label: letter.client?.name } : null));
  const [v, setV] = useState({
    orderId: letter ? letter.orderId ?? '' : order?.id ?? '', letterDate: iso(letter?.letterDate), countries: letter?.countries || '', trades: letter?.trades || '', quantities: letter?.quantities || '',
    nationality: letter?.nationality || '', salaryBenefits: letter?.salaryBenefits || '', signed: letter?.signed || 'No', agencyAllocation: letter?.agencyAllocation || '', status: letter?.status || 'Received', notes: letter?.notes || '',
  });
  const orders = useLoad(() => (co?.id ? api.get(`/orders?clientId=${co.id}&pageSize=200`).then((r) => r.items) : Promise.resolve([])), [co?.id]);
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const f = err?.fields || {};
  const orderOpts = (orders.data || []).map((o) => [o.id, `${o.code} · ${o.qty} × ${o.trade} · ${o.status}`]);
  const cur = letter?.order || order;
  if (cur && String(v.orderId) === String(cur.id) && !orderOpts.some(([id]) => String(id) === String(cur.id))) orderOpts.unshift([cur.id, `${cur.code} · ${cur.trade || ''}`]);
  const pickClient = (c) => { setCo(c); setV((s) => ({ ...s, orderId: '' })); };
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { ...v, clientId: co?.id, orderId: v.orderId ? Number(v.orderId) : null, letterDate: v.letterDate || null };
    try { onSaved(letter ? await api.put(`/demand-letters/${letter.id}`, body) : await api.post('/demand-letters', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const lockClient = !!(company || order) && !letter;
  return (
    <Modal wide open onClose={onClose} title={letter ? `Edit ${letter.code}` : 'New demand letter'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save} disabled={!co}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        {lockClient ? <div className="text-sm"><span className="text-muted">Client:</span> <b>{co?.label}</b></div>
          : <Lookup label="Client" required value={co} onChange={pickClient} search={searchCompanies} error={f.clientId} />}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3">
          <Select label="Linked order" placeholder={co ? (orders.loading ? 'Loading…' : orderOpts.length ? '— none —' : 'No orders for this client') : 'Choose the client first'} disabled={!co} options={orderOpts} value={v.orderId} onChange={set('orderId')} error={f.orderId} className="md:col-span-2" />
          <Input label="Letter date" type="date" value={v.letterDate} onChange={set('letterDate')} error={f.letterDate} />
          <Input label="Countries" maxLength={200} value={v.countries} onChange={set('countries')} error={f.countries} />
          <Input label="Trades" maxLength={200} value={v.trades} onChange={set('trades')} error={f.trades} />
          <Input label="Trade-wise quantities" maxLength={200} placeholder="e.g. Mason 20, Helper 10" value={v.quantities} onChange={set('quantities')} error={f.quantities} />
          <Input label="Nationality" maxLength={200} value={v.nationality} onChange={set('nationality')} error={f.nationality} />
          <Input label="Salary & benefits" maxLength={200} className="md:col-span-2" value={v.salaryBenefits} onChange={set('salaryBenefits')} error={f.salaryBenefits} />
          <Select label="Signed letter received" options={meta.data?.signed || ['Yes', 'No']} value={v.signed} onChange={set('signed')} error={f.signed} />
          <Input label="Agency allocation" maxLength={200} className="md:col-span-2" value={v.agencyAllocation} onChange={set('agencyAllocation')} error={f.agencyAllocation} />
          <Select label="Status" required options={meta.data?.statuses || [v.status]} value={v.status} onChange={set('status')} error={f.status} />
        </div>
        <Textarea label="Notes" maxLength={5000} value={v.notes} onChange={set('notes')} error={f.notes} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
