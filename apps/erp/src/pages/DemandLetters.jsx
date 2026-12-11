import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Badge, Button, Card, CardBody, DataTable, ErrorBox, Input, Loading, PageHeader, Pager, Select, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, searchCompanies } from '../components/common';
import { DemandLetterForm, DemandStatusBadge, SignedBadge, useDemandMeta } from '../components/DemandLetterForm';

/** Demand letter register (Next.js /demands): search, filters, sorting, paging, CSV export, add. */
export default function DemandLetters() {
  const nav = useNavigate(); const toast = useToast(); const meta = useDemandMeta();
  const [params] = useSearchParams();
  const [client, setClient] = useState(params.get('clientId') ? { id: Number(params.get('clientId')), label: '' } : null);
  const [orderId, setOrderId] = useState(params.get('orderId') || '');
  const [q, setQ] = useState({ q: '', status: '', signed: '', sort: 'date_desc', archived: '', page: 1 });
  const qs = new URLSearchParams(Object.entries({ ...q, clientId: client?.id || '', orderId }).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/demand-letters?${qs}`), [qs]);
  useRealtime(['demand:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  const first = rows.data?.items?.[0];
  // a client filter that came from a link (?clientId=) has no name yet – take it from the first row
  useEffect(() => { if (client && !client.label && first?.client?.id === client.id) setClient({ id: client.id, label: first.client.name }); }, [first?.client?.id]); // eslint-disable-line
  const setF = (k) => (e) => setQ({ ...q, [k]: e.target.value, page: 1 });
  const orderCode = orderId && first?.order?.id === Number(orderId) ? first.order.code : `#${orderId}`;
  return (
    <>
      <PageHeader title="Demand letters" subtitle="Step 1 · Client demand, trade-wise quantities, signed letters and approvals in one place."
        actions={<><Button onClick={() => setAdding(true)}>+ Demand letter</Button><Button safe variant="secondary" onClick={() => api.download(`/demand-letters?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Input label="Search" className="lg:col-span-2" placeholder="Reference, client, trade, country or order" value={q.q} onChange={setF('q')} />
        <Lookup key={client && !client.label ? 'pending' : 'ready'} label="Client" className="lg:col-span-2" placeholder="Any client" value={client} onChange={(c) => { setClient(c); setQ({ ...q, page: 1 }); }} search={searchCompanies} />
        <Select label="Status" placeholder="Any" options={meta.data?.statuses || []} value={q.status} onChange={setF('status')} />
        <Select label="Signed" placeholder="Any" options={[['Yes', 'Signed'], ['No', 'Not signed']]} value={q.signed} onChange={setF('signed')} />
        <Select label="Sort" options={[['date_desc', 'Letter date – newest first'], ['date_asc', 'Letter date – oldest first'], ['created_desc', 'Recently added'], ['created_asc', 'First added']]} value={q.sort} onChange={setF('sort')} />
        <Select label="Show" options={[['', 'Active letters'], ['1', 'Archived letters']]} value={q.archived} onChange={setF('archived')} />
        {orderId && <div className="flex items-end"><button type="button" className="mb-2" onClick={() => setOrderId('')} title="Remove the order filter"><Badge tone="teal">Order {orderCode} ✕</Badge></button></div>}
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {!rows.data && !rows.error ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(d) => nav(`/demand-letters/${d.id}`)} empty={q.archived ? 'No archived demand letters' : 'No demand letters yet.'} columns={[
          { key: 'code', label: 'Reference', render: (d) => <b className="text-primary">{d.code}</b> },
          { key: 'client', label: 'Client', render: (d) => d.client.name },
          { key: 'order', label: 'Order', render: (d) => d.order?.code || '—' },
          { key: 'letterDate', label: 'Letter date', render: (d) => fmtDate(d.letterDate) },
          { key: 'countries', label: 'Countries', hideMobile: true, render: (d) => d.countries || '—' },
          { key: 'trades', label: 'Trades', render: (d) => d.trades || '—' },
          { key: 'signed', label: 'Signed', render: (d) => <SignedBadge signed={d.signed} /> },
          { key: 'docs', label: 'Scan', hideMobile: true, render: (d) => (d._count.documents ? '✓' : '—') },
          { key: 'status', label: 'Status', render: (d) => <DemandStatusBadge status={d.status} /> },
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <DemandLetterForm onClose={() => setAdding(false)} onSaved={(d) => { setAdding(false); toast(`Demand letter ${d.code} added`); nav(`/demand-letters/${d.id}`); }} />}
    </>
  );
}
