import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, CardBody, DataTable, ErrorBox, Input, PageHeader, Pager, Tabs, fmtDateTime, useLoad, useRealtime } from '@lgm/shared';
import { api } from '../api';
import { TransferBadge } from '../components/common';

/** Step 2 — leads sent by marketing. Each is converted into orders exactly once. */
export default function Leads() {
  const nav = useNavigate();
  const [q, setQ] = useState({ status: 'PENDING', q: '', sort: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/leads?${qs}`), [qs]);
  useRealtime(['lead:changed'], rows.reload);
  return (
    <>
      <PageHeader title="Marketing leads" subtitle="Step 2 · Convert a lead into orders, or return it to marketing if information is missing." />
      <Tabs value={q.status} onChange={(status) => setQ({ ...q, status, page: 1 })} tabs={[['PENDING', 'Waiting', rows.data?.waiting], ['FAILED', 'Failed'], ['TRANSFERRED', 'Converted'], ['RETURNED', 'Returned'], ['', 'All']]} />
      <Card className="mb-4"><CardBody><Input label="Search" placeholder="Lead number or company" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} /></CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(l) => nav(`/leads/${l.id}`)} empty="No leads here" sort={q.sort} onSort={(sort) => setQ({ ...q, sort, page: 1 })} columns={[
        { key: 'code', label: 'Lead', sort: 'code', render: (l) => <span className="font-semibold text-primary">{l.code}</span> },
        { key: 'client', label: 'Company', sort: 'company', render: (l) => l.client.name },
        { key: 'req', label: 'Requirements', render: (l) => l.requirements.map((r) => `${r.quantity} × ${r.trade}`).join(', ') },
        { key: 'exec', label: 'Executive', sort: 'executive', hideMobile: true, render: (l) => l.executive?.name },
        { key: 'sentAt', label: 'Sent', sort: 'sent', render: (l) => fmtDateTime(l.sentAt) },
        { key: 'status', label: 'Status', sort: 'status', render: (l) => <TransferBadge status={l.transferStatus} /> },
        { key: 'orders', label: 'Orders', render: (l) => l.orders.map((o) => o.code).join(', ') || '—' },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
    </>
  );
}
