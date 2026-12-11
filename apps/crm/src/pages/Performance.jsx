import { useState } from 'react';
import { Button, Card, CardBody, DataTable, ErrorBox, Input, PageHeader, Stat, todayQatar, useAuth, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
// columns that come from visit and follow-up records
const VISIT_KEYS = ['visits', 'companies', 'avgVisitMinutes', 'interested', 'ordersConfirmed', 'followUpsDone', 'followUpsOverdue'];

export default function Performance() {
  const toast = useToast(); const { can } = useAuth();
  const [q, setQ] = useState({ from: todayQatar().slice(0, 8) + '01', to: todayQatar() });
  const qs = new URLSearchParams(q).toString();
  const d = useLoad(() => api.get(`/insights/performance?${qs}`), [qs]);
  const rows = d.data?.rows || [];
  const vh = !!d.data?.visitsHidden; // the MD closed "Visits & Follow-ups" for this role
  const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const preset = (days) => { const t = new Date(`${todayQatar()}T00:00:00Z`); const f = new Date(t); f.setUTCDate(f.getUTCDate() - days + 1); setQ({ from: f.toISOString().slice(0, 10), to: todayQatar() }); };
  return (
    <>
      <PageHeader title="Performance report" subtitle={can('crm.admin') ? 'Attendance, visits, follow-ups and leads per executive' : 'Your activity'} actions={<>
        <Button variant="secondary" onClick={() => api.download(`/insights/performance?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button>
        <Button variant="secondary" onClick={() => window.print()}>Print</Button>
      </>} />
      <Card className="no-print mb-4"><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Input label="From" type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} />
        <Input label="To" type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} />
        <div className="flex flex-wrap gap-2"><Button size="sm" variant="ghost" onClick={() => preset(7)}>Last 7 days</Button><Button size="sm" variant="ghost" onClick={() => preset(30)}>Last 30 days</Button><Button size="sm" variant="ghost" onClick={() => setQ({ from: todayQatar().slice(0, 8) + '01', to: todayQatar() })}>This month</Button></div>
      </CardBody></Card>
      <p className="mb-3 hidden text-sm print:block">Period {q.from} to {q.to}</p>
      <ErrorBox error={d.error} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        {!vh && <><Stat label="Visits" value={sum('visits')} tone="blue" /><Stat label="Positive outcomes" value={sum('interested')} tone="teal" /><Stat label="Orders confirmed" value={sum('ordersConfirmed')} tone="green" /></>}
        <Stat label="Leads / manpower" value={`${sum('leads')} / ${sum('manpower')}`} tone="gold" />{!vh && <Stat label="Follow-ups overdue" value={sum('followUpsOverdue')} tone={sum('followUpsOverdue') ? 'red' : 'green'} />}
      </div>
      {vh && <p className="mb-3 text-sm text-muted">Visit and follow-up figures are hidden: your role has no access to “Visits &amp; Follow-ups”.</p>}
      <DataTable keyField="userId" rows={rows} empty="No executives" columns={[
        { key: 'name', label: 'Executive', render: (r) => `${r.executiveNo ? `#${r.executiveNo} ` : ''}${r.name}` },
        { key: 'daysPresent', label: 'Days present', align: 'right' }, { key: 'officeHours', label: 'Office hours', align: 'right' },
        { key: 'visits', label: 'Visits', align: 'right' }, { key: 'companies', label: 'Companies', align: 'right', hideMobile: true },
        { key: 'avgVisitMinutes', label: 'Avg visit (min)', align: 'right', hideMobile: true }, { key: 'interested', label: 'Positive', align: 'right' },
        { key: 'ordersConfirmed', label: 'Orders', align: 'right' }, { key: 'followUpsDone', label: 'F/U done', align: 'right' },
        { key: 'followUpsOverdue', label: 'F/U overdue', align: 'right' }, { key: 'leads', label: 'Leads', align: 'right' },
        { key: 'manpower', label: 'Manpower', align: 'right', hideMobile: true }, { key: 'leadsConverted', label: 'Converted', align: 'right' },
      ].filter((c) => !vh || !VISIT_KEYS.includes(c.key))} />
    </>
  );
}
