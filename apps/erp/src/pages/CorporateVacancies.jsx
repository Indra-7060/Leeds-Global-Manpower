import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Loading, PageHeader, Pager, Select, Stat, Tabs, fmtDate, fmtMoney, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup } from '../components/common';
import { CorporateCompanyForm, VacancyBadge, VacancyForm, companyLabel, searchCorporateCompanies, useCorpMeta } from '../components/CorporateForms';

/** 6 · Corporate — company vacancies (Next.js /corporate). The companies tab lists Client segment Corporate / Both. */
export default function CorporateVacancies() {
  const [tab, setTab] = useState('vacancies');
  const sum = useLoad(() => api.get('/corporate/summary'), []);
  useRealtime(['corporate:vacancy:changed', 'corporate:placement:changed', 'corporate:fee:changed'], sum.reload);
  const s = sum.data;
  return (
    <>
      <PageHeader title="Corporate vacancies" subtitle="6 · Corporate · Company clients — candidates sourced locally in Qatar or overseas" />
      {s && <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open vacancies" value={s.openVacancies} hint={`${s.openPositions} positions`} />
        <Stat label="Candidates" value={s.placements} hint="Active placements" tone="blue" />
        <Stat label="Joined this month" value={s.joinedThisMonth} hint="Confirmed joinings" tone="green" />
        {s.fees ? <Stat label="Overdue fees" value={s.fees.overdueCount} hint={`${fmtMoney(s.fees.overdueAmount)} overdue · ${fmtMoney(s.fees.outstanding)} outstanding`} tone="red" />
          : <Stat label="Workflow" value="Vacancy → joining" hint="Shortlist · interview · offer · confirmed joining" tone="gold" />}
      </div>}
      <Tabs tabs={[['vacancies', 'Vacancies'], ['companies', 'Corporate companies']]} value={tab} onChange={setTab} />
      {tab === 'vacancies' ? <VacancyList /> : <CompanyList />}
    </>
  );
}

function VacancyList() {
  const nav = useNavigate(); const toast = useToast(); const meta = useCorpMeta();
  const [q, setQ] = useState({ q: '', status: '', source: '', archived: '', sort: '', page: 1 });
  const [co, setCo] = useState(null);
  const qs = new URLSearchParams(Object.entries({ ...q, clientId: co?.id || '' }).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/corporate/vacancies?${qs}`), [qs]);
  useRealtime(['corporate:vacancy:changed', 'corporate:placement:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  const up = (k) => (e) => setQ({ ...q, [k]: e.target.value, page: 1 });
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button onClick={() => setAdding(true)}>+ New vacancy</Button>
        <Button safe variant="secondary" onClick={() => api.download(`/corporate/vacancies?${qs}&format=csv`, 'corporate-vacancies.csv').catch(toast.error)}>Export CSV</Button>
      </div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Input label="Search" className="lg:col-span-2" placeholder="Vacancy, title, category or company" value={q.q} onChange={up('q')} />
        <Lookup label="Company" value={co} onChange={(v) => { setCo(v); setQ({ ...q, page: 1 }); }} search={searchCorporateCompanies} render={companyLabel} placeholder="Any company" />
        <Select label="Status" placeholder="Any" options={meta.data?.vacancyStatuses || []} value={q.status} onChange={up('status')} />
        <Select label="Source" placeholder="Any" options={meta.data?.vacancySources || []} value={q.source} onChange={up('source')} />
        <Select label="Sort" options={[['', 'Newest first'], ['oldest', 'Oldest first'], ['code', 'Vacancy code'], ['company', 'Company name']]} value={q.sort} onChange={up('sort')} />
        <div className="sm:col-span-2 lg:col-span-5"><Checkbox label="Show archived vacancies" checked={q.archived === '1'} onChange={(e) => setQ({ ...q, archived: e.target.checked ? '1' : '', page: 1 })} /></div>
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(v) => nav(`/corporate/vacancies/${v.id}`)} empty={q.archived ? 'No archived vacancies' : 'No vacancies yet — add a corporate company, then open a vacancy.'} columns={[
          { key: 'code', label: 'Vacancy', render: (v) => <b className="text-primary">{v.code}</b> },
          { key: 'client', label: 'Company', render: (v) => v.client.name },
          { key: 'title', label: 'Job title' },
          { key: 'category', label: 'Category', hideMobile: true, render: (v) => v.category || '—' },
          { key: 'quantity', label: 'Positions', align: 'right' },
          { key: 'source', label: 'Source', hideMobile: true },
          { key: 'candidates', label: 'Candidates', render: (v) => `${v.candidates} (${v.joined} joined)` },
          { key: 'status', label: 'Status', render: (v) => <><VacancyBadge status={v.status} />{v.archivedAt && <Badge tone="amber" className="ml-1">Archived</Badge>}</> },
          { key: 'createdAt', label: 'Opened', hideMobile: true, render: (v) => fmtDate(v.createdAt) },
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <VacancyForm onClose={() => setAdding(false)} onSaved={(v) => { setAdding(false); toast(`Vacancy ${v.code} opened`); nav(`/corporate/vacancies/${v.id}`); }} />}
    </>
  );
}

function CompanyList() {
  const nav = useNavigate(); const toast = useToast(); const meta = useCorpMeta();
  const [q, setQ] = useState({ q: '', stage: '', archived: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/corporate/companies?${qs}`), [qs]);
  useRealtime(['company:changed', 'corporate:vacancy:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="mb-3 flex justify-end"><Button onClick={() => setAdding(true)}>+ New company</Button></div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" className="sm:col-span-2" placeholder="Company, sector or city" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Select label="Stage" placeholder="Any" options={meta.data?.clientStages || []} value={q.stage} onChange={(e) => setQ({ ...q, stage: e.target.value, page: 1 })} />
        <div className="sm:col-span-3"><Checkbox label="Show archived companies" checked={q.archived === '1'} onChange={(e) => setQ({ ...q, archived: e.target.checked ? '1' : '', page: 1 })} /></div>
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(c) => nav(`/companies/${c.id}`)} empty="No corporate companies yet — add one with “+ New company”." columns={[
          { key: 'name', label: 'Company', render: (c) => <b className="text-primary">{c.name}</b> },
          { key: 'sector', label: 'Sector', render: (c) => c.industry || c.sector || '—' },
          { key: 'segment', label: 'Division', render: (c) => (c.segment === 'Both' ? 'Corporate + Blue-Collar' : 'Corporate') },
          { key: 'stage', label: 'Stage', render: (c) => <><Badge tone={c.stage === 'Active' ? 'green' : 'gold'}>{c.stage}</Badge>{c.archivedAt && <Badge tone="amber" className="ml-1">Archived</Badge>}</> },
          { key: 'city', label: 'City', hideMobile: true, render: (c) => c.city || '—' },
          { key: 'v', label: 'Vacancies', render: (c) => `${c.openVacancies} open / ${c._count.vacancies}` },
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      <p className="mt-3 text-xs text-muted">Open a company to edit its details, contacts or archive it. Moving a company between divisions (Blue-Collar / Corporate / Both) is pending client confirmation (C4).</p>
      {adding && <CorporateCompanyForm onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); toast(`${c.name} added`); rows.reload(); }} />}
    </>
  );
}
