import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, CardBody, ErrorBox, Input, PageHeader, Select, getPosition, useToast } from '@lgm/shared';
import { api } from '../api';
import { CompanyPicker, useMeta } from '../components/common';

export default function CheckIn() {
  const nav = useNavigate(); const toast = useToast(); const meta = useMeta();
  const [company, setCompany] = useState({ clientId: null, name: '' });
  const [extra, setExtra] = useState({ city: '', industry: '', purpose: '' });
  const [error, setError] = useState(null); const [fields, setFields] = useState({}); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const pos = await getPosition();
      const body = { purpose: extra.purpose || undefined, ...pos, ...(company.clientId ? { clientId: company.clientId } : { company: { name: company.name.trim(), city: extra.city || undefined, industry: extra.industry || undefined } }) };
      const v = await api.post('/visits/check-in', body);
      toast(`Checked in at ${v.client.name}`); nav(`/visits/${v.id}`);
    } catch (err) {
      setError(err); setFields(err.fields || {});
      if (err.details?.visitId) nav(`/visits/${err.details.visitId}`);
    } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Check in at a company" subtitle="Starts the visit clock. Your location is saved if you allow it. This is separate from office attendance." />
      <Card><CardBody>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <CompanyPicker value={company} onChange={setCompany} error={fields.clientId || fields['company.name']} />
          {!company.clientId && company.name.trim() && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Input label="City / area" value={extra.city} onChange={(e) => setExtra({ ...extra, city: e.target.value })} />
              <Select label="Industry" placeholder="Choose…" options={meta.data?.industries || []} value={extra.industry} onChange={(e) => setExtra({ ...extra, industry: e.target.value })} />
            </div>
          )}
          <Select label="Purpose of visit" placeholder="Choose…" options={meta.data?.purposes || []} value={extra.purpose} onChange={(e) => setExtra({ ...extra, purpose: e.target.value })} />
          <ErrorBox error={error} />
          <div className="flex gap-2"><Button type="submit" size="lg" loading={busy} disabled={!company.name.trim()}>📍 Check in now</Button><Button safe type="button" variant="ghost" onClick={() => nav(-1)}>Cancel</Button></div>
        </form>
      </CardBody></Card>
    </div>
  );
}
