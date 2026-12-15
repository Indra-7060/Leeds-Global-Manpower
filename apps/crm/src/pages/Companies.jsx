import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Select, Tabs, Textarea, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { OutcomeBadge, useMeta } from '../components/common';

export default function Companies() {
  const nav = useNavigate(); const toast = useToast(); const { can } = useAuth(); const meta = useMeta();
  const admin = can('crm.admin');
  const [q, setQ] = useState({ q: '', scope: admin ? 'all' : 'mine', status: '', archived: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/companies?${qs}`), [qs]);
  useRealtime(['company:changed', 'visit:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Companies" subtitle="Prospects and clients visited by the marketing team." actions={<><Button onClick={() => setAdding(true)}>+ Add company</Button></>} />
      <Tabs value={q.scope} onChange={(scope) => setQ({ ...q, scope, page: 1 })} tabs={[['mine', 'My companies'], ['all', 'All companies']]} />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" placeholder="Name, city, phone, contact" className="sm:col-span-2" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Select label="Latest outcome" placeholder="Any" options={meta.data?.outcomes || []} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })} />
        <Checkbox label="Show archived only" checked={q.archived === '1'} onChange={(e) => setQ({ ...q, archived: e.target.checked ? '1' : '', page: 1 })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(c) => nav(`/companies/${c.id}`)} empty="No companies found" columns={[
        { key: 'name', label: 'Company', render: (c) => <span className="font-semibold">{c.name} {c.archivedAt && <Badge tone="red">Archived</Badge>}</span> },
        { key: 'industry', label: 'Industry', hideMobile: true, render: (c) => c.industry || c.sector || '—' },
        { key: 'city', label: 'City' },
        { key: 'crmStatus', label: 'Latest outcome', render: (c) => <OutcomeBadge outcome={c.crmStatus} /> },
        { key: 'counts', label: 'Visits / leads', render: (c) => `${c._count.visits} / ${c._count.leads}` },
        { key: 'rc', label: 'Recruitment', hideMobile: true, render: (c) => c.isRecruitmentClient ? <Badge tone="green">Client</Badge> : <Badge>Prospect</Badge> },
        { key: 'assignedTo', label: 'Assigned to', hideMobile: true, render: (c) => c.assignedTo?.name || '—' },
        { key: 'updatedAt', label: 'Updated', hideMobile: true, render: (c) => fmtDate(c.updatedAt) },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <CompanyForm onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); toast('Company added'); nav(`/companies/${c.id}`); }} />}
    </>
  );
}
export function CompanyForm({ company, onClose, onSaved }) {
  const meta = useMeta(); const { can } = useAuth();
  const users = useLoad(() => (can('crm.admin') ? api.get('/users') : Promise.resolve([])), []);
  const [v, setV] = useState({ name: company?.name || '', industry: company?.industry || company?.sector || '', city: company?.city || '', address: company?.address || '', phone: company?.phone || '', email: company?.email || '', website: company?.website || '', crNo: company?.crNo || '', notes: company?.notes || '', assignedToId: company?.assignedToId || '' });
  const [err, setErr] = useState(null); const [fields, setFields] = useState({});
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => {
    // new company: leave blanks out; edit: send every field so a cleared one is removed (assignedToId only when chosen)
    const body = Object.fromEntries(Object.entries(v).filter(([k, x]) => x !== '' || (company && k !== 'assignedToId')));
    try { onSaved(company ? await api.put(`/companies/${company.id}`, body) : await api.post('/companies', body)); } catch (e) { setErr(e); setFields(e.fields || {}); }
  };
  return (
    <Modal open onClose={onClose} title={company ? 'Edit company' : 'Add company'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Company name" required className="sm:col-span-2" value={v.name} onChange={set('name')} error={fields.name} />
        <Select label="Industry" placeholder="Choose…" options={meta.data?.industries || []} value={v.industry} onChange={set('industry')} />
        <Input label="City / area" value={v.city} onChange={set('city')} />
        <Input label="Phone" value={v.phone} onChange={set('phone')} />
        <Input label="E-mail" type="email" value={v.email} onChange={set('email')} error={fields.email} />
        <Input label="Website" value={v.website} onChange={set('website')} />
        <Input label="CR number" value={v.crNo} onChange={set('crNo')} />
        <Input label="Address" className="sm:col-span-2" value={v.address} onChange={set('address')} />
        {can('crm.admin') && <Select label="Assigned executive" placeholder="—" className="sm:col-span-2" options={(users.data || []).filter((u) => !u.placeholder && u.active).map((u) => [u.id, u.name])} value={v.assignedToId} onChange={set('assignedToId')} />}
        <Textarea label="Notes" className="sm:col-span-2" value={v.notes} onChange={set('notes')} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
