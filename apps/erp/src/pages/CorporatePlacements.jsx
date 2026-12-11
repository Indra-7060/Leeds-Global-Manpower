import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Loading, PageHeader, Pager, Select, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup } from '../components/common';
import { FeeStatus, PlacementForm, PlacementStage, companyLabel, searchCorporateCompanies, searchVacancies, useCorpMeta, vacancyLabel } from '../components/CorporateForms';

/** 6 · Corporate — candidate placements, local Qatar and overseas, from shortlist to confirmed joining (Next.js /corporate/candidates). */
export default function CorporatePlacements() {
  const nav = useNavigate(); const toast = useToast(); const meta = useCorpMeta(); const { can, moneyOpen } = useAuth(); const fin = moneyOpen('corporate_fees');
  const [q, setQ] = useState({ q: '', stage: '', source: '', archived: '', sort: '', page: 1 });
  const [co, setCo] = useState(null); const [vac, setVac] = useState(null);
  const qs = new URLSearchParams(Object.entries({ ...q, clientId: co?.id || '', vacancyId: vac?.id || '' }).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/corporate/placements?${qs}`), [qs]);
  useRealtime(['corporate:placement:changed', 'corporate:fee:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  const up = (k) => (e) => setQ({ ...q, [k]: e.target.value, page: 1 });
  return (
    <>
      <PageHeader title="Corporate placements" subtitle="6 · Corporate · Local Qatar candidates and overseas sourcing, from shortlist to confirmed joining"
        actions={<><Button onClick={() => setAdding(true)}>+ Add candidate</Button><Button safe variant="secondary" onClick={() => api.download(`/corporate/placements?${qs}&format=csv`, 'corporate-placements.csv').catch(toast.error)}>Export CSV</Button></>} />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Input label="Search" placeholder="Placement, candidate, vacancy, company" value={q.q} onChange={up('q')} />
        <Lookup label="Vacancy" value={vac} onChange={(v) => { setVac(v); setQ({ ...q, page: 1 }); }} search={searchVacancies} render={vacancyLabel} placeholder="Any vacancy" />
        <Lookup label="Company" value={co} onChange={(v) => { setCo(v); setQ({ ...q, page: 1 }); }} search={searchCorporateCompanies} render={companyLabel} placeholder="Any company" />
        <Select label="Stage" placeholder="Any" options={meta.data?.placementStages || []} value={q.stage} onChange={up('stage')} />
        <Select label="Source" placeholder="Any" options={meta.data?.placementSources || []} value={q.source} onChange={up('source')} />
        <Select label="Sort" options={[['', 'Newest first'], ['oldest', 'Oldest first'], ['code', 'Placement code'], ['candidate', 'Candidate name'], ['joining', 'Confirmed joining (latest first)']]} value={q.sort} onChange={up('sort')} />
        <div className="sm:col-span-2 lg:col-span-5"><Checkbox label="Show archived placements" checked={q.archived === '1'} onChange={(e) => setQ({ ...q, archived: e.target.checked ? '1' : '', page: 1 })} /></div>
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(p) => nav(`/corporate/placements/${p.id}`)} empty={q.archived ? 'No archived placements' : 'No corporate candidates yet — open a vacancy first.'} columns={[
          { key: 'code', label: 'Placement', render: (p) => <b className="text-primary">{p.code}</b> },
          { key: 'candidateName', label: 'Candidate' },
          { key: 'vacancy', label: 'Vacancy', render: (p) => `${p.vacancy.code} · ${p.vacancy.title}` },
          { key: 'company', label: 'Company', render: (p) => p.vacancy.client.name },
          { key: 'source', label: 'Source', hideMobile: true, render: (p) => p.source + (p.country ? ` (${p.country})` : '') },
          { key: 'stage', label: 'Stage', render: (p) => <><PlacementStage stage={p.stage} />{p.archivedAt && <Badge tone="amber" className="ml-1">Archived</Badge>}</> },
          { key: 'offerDate', label: 'Offer date', hideMobile: true, render: (p) => fmtDate(p.offerDate) },
          { key: 'joiningDate', label: 'Confirmed joining', render: (p) => fmtDate(p.joiningDate) },
          ...(fin ? [{ key: 'fee', label: 'Fee', render: (p) => <FeeStatus status={p.feeStatus} /> }] : []),
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <PlacementForm onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); toast(`${p.code} added`); nav(`/corporate/placements/${p.id}`); }} />}
    </>
  );
}
