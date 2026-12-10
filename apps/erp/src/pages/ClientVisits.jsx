import { useState } from 'react';
import { Link } from 'react-router';
import { Card, CardBody, DataTable, ErrorBox, Input, PageHeader, Pager, fmtDate, useLoad, useRealtime } from '@lgm/shared';
import { api } from '../api';
import { TransferBadge } from '../components/common';

/** Step 1 — what marketing learned at client visits (read-only here). */
export default function ClientVisits() {
  const [q, setQ] = useState({ q: '', from: '', to: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/leads/client-visits?${qs}`), [qs]);
  useRealtime(['lead:changed'], rows.reload);
  return (
    <>
      <PageHeader title="Client visits & requirements" subtitle="Step 1 · Visits completed by the marketing team and the manpower they asked for." />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" placeholder="Company or trade" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Input label="From" type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value, page: 1 })} />
        <Input label="To" type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value, page: 1 })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} empty="No completed visits" columns={[
        { key: 'client', label: 'Company', render: (v) => <Link className="font-semibold text-primary" to={`/companies/${v.client.id}`}>{v.client.name}</Link> },
        { key: 'date', label: 'Date', render: (v) => fmtDate(v.date) },
        { key: 'user', label: 'Executive', render: (v) => v.user?.name },
        { key: 'outcome', label: 'Outcome' },
        { key: 'req', label: 'Requirements', render: (v) => v.requirements.length ? v.requirements.map((r) => `${r.quantity} × ${r.trade}`).join(', ') : '—' },
        { key: 'lead', label: 'Lead', render: (v) => v.leads[0] ? <Link to={`/leads/${v.leads[0].id}`} className="inline-flex items-center gap-2"><b className="text-primary">{v.leads[0].code}</b><TransferBadge status={v.leads[0].transferStatus} /></Link> : '—' },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
    </>
  );
}
