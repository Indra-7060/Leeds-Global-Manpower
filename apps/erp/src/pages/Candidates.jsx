import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button, Card, CardBody, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Select, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CountrySelect, Lookup, StageBadge, clean, orderLabel, searchOrders, useCandidateMeta } from '../components/common';

export default function Candidates() {
  const nav = useNavigate(); const toast = useToast(); const meta = useCandidateMeta(); const [sp] = useSearchParams();
  const [q, setQ] = useState({ q: '', status: sp.get('status') || '', step: '', orderId: sp.get('orderId') || '', sort: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/candidates?${qs}`), [qs]);
  useRealtime(['candidate:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  const steps = meta.data?.steps || [];
  return (
    <>
      <PageHeader title="Candidates" subtitle="Step 7 · Every candidate belongs to an order and moves through the nine-step process." actions={<><Button onClick={() => setAdding(true)}>+ Add candidate</Button><Button safe variant="secondary" onClick={() => api.download(`/candidates?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" placeholder="Name, code or passport" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Select label="Stage" placeholder="Any" options={meta.data?.stages || []} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })} />
        <Select label="Next process step" placeholder="Any" options={[...steps.map((s) => [s.key, s.label]), ['COMPLETE', 'Complete']]} value={q.step} onChange={(e) => setQ({ ...q, step: e.target.value, page: 1 })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(c) => nav(`/candidates/${c.id}`)} empty="No candidates" sort={q.sort} onSort={(sort) => setQ({ ...q, sort, page: 1 })} columns={[
        { key: 'name', label: 'Candidate', sort: 'name', render: (c) => <span><b>{c.name}</b><div className="text-xs text-muted">{c.code} · {c.passport || 'no passport'}</div></span> },
        { key: 'company', label: 'Company / order', sort: 'company', render: (c) => <span>{c.client.name}<div className="text-xs text-muted">{c.order?.code} · {c.order?.trade}</div></span> },
        { key: 'country', label: 'Country', sort: 'country', hideMobile: true },
        { key: 'status', label: 'Stage', sort: 'stage', render: (c) => <StageBadge stage={c.status} /> },
        { key: 'progress', label: 'Process', sort: 'progress', render: (c) => <Progress process={c.process} steps={steps} /> },
        { key: 'docs', label: 'Docs', sort: 'docs', align: 'right', hideMobile: true, render: (c) => c._count.documents },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <CandidateForm onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); toast(`Candidate ${c.code} added`); nav(`/candidates/${c.id}`); }} />}
    </>
  );
}
/** Nine small segments: green = done, blue = in progress, red = failed. */
export function Progress({ process, steps }) {
  const col = { DONE: 'bg-ok', IN_PROGRESS: 'bg-info', PENDING: 'bg-warn', FAILED: 'bg-bad' };
  return <div className="flex gap-0.5" title={steps.map((s) => `${s.label}: ${process?.[s.status] || '—'}`).join('\n')}>{steps.map((s) => <span key={s.key} className={`h-2 w-3 rounded-sm ${col[process?.[s.status]] || 'bg-line'}`} />)}</div>;
}

export function CandidateForm({ order, candidate, onClose, onSaved }) {
  const iso = (d) => (d ? String(d).slice(0, 10) : '');
  const [o, setO] = useState(order ? { id: order.id, label: orderLabel(order), raw: order } : candidate?.order ? { id: candidate.order.id, label: `${candidate.order.code} · ${candidate.order.trade}` } : null);
  const c = candidate || {};
  const [v, setV] = useState({ name: c.name || '', passport: c.passport || '', country: c.country || order?.country || '', trade: c.trade || '', agency: c.agency || '', phone: c.phone || '', email: c.email || '', nationality: c.nationality || '', dateOfBirth: iso(c.dateOfBirth), passportExpiry: iso(c.passportExpiry), experience: c.experience || '', visaNumber: c.visaNumber || '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const f = err?.fields || {};
  const save = async () => {
    setBusy(true); setErr(null);
    try { onSaved(candidate ? await api.put(`/candidates/${candidate.id}`, clean({ ...v, orderId: o?.id })) : await api.post('/candidates', clean({ ...v, orderId: o?.id }))); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal wide open onClose={onClose} title={candidate ? `Edit ${candidate.code}` : 'Add candidate'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!o} onClick={save}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        {order ? <div className="text-sm"><span className="text-muted">Order:</span> <b>{o.label}</b></div> : <Lookup label={candidate ? 'Order (same company only)' : 'Order'} required value={o} onChange={setO} search={searchOrders} render={orderLabel} error={f.orderId} />}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <Input label="Full name" required className="col-span-2 md:col-span-1" value={v.name} onChange={set('name')} error={f.name} />
          <Input label="Passport number" value={v.passport} onChange={set('passport')} error={f.passport} />
          <Input label="Passport expiry" type="date" value={v.passportExpiry} onChange={set('passportExpiry')} />
          <CountrySelect label="Source country" required value={v.country} onChange={set('country')} error={f.country} />
          <Input label="Nationality" value={v.nationality} onChange={set('nationality')} />
          <Input label="Date of birth" type="date" value={v.dateOfBirth} onChange={set('dateOfBirth')} />
          <Input label="Trade (default: order trade)" value={v.trade} onChange={set('trade')} />
          <Input label="Agency" value={v.agency} onChange={set('agency')} />
          <Input label="Experience" value={v.experience} onChange={set('experience')} />
          <Input label="Phone" value={v.phone} onChange={set('phone')} />
          <Input label="E-mail" type="email" value={v.email} onChange={set('email')} error={f.email} />
          {candidate && <Input label="Visa number" value={v.visaNumber} onChange={set('visaNumber')} />}
        </div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
