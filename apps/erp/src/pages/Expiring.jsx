import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, ErrorBox, Loading, PageHeader, Tabs, fmtDate, useLoad, useRealtime } from '@lgm/shared';
import { api } from '../api';
import { Section, docLabel } from '../components/common';

const label = docLabel;
export default function Expiring() {
  const [days, setDays] = useState('30');
  const d = useLoad(() => api.get(`/documents/expiring?days=${days}`), [days]);
  useRealtime(['candidate:changed'], d.reload);
  const Row = ({ c, what, date, expired }) => (
    <li className="flex items-center justify-between gap-3 py-2"><Link to={`/candidates/${c.id}`}><b>{c.name}</b> <span className="text-xs text-muted">{c.code} · {c.status}</span><div className="text-sm text-ink-2">{what}</div></Link>
      <Badge tone={expired ? 'red' : 'amber'}>{expired ? 'Expired' : 'Expires'} {fmtDate(date)}</Badge></li>
  );
  return (
    <>
      <PageHeader title="Expiring documents" subtitle="Passports, visas, medicals, residence permits and other documents that have expired or expire soon." />
      <Tabs value={days} onChange={setDays} tabs={[['30', '30 days'], ['60', '60 days'], ['90', '90 days'], ['180', '6 months']]} />
      <ErrorBox error={d.error} />
      {!d.data ? <Loading /> : <div className="grid gap-4 lg:grid-cols-2">
        <Section title={`Documents (${d.data.documents.length})`}>{d.data.documents.length ? <ul className="divide-y divide-line">{d.data.documents.map((x) => <Row key={x.id} c={x.candidate} what={`${label(x.category)} v${x.version}`} date={x.expiryDate} expired={x.expired} />)}</ul> : <p className="text-sm text-muted">Nothing expiring</p>}</Section>
        <Section title={`Passports (${d.data.passports.length})`}>{d.data.passports.length ? <ul className="divide-y divide-line">{d.data.passports.map((x) => <Row key={x.id} c={x} what="Passport" date={x.passportExpiry} expired={x.expired} />)}</ul> : <p className="text-sm text-muted">Nothing expiring</p>}</Section>
      </div>}
    </>
  );
}
