import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Select, Textarea, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { clean } from '../components/common';

/** Step 3 — companies first, then orders. */
export default function Companies() {
  const nav = useNavigate(); const toast = useToast();
  const [q, setQ] = useState({ q: '', all: '', archived: '', sort: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/companies?${qs}`), [qs]);
  useRealtime(['company:changed', 'order:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Companies" subtitle="Step 3 · Recruitment clients. Add the company first, then its orders." actions={<><Button onClick={() => setAdding(true)}>+ Add company</Button><Button safe variant="secondary" onClick={() => api.download(`/companies?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <Card className="mb-4"><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Input label="Search" className="flex-1" placeholder="Name or city" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Checkbox label="Include marketing prospects" checked={q.all === '1'} onChange={(e) => setQ({ ...q, all: e.target.checked ? '1' : '', page: 1 })} />
        <Checkbox label="Show archived only" checked={q.archived === '1'} onChange={(e) => setQ({ ...q, archived: e.target.checked ? '1' : '', page: 1 })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(c) => nav(`/companies/${c.id}`)} empty={q.archived ? 'No archived companies' : 'No companies'} sort={q.sort} onSort={(sort) => setQ({ ...q, sort, page: 1 })} columns={[
        { key: 'name', label: 'Company', sort: 'name', render: (c) => <span className="font-semibold">{c.name}</span> },
        { key: 'sector', label: 'Sector', sort: 'sector', hideMobile: true, render: (c) => c.industry || c.sector || '—' },
        { key: 'city', label: 'City', sort: 'city' },
        { key: 'type', label: 'Type', render: (c) => c.archivedAt ? <Badge tone="red">Archived</Badge> : c.isRecruitmentClient ? <Badge tone="green">Client</Badge> : <Badge tone="gold">Prospect</Badge> },
        { key: 'orders', label: 'Orders', sort: 'orders', align: 'right', render: (c) => c._count.orders },
        { key: 'cands', label: 'Candidates', sort: 'candidates', align: 'right', render: (c) => c._count.candidates },
        { key: 'visas', label: 'Visa quotas', align: 'right', hideMobile: true, render: (c) => c._count.visaQuotas },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <CompanyForm onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); toast('Company added'); nav(`/companies/${c.id}`); }} />}
    </>
  );
}
export function CompanyForm({ company, onClose, onSaved }) {
  const [v, setV] = useState({ name: company?.name || '', industry: company?.industry || company?.sector || '', city: company?.city || '', address: company?.address || '', phone: company?.phone || '', email: company?.email || '', website: company?.website || '', crNo: company?.crNo || '', notes: company?.notes || '', stage: company?.stage === 'Prospect' ? 'Prospect' : 'Active' });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => { try { onSaved(company ? await api.put(`/companies/${company.id}`, clean(v)) : await api.post('/companies', clean(v))); } catch (e) { setErr(e); } };
  const f = err?.fields || {};
  return (
    <Modal open onClose={onClose} title={company ? 'Edit company' : 'Add company'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Company name" required className="sm:col-span-2" value={v.name} onChange={set('name')} error={f.name} />
        <Input label="Sector / industry" value={v.industry} onChange={set('industry')} />
        <Input label="City" value={v.city} onChange={set('city')} />
        <Input label="Phone" value={v.phone} onChange={set('phone')} />
        <Input label="E-mail" type="email" value={v.email} onChange={set('email')} error={f.email} />
        <Input label="CR number" value={v.crNo} onChange={set('crNo')} />
        <Select label="Status" options={['Active', 'Prospect']} value={v.stage} onChange={set('stage')} />
        <Input label="Address" className="sm:col-span-2" value={v.address} onChange={set('address')} />
        <Textarea label="Notes" className="sm:col-span-2" value={v.notes} onChange={set('notes')} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
