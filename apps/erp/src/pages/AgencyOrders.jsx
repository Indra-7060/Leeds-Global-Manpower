import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button, Card, CardBody, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Select, Tabs, Textarea, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { AoBadge, Lookup, clean, money, orderLabel, searchOrders } from '../components/common';

/** Step 6 — what Leads Global owes overseas agencies per order, and what has been paid. */
export default function AgencyOrders() {
  const nav = useNavigate(); const toast = useToast(); const [sp, setSp] = useSearchParams();
  const [status, setStatus] = useState('');
  const [f, setF] = useState({ q: '', sort: '', page: 1 });
  const agencyId = sp.get('agencyId') || '';
  // the whole filtered list is loaded so the totals cover every matching order; the table shows it 25 rows at a time
  const qs = new URLSearchParams(Object.entries({ status, agencyId, q: f.q, sort: f.sort }).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/finance/agency-orders?${qs}`), [qs]);
  const agencies = useLoad(() => api.get('/agencies'), []);
  useRealtime(['finance:changed'], rows.reload);
  const adding = sp.has('new');
  const keep = (extra) => setSp({ ...(agencyId ? { agencyId } : {}), ...extra });
  const PAGE = 25; const all = rows.data || []; const pages = Math.max(1, Math.ceil(all.length / PAGE)); const page = Math.min(f.page, pages);
  const totals = all.filter((a) => a.status !== 'CANCELLED').reduce((t, a) => ({ total: t.total + a.total, paid: t.paid + a.paid, balance: t.balance + a.balance }), { total: 0, paid: 0, balance: 0 });
  return (
    <>
      <PageHeader title="Agency orders & payments" subtitle="Step 6 · Quantity × fee per head + other charges. Payments go into the finance ledger; wrong payments are cancelled, never deleted."
        actions={<><Button onClick={() => keep({ new: '' })}>+ Agency order</Button><Button safe variant="secondary" onClick={() => api.download(`/finance/agency-orders?${qs ? qs + '&' : ''}format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <div className="mb-4 grid grid-cols-3 gap-3 text-center">
        {[['Total', totals.total], ['Paid', totals.paid], ['Balance due', totals.balance]].map(([l, v]) => <div key={l} className="rounded-2xl border border-line bg-surface p-3"><div className="text-xs font-semibold uppercase text-muted">{l}</div><div className="text-lg font-bold">{money(v)}</div></div>)}
      </div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" className="sm:col-span-2" placeholder="Code, agency, order, trade or company" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} />
        <Select label="Agency" placeholder="All agencies" options={(agencies.data || []).map((a) => [String(a.id), a.name])} value={agencyId} onChange={(e) => { setF({ ...f, page: 1 }); setSp(e.target.value ? { agencyId: e.target.value } : {}); }} />
      </CardBody></Card>
      <Tabs value={status} onChange={(v) => { setStatus(v); setF({ ...f, page: 1 }); }} tabs={[['', 'All'], ['OPEN', 'Open'], ['PARTLY_PAID', 'Partly paid'], ['PAID', 'Paid'], ['CANCELLED', 'Cancelled']]} />
      <ErrorBox error={rows.error} />
      <DataTable rows={all.slice((page - 1) * PAGE, page * PAGE)} onRowClick={(a) => nav(`/agency-orders/${a.id}`)} empty="No agency orders" sort={f.sort} onSort={(sort) => setF({ ...f, sort, page: 1 })} columns={[
        { key: 'code', sort: 'code', label: 'Code', render: (a) => <b className="text-primary">{a.code}</b> },
        { key: 'agency', sort: 'agency', label: 'Agency', render: (a) => a.agency.name },
        { key: 'order', sort: 'order', label: 'Order', render: (a) => a.order ? `${a.order.code} · ${a.order.trade}` : '—' },
        { key: 'calc', label: 'Qty × fee', hideMobile: true, render: (a) => `${a.quantity} × ${money(a.feePerHead)}` },
        { key: 'total', sort: 'total', label: 'Total', align: 'right', render: (a) => money(a.total) },
        { key: 'paid', sort: 'paid', label: 'Paid', align: 'right', render: (a) => money(a.paid) },
        { key: 'balance', sort: 'balance', label: 'Balance', align: 'right', render: (a) => <b>{money(a.balance)}</b> },
        { key: 'status', sort: 'status', label: 'Status', render: (a) => <AoBadge status={a.status} /> },
        { key: 'date', sort: 'date', label: 'Date', hideMobile: true, render: (a) => fmtDate(a.orderDate) },
      ]} />
      <Pager page={page} pages={pages} total={all.length} onPage={(p) => setF({ ...f, page: p })} />
      {adding && <AgencyOrderForm orderId={sp.get('new')} onClose={() => keep({})} onSaved={(a) => { toast(`Agency order ${a.code} created`); nav(`/agency-orders/${a.id}`); }} />}
    </>
  );
}
export function AgencyOrderForm({ ao, orderId, onClose, onSaved }) {
  const agencies = useLoad(() => api.get('/agencies'), []);
  const pre = useLoad(() => (orderId ? api.get(`/orders/${orderId}`) : Promise.resolve(null)), [orderId]);
  const iso = (d) => (d ? String(d).slice(0, 10) : '');
  const [order, setOrder] = useState(null);
  const o = order || (pre.data ? { id: pre.data.id, label: `${pre.data.code} · ${pre.data.trade}`, raw: pre.data } : null);
  const [v, setV] = useState({ agencyId: ao?.agencyId || '', quantity: ao?.quantity ?? '', feePerHead: ao?.feePerHead ?? '', otherCharges: ao?.otherCharges ?? '', orderDate: iso(ao?.orderDate), status: ao?.status || 'OPEN', notes: ao?.notes || '' });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const total = (Number(v.quantity) || 0) * (Number(v.feePerHead) || 0) + (Number(v.otherCharges) || 0);
  const save = async () => { try { onSaved(ao ? await api.put(`/finance/agency-orders/${ao.id}`, clean({ ...v, agencyId: undefined })) : await api.post('/finance/agency-orders', clean({ ...v, orderId: o?.id }))); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={ao ? `Edit ${ao.code}` : 'New agency order'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        {ao ? <div className="col-span-2 text-sm"><span className="text-muted">Agency:</span> <b>{ao.agency.name}</b></div> : <Select label="Agency" required className="col-span-2" placeholder="Choose…" options={(agencies.data || []).map((a) => [a.id, `${a.name}${a.country ? ` (${a.country})` : ''}`])} value={v.agencyId} onChange={set('agencyId')} error={err?.fields?.agencyId} hint={agencies.data?.length === 0 ? 'Add agencies under Overseas agencies first' : undefined} />}
        {!ao && <Lookup label="For order (optional)" className="col-span-2" value={o} onChange={setOrder} search={searchOrders} render={orderLabel} />}
        <Input label="Quantity (workers)" type="number" min="1" required value={v.quantity} onChange={set('quantity')} error={err?.fields?.quantity} />
        <Input label="Fee per head (QAR)" type="number" min="0" step="0.01" required value={v.feePerHead} onChange={set('feePerHead')} error={err?.fields?.feePerHead} />
        <Input label="Other charges (QAR)" type="number" min="0" step="0.01" value={v.otherCharges} onChange={set('otherCharges')} />
        <Input label="Date" type="date" value={v.orderDate} onChange={set('orderDate')} />
        {ao && <Select label="Status" options={[['OPEN', 'Open'], ['PARTLY_PAID', 'Partly paid'], ['PAID', 'Paid'], ['CANCELLED', 'Cancelled']]} value={v.status} onChange={set('status')} />}
        <Textarea label="Notes" className="col-span-2" value={v.notes} onChange={set('notes')} />
        <div className="col-span-2 rounded-xl bg-surface-2 p-3 text-sm">Total: <b>{money(total)}</b></div>
        <div className="col-span-2"><ErrorBox error={err} /></div>
      </div>
    </Modal>
  );
}
