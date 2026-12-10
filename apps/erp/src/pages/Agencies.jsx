import { useState } from 'react';
import { Button, DataTable, ErrorBox, Input, Modal, PageHeader, Textarea, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
import { CountrySelect, clean } from '../components/common';

/** Overseas recruitment agencies that supply candidates. */
export default function Agencies() {
  const toast = useToast();
  const rows = useLoad(() => api.get('/agencies'), []);
  const [edit, setEdit] = useState(null);
  return (
    <>
      <PageHeader title="Overseas agencies" subtitle="Agencies in the source countries. Used on orders and agency payments." actions={<Button onClick={() => setEdit({})}>+ Add agency</Button>} />
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data || []} onRowClick={setEdit} empty="No agencies yet" columns={[
        { key: 'name', label: 'Agency', render: (a) => <b>{a.name}</b> }, { key: 'country', label: 'Country' }, { key: 'contact', label: 'Contact', hideMobile: true },
        { key: 'phone', label: 'Phone' }, { key: 'email', label: 'E-mail', hideMobile: true }, { key: 'o', label: 'Orders', align: 'right', render: (a) => a._count.orders + a._count.agencyOrders },
      ]} />
      {edit && <AgencyForm agency={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); rows.reload(); toast('Agency saved'); }} />}
    </>
  );
}
function AgencyForm({ agency, onClose, onSaved }) {
  const [v, setV] = useState({ name: agency.name || '', country: agency.country || '', contact: agency.contact || '', phone: agency.phone || '', email: agency.email || '', notes: agency.notes || '' }); const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => { try { agency.id ? await api.put(`/agencies/${agency.id}`, clean(v)) : await api.post('/agencies', clean(v)); onSaved(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={agency.id ? 'Edit agency' : 'Add agency'} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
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
