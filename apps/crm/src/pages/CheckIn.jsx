import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, CardBody, ErrorBox, Input, PageHeader, Select, getPosition, useToast } from '@lgm/shared';
import { api } from '../api';
import { CompanyPicker, useMeta } from '../components/common';

/** New company visit: company, the person met and the visiting card; the result is written at check-out. */
export default function CheckIn() {
  const nav = useNavigate(); const toast = useToast(); const meta = useMeta();
  const [company, setCompany] = useState({ clientId: null, name: '' });
  const [extra, setExtra] = useState({ city: '', industry: '', purpose: '' });
  const [person, setPerson] = useState({ personMet: '', personMetDesignation: '', personMetPhone: '', personMetEmail: '' });
  const [cards, setCards] = useState([]); const fileRef = useRef();
  const [error, setError] = useState(null); const [fields, setFields] = useState({}); const [busy, setBusy] = useState(false);
  const setP = (k) => (e) => setPerson({ ...person, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const pos = await getPosition();
      const who = Object.fromEntries(Object.entries(person).map(([k, v]) => [k, v.trim() || undefined]));
      const body = { purpose: extra.purpose || undefined, ...who, ...pos, ...(company.clientId ? { clientId: company.clientId } : { company: { name: company.name.trim(), city: extra.city || undefined, industry: extra.industry || undefined } }) };
      const v = await api.post('/visits/check-in', body);
      if (cards.length) {
        const fd = new FormData(); cards.forEach((f) => fd.append('files', f));
        try { await api.upload(`/visits/${v.id}/cards`, fd); } catch (err) { toast.error(err); }
      }
      toast(`Visit started at ${v.client.name}`); nav(`/visits/${v.id}`);
    } catch (err) {
      setError(err); setFields(err.fields || {});
      if (err.details?.visitId) nav(`/visits/${err.details.visitId}`);
    } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="New company visit" subtitle="Starts the visit clock when you arrive. Your location is saved if you allow it. You write the result and the follow-up when you check out." />
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Card><CardBody className="flex flex-col gap-4">
          <h2 className="font-bold">Company</h2>
          <CompanyPicker value={company} onChange={setCompany} error={fields.clientId || fields['company.name']} />
          {!company.clientId && company.name.trim() && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="City / area" value={extra.city} onChange={(e) => setExtra({ ...extra, city: e.target.value })} />
              <Select label="Industry" placeholder="Choose…" options={meta.data?.industries || []} value={extra.industry} onChange={(e) => setExtra({ ...extra, industry: e.target.value })} />
            </div>
          )}
          <Select label="Purpose of visit" placeholder="Choose…" options={meta.data?.purposes || []} value={extra.purpose} onChange={(e) => setExtra({ ...extra, purpose: e.target.value })} />
        </CardBody></Card>
        <Card><CardBody>
          <h2 className="font-bold">Person met</h2>
          <p className="mb-3 mt-0.5 text-sm text-muted">Whom you are meeting at the company. You can complete or change this at check-out.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Name" value={person.personMet} onChange={setP('personMet')} error={fields.personMet} />
            <Input label="Designation" value={person.personMetDesignation} onChange={setP('personMetDesignation')} />
            <Input label="Mobile" type="tel" value={person.personMetPhone} onChange={setP('personMetPhone')} />
            <Input label="E-mail" type="email" value={person.personMetEmail} onChange={setP('personMetEmail')} error={fields.personMetEmail} />
          </div>
        </CardBody></Card>
        <Card><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div><h2 className="font-bold">Visiting card</h2><p className="text-sm text-muted">{cards.length ? cards.map((f) => f.name).join(', ') : 'Photo or PDF, up to 6 files, 10 MB each.'}</p></div>
          <div className="flex gap-2">
            <input ref={fileRef} type="file" accept="image/*,application/pdf" capture="environment" multiple className="hidden" onChange={(e) => setCards([...e.target.files].slice(0, 6))} />
            <Button type="button" variant="secondary" onClick={() => fileRef.current.click()}>📷 {cards.length ? 'Change card' : 'Add card'}</Button>
            {cards.length > 0 && <Button safe type="button" variant="ghost" onClick={() => { setCards([]); fileRef.current.value = ''; }}>Remove</Button>}
          </div>
        </CardBody></Card>
        <ErrorBox error={error} />
        <div className="flex gap-2"><Button type="submit" size="lg" loading={busy} disabled={!company.name.trim()}>📍 Start visit (check in)</Button><Button safe type="button" variant="ghost" onClick={() => nav(-1)}>Cancel</Button></div>
      </form>
    </div>
  );
}
