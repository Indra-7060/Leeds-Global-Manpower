import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, CardBody, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Tabs, Textarea, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CompanyPicker, RequirementsEditor, TransferBadge, cleanReq } from '../components/common';

export default function Leads() {
  const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const [q, setQ] = useState({ status: '', q: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/leads?${qs}`), [qs]);
  useRealtime(['lead:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Leads → Recruitment" subtitle="Manpower requirements passed to the recruitment team. Each lead is converted into orders once." actions={<><Button onClick={() => setAdding(true)}>+ New lead</Button><Button variant="secondary" onClick={() => api.download(`/leads?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <Tabs value={q.status} onChange={(status) => setQ({ ...q, status, page: 1 })} tabs={[['', 'All'], ['NOT_SENT', 'Not sent'], ['PENDING', 'With recruitment'], ['TRANSFERRED', 'Converted'], ['RETURNED', 'Returned'], ['FAILED', 'Failed']]} />
      <Card className="mb-4"><CardBody><Input label="Search" placeholder="Lead number, company or trade" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} /></CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(l) => nav(`/leads/${l.id}`)} empty="No leads" columns={[
        { key: 'code', label: 'Lead', render: (l) => <span className="font-semibold text-primary">{l.code}</span> },
        { key: 'client', label: 'Company', render: (l) => l.client.name },
        { key: 'req', label: 'Requirements', render: (l) => l.requirements.map((r) => `${r.quantity} × ${r.trade}`).join(', ') },
        ...(can('crm.admin') ? [{ key: 'exec', label: 'Executive', hideMobile: true, render: (l) => l.executive?.name }] : []),
        { key: 'createdAt', label: 'Created', hideMobile: true, render: (l) => fmtDate(l.createdAt) },
        { key: 'status', label: 'Status', render: (l) => <TransferBadge status={l.transferStatus} /> },
        { key: 'orders', label: 'Orders', render: (l) => l.orders.map((o) => o.code).join(', ') || '—' },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <NewLead onClose={() => setAdding(false)} onSaved={(l) => { setAdding(false); toast(`Lead ${l.code} created`); nav(`/leads/${l.id}`); }} />}
    </>
  );
}
function NewLead({ onClose, onSaved }) {
  const [company, setCompany] = useState({ clientId: null, name: '' });
  const [reqs, setReqs] = useState([{ trade: '', quantity: 1 }]);
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState(null);
  const save = async () => { try { onSaved(await api.post('/leads', { clientId: company.clientId, notes: notes || undefined, requirements: cleanReq(reqs) })); } catch (e) { setErr(e); } };
  return (
    <Modal wide open onClose={onClose} title="New lead (requirement received by phone / e-mail)" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={!company.clientId || !reqs.length}>Create lead</Button></>}>
      <div className="flex flex-col gap-4">
        <CompanyPicker value={company} onChange={setCompany} label="Existing company" />
        <RequirementsEditor rows={reqs} onChange={setReqs} errors={err?.fields || {}} />
        <Textarea label="Notes for recruitment" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
