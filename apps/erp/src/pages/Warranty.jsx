import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, PageHeader, Pager, Select, Stat, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, Section, searchAllCompanies } from '../components/common';
import { AdvanceDialog, ExpiryBadge, WarrantyForm, WarrantyStatusBadge, useWarrantyMeta } from '../components/WarrantyCommon';

/** Warranty & Replacements (Next.js /warranty): cases list with filters, "next step", expiry pill, create; detail page for the rest. */
export default function Warranty() {
  const nav = useNavigate(); const toast = useToast(); const meta = useWarrantyMeta(); const [sp] = useSearchParams();
  const [q, setQ] = useState({ q: '', division: '', status: '', expiring: sp.get('expiring') || '', open: sp.get('open') || '', archived: '', sort: '', page: 1 });
  const [client, setClient] = useState(null);
  const params = { ...q, clientId: client?.id || '' };
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/warranty?${qs}`), [qs]);
  const summary = useLoad(() => api.get('/warranty/summary'), []);
  const alerts = useLoad(() => api.get('/warranty/alerts'), []);
  const reload = () => { rows.reload(); summary.reload(); alerts.reload(); };
  useRealtime(['warranty:changed'], reload);
  const [adding, setAdding] = useState(false); const [advancing, setAdvancing] = useState(null);
  const filter = (patch) => setQ({ ...q, open: '', expiring: '', status: '', ...patch, page: 1 });
  const s = summary.data; const m = meta.data;
  return (
    <>
      <PageHeader title="Warranty & Replacements" subtitle="Track labour client warranty and domestic-worker statutory guarantees separately"
        actions={<><Button onClick={() => setAdding(true)}>+ New case</Button><Button safe variant="secondary" onClick={() => api.download(`/warranty?${qs}&format=csv`, 'warranty-cases.csv').catch(toast.error)}>Export CSV</Button></>} />
      <ErrorBox error={summary.error} />
      {s && <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open cases" value={s.open} tone="teal" hint="Not Closed" onClick={() => filter({ open: '1' })} />
        <Stat label={`Expiring ≤ ${s.alertDays} days`} value={s.expiringSoon} tone="amber" onClick={() => filter({ expiring: 'soon' })} />
        <Stat label="Expired, still open" value={s.expired} tone="red" onClick={() => filter({ expiring: 'expired' })} />
        <Stat label="Replacements recorded" value={s.replacementsLinked} tone="blue" />
      </div>}
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Input label="Search" placeholder="Case, client, candidate or issue" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Select label="Division" placeholder="All divisions" options={m?.divisions || []} value={q.division} onChange={(e) => setQ({ ...q, division: e.target.value, page: 1 })} />
        <Select label="Status" placeholder="All statuses" options={m?.statuses || []} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })} />
        <Select label="Expiry" placeholder="Any" options={[['alert', `Expired or ≤ ${m?.alertDays ?? 30} days`], ['soon', `≤ ${m?.alertDays ?? 30} days left`], ['expired', 'Expired']]} value={q.expiring} onChange={(e) => setQ({ ...q, expiring: e.target.value, page: 1 })} />
        <Lookup label="Client company" value={client} onChange={(c) => { setClient(c); setQ((x) => ({ ...x, page: 1 })); }} search={searchAllCompanies} />
        <Select label="Sort by" options={[['', 'Case number'], ['expiry', 'Expiry (soonest first)'], ['created', 'Newest first']]} value={q.sort} onChange={(e) => setQ({ ...q, sort: e.target.value, page: 1 })} />
        <div className="flex flex-col justify-end gap-2 pb-2">
          <Checkbox label="Open cases only" checked={q.open === '1'} onChange={(e) => setQ({ ...q, open: e.target.checked ? '1' : '', page: 1 })} />
          <Checkbox label="Show archived cases" checked={q.archived === '1'} onChange={(e) => setQ({ ...q, archived: e.target.checked ? '1' : '', page: 1 })} />
        </div>
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <p className="py-8 text-center text-sm text-muted">Loading…</p> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(w) => nav(`/warranty/${w.id}`)} empty={q.archived ? 'No archived warranty cases.' : 'No warranty cases.'} columns={[
          { key: 'code', label: 'Case', render: (w) => <b className="text-primary">{w.code}</b> },
          { key: 'division', label: 'Division' },
          { key: 'client', label: 'Client', render: (w) => w.clientName || '—' },
          { key: 'candidate', label: 'Candidate', render: (w) => (w.candidate ? `${w.candidate.code} · ${w.candidate.name}` : '—') },
          { key: 'issue', label: 'Issue', render: (w) => <span className="line-clamp-2">{w.issue}</span> },
          { key: 'status', label: 'Status', render: (w) => <WarrantyStatusBadge status={w.status} /> },
          { key: 'start', label: 'Start', hideMobile: true, render: (w) => fmtDate(w.warrantyStart) },
          { key: 'expiry', label: 'Expiry', render: (w) => <span className="inline-flex flex-wrap items-center gap-1.5">{w.warrantyExpiry ? fmtDate(w.warrantyExpiry) : '—'}<ExpiryBadge expiry={w.expiry} /></span> },
          { key: 'next', label: '', hideMobile: true, render: (w) => (w.nextStatus && !w.archivedAt
            ? <Button size="sm" variant="secondary" title={`Next step: ${w.nextStatus}`} onClick={(e) => { e.stopPropagation(); setAdvancing(w); }}>Next →</Button> : null) },
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="Alerts">
          <ErrorBox error={alerts.error} />
          {alerts.data && <AlertList title={alerts.data.expiring.label} items={alerts.data.expiring.items} render={(a) => <>{a.code} {a.client} — {fmtDate(a.warrantyExpiry)} <ExpiryBadge expiry={a.expiry} /></>} />}
          {alerts.data && <AlertList title={alerts.data.openComplaints.label} items={alerts.data.openComplaints.items} render={(a) => <>{a.code} {a.client} — {a.issue} <WarrantyStatusBadge status={a.status} /></>} />}
        </Section>
        <Section title="Case workflow">
          {m && <ol className="flex flex-wrap items-center gap-1.5 text-sm">{m.flow.map((f, i) => <li key={f} className="flex items-center gap-1.5"><span className="rounded-full bg-surface-2 px-3 py-1 font-semibold">{f}</span>{i < m.flow.length - 1 && <span className="text-muted">→</span>}</li>)}</ol>}
          {m && <p className="mt-3 rounded-xl border border-warn/30 bg-warn-l px-3 py-2 text-sm">{m.notice}</p>}
          <p className="mt-2 text-xs text-muted">Status list, warranty periods and replacement rules are awaiting client confirmation (W1–W4). Replacement candidates, claim type and resolution are recorded as facts only.</p>
        </Section>
      </div>
      {adding && <WarrantyForm onClose={() => setAdding(false)} onSaved={(w) => { setAdding(false); toast(`Warranty case ${w.code} opened`); nav(`/warranty/${w.id}`); }} />}
      {advancing && <AdvanceDialog record={advancing} onClose={() => setAdvancing(null)} onDone={(w) => { setAdvancing(null); toast(`${w.code} moved to ${w.status}`); reload(); }} />}
    </>
  );
}

function AlertList({ title, items, render }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 5);
  return (
    <div className="mb-3">
      <div className="mb-1 text-sm font-semibold">{title} <span className="text-muted">({items.length})</span></div>
      {items.length === 0 ? <p className="text-sm text-muted">None.</p> : (
        <ul className="divide-y divide-line text-sm">
          {shown.map((a) => <li key={a.id} className="py-1.5"><Link to={`/warranty/${a.id}`} className="hover:underline">{render(a)}</Link></li>)}
        </ul>
      )}
      {items.length > 5 && <button type="button" className="mt-1 text-xs font-semibold text-primary" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}
    </div>
  );
}
