import { useState } from 'react';
import { ArchiveDialog, ArchivedBanner, Badge, Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Modal, PageHeader, Textarea, useAuth, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
import { CountrySelect, clean } from '../components/common';

/** Overseas recruitment agencies that supply candidates. */
export default function Agencies() {
  const toast = useToast(); const { can } = useAuth();
  const [archived, setArchived] = useState(false);
  const rows = useLoad(() => api.get(`/agencies${archived ? '?archived=1' : ''}`), [archived]);
  const [edit, setEdit] = useState(null); const [archiving, setArchiving] = useState(null);
  const done = (msg) => { setEdit(null); setArchiving(null); rows.reload(); toast(msg); };
  return (
    <>
      <PageHeader title="Overseas agencies" subtitle="Agencies in the source countries. Used on orders and agency payments." actions={<Button onClick={() => setEdit({})}>+ Add agency</Button>} />
      <Card className="mb-4"><CardBody><Checkbox label="Show archived agencies only" checked={archived} onChange={(e) => setArchived(e.target.checked)} /></CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data || []} onRowClick={setEdit} empty={archived ? 'No archived agencies' : 'No agencies yet'} columns={[
        { key: 'name', label: 'Agency', render: (a) => <span><b>{a.name}</b> {a.archivedAt && <Badge tone="red">Archived</Badge>}</span> }, { key: 'country', label: 'Country' }, { key: 'contact', label: 'Contact', hideMobile: true },
        { key: 'phone', label: 'Phone' }, { key: 'email', label: 'E-mail', hideMobile: true }, { key: 'o', label: 'Orders', align: 'right', render: (a) => a._count.orders + a._count.agencyOrders },
      ]} />
      {edit && <AgencyForm agency={edit} isAdmin={can('erp.admin')} onClose={() => setEdit(null)} onSaved={() => done('Agency saved')} onArchive={() => { setArchiving(edit); setEdit(null); }}
        onRestore={() => api.post(`/agencies/${edit.id}/restore`).then(() => done('Agency restored')).catch(toast.error)} />}
      {archiving && <ArchiveDialog kind="agency" name={archiving.name} onClose={() => setArchiving(null)} onArchive={async (reason) => { await api.post(`/agencies/${archiving.id}/archive`, { reason }); done('Agency archived'); }} />}
    </>
  );
}
function AgencyForm({ agency, isAdmin, onClose, onSaved, onArchive, onRestore }) {
  const [v, setV] = useState({ name: agency.name || '', country: agency.country || '', contact: agency.contact || '', phone: agency.phone || '', email: agency.email || '', notes: agency.notes || '' }); const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => { try { agency.id ? await api.put(`/agencies/${agency.id}`, clean(v)) : await api.post('/agencies', clean(v)); onSaved(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={agency.id ? 'Edit agency' : 'Add agency'} footer={<>{agency.id && !agency.archivedAt && isAdmin && <Button variant="ghost" className="mr-auto text-bad" onClick={onArchive}>Archive…</Button>}<Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <ArchivedBanner record={agency} canRestore={isAdmin} onRestore={onRestore} />
      <div className="grid grid-cols-2 gap-3">
        <Input label="Agency name" required className="col-span-2" value={v.name} onChange={set('name')} error={err?.fields?.name} />
        <CountrySelect label="Country" value={v.country} onChange={set('country')} />
        <Input label="Contact person" value={v.contact} onChange={set('contact')} />
        <Input label="Phone" value={v.phone} onChange={set('phone')} />
        <Input label="E-mail" value={v.email} onChange={set('email')} />
        <Textarea label="Notes" className="col-span-2" value={v.notes} onChange={set('notes')} />
        <div className="col-span-2"><ErrorBox error={err} /></div>
      </div>
    </Modal>
  );
}
