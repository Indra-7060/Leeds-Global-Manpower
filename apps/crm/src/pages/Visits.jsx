import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, CardBody, DataTable, ErrorBox, Input, PageHeader, Pager, Select, duration, fmtDate, fmtDateTime, fmtTime, minutesBetween, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { OutcomeBadge, VisitStatus, useMeta } from '../components/common';

export default function Visits() {
  const nav = useNavigate(); const toast = useToast(); const { can } = useAuth(); const meta = useMeta();
  const admin = can('crm.admin');
  const [q, setQ] = useState({ from: '', to: '', userId: '', outcome: '', status: '', q: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/visits?${qs}`), [qs]);
  const users = useLoad(() => (admin ? api.get('/users') : Promise.resolve([])), [admin]);
  useRealtime(['visit:changed'], rows.reload);
  const upd = (k) => (e) => setQ({ ...q, [k]: e.target.value, page: 1 });
  return (
    <>
      <PageHeader title="Company visits" subtitle={admin ? 'All executives' : 'Your visits'} actions={<>
        <Button onClick={() => nav('/visits/check-in')}>+ New visit (check in now)</Button>
        <Button variant="secondary" onClick={() => nav('/visits/record')}>+ Add a visit already done</Button>
        <Button safe variant="secondary" onClick={() => api.download(`/visits?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button>
      </>} />
      <Card className="mb-4 border-primary/20 bg-primary-xl/40"><CardBody className="text-sm text-ink-2">
        <b className="text-ink">How to add a visit:</b> press <b>New visit</b> when you arrive at the company: choose or type the company and the person you are meeting, and add their visiting card.
        When you leave, open the visit and press <b>Check out</b> to write the result, the remarks and when to follow up. If you could not check in on the spot, use <b>Add a visit already done</b> to enter everything at once.
      </CardBody></Card>
      <Card className="mb-4"><CardBody className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Input label="Search" placeholder="Company or person" className="col-span-2 md:col-span-1" value={q.q} onChange={upd('q')} />
        <Input label="From" type="date" value={q.from} onChange={upd('from')} />
        <Input label="To" type="date" value={q.to} onChange={upd('to')} />
        {admin && <Select label="Executive" placeholder="Everyone" value={q.userId} onChange={upd('userId')} options={(users.data || []).filter((u) => !u.placeholder).map((u) => [u.id, u.name])} />}
        <Select label="Outcome" placeholder="Any" value={q.outcome} onChange={upd('outcome')} options={meta.data?.outcomes || []} />
        <Select label="Status" placeholder="Any" value={q.status} onChange={upd('status')} options={[['IN_PROGRESS', 'In progress'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled']]} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(v) => nav(`/visits/${v.id}`)} empty="No visits found" columns={[
        { key: 'client', label: 'Company', render: (v) => v.client.name },
        { key: 'person', label: 'Person met', render: (v) => (v.personMet || v.contact) ? <span>{v.personMet || v.contact}{v.personMetDesignation && <span className="block text-xs text-muted">{v.personMetDesignation}</span>}</span> : '—' },
        { key: 'date', label: 'Date', render: (v) => fmtDate(v.date) },
        ...(admin ? [{ key: 'user', label: 'Executive', render: (v) => v.user?.name || (v.salesperson ? `${v.salesperson} (main website)` : '—') }] : []),
        { key: 'time', label: 'Time', render: (v) => `${fmtTime(v.checkInAt)} – ${v.checkOutAt ? fmtTime(v.checkOutAt) : '…'}` },
        { key: 'dur', label: 'Duration', hideMobile: true, render: (v) => duration(minutesBetween(v.checkInAt, v.checkOutAt)) },
        { key: 'status', label: 'Result', render: (v) => v.status === 'COMPLETED' ? <OutcomeBadge outcome={v.outcome} /> : <VisitStatus status={v.status} /> },
        { key: 'fu', label: 'Next follow-up', render: (v) => v.followUps?.[0] ? fmtDateTime(v.followUps[0].dueAt) : '—' },
        { key: 'cards', label: 'Cards', hideMobile: true, align: 'right', render: (v) => v._count?.documents || '—' },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
    </>
  );
}
