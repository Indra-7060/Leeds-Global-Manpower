import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, DataTable, ErrorBox, Input, PageHeader, Pager, Select, Stat, Tabs, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section } from '../components/common';
import { ContractForm, ExpiryBadge, NO_VIEW } from '../components/ContractParts';

const DIVISION_TABS = [['all', 'All'], ['labour', 'Blue-Collar'], ['domestic', 'Domestic'], ['corporate', 'Corporate']];
const BANDS = ['Expired', 'Within 7 days', 'Within 30 days', 'Within 90 days', 'OK'];

/** Contract library — company folders (Blue-Collar / Corporate) and individual sponsor folders (Domestic); every version kept. */
export default function Contracts() {
  const { can } = useAuth();
  if (!can('erp.contracts.view')) return <><PageHeader title="Contract Library" /><ErrorBox error={NO_VIEW} /></>;
  return <ContractLibrary manage={can('erp.contracts.manage')} />;
}

function ContractLibrary({ manage }) {
  const nav = useNavigate(); const toast = useToast();
  const [q, setQ] = useState({ division: 'all', archived: '', band: '', q: '', sort: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([k, v]) => v && !(k === 'division' && v === 'all'))).toString();
  const list = useLoad(() => api.get(`/contracts?${qs}`), [qs]);
  useRealtime(['contract:changed'], list.reload);
  const [adding, setAdding] = useState(false); const [busy, setBusy] = useState('');
  const d = list.data; const m = d?.metrics; const arch = q.archived === '1';
  const download = async (key, url, name) => { setBusy(key); try { await api.download(url, name); } catch (e) { toast.error(e); } finally { setBusy(''); } };
  const pick = (patch) => setQ({ ...q, ...patch, page: 1 });
  return (
    <>
      <PageHeader title="Contract Library" subtitle="Company folders for Blue-Collar and Corporate · individual sponsor folders for Domestic · every version kept"
        actions={<>{manage && <Button onClick={() => setAdding(true)}>+ New contract</Button>}<Button safe variant="secondary" loading={busy === 'csv'} onClick={() => download('csv', `/contracts?${qs}&format=csv`, 'contracts.csv')}>Export CSV</Button></>} />
      <Tabs value={q.division} onChange={(division) => pick({ division })} tabs={DIVISION_TABS.map(([k, l]) => [k, l, d?.tabs?.[k]?.[arch ? 'archived' : 'active']])} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Contracts" value={m ? m.active : '…'} hint={m ? `${m.files} file(s) stored${m.archived ? ` · ${m.archived} archived` : ''}` : ''} onClick={() => pick({ band: '', archived: '' })} />
        <Stat label="Expired" tone="red" value={m ? m.expired : '…'} hint="Past expiry date" onClick={() => pick({ band: 'Expired', archived: '' })} />
        <Stat label="Within 7 days" tone="red" value={m ? m.within7 : '…'} hint="Urgent" onClick={() => pick({ band: 'Within 7 days', archived: '' })} />
        <Stat label="Within 30 / 90 days" tone="amber" value={m ? `${m.within30} / ${m.within90}` : '…'} hint="Renewal planning" onClick={() => pick({ band: 'Within 30 days', archived: '' })} />
      </div>
      <Card className="mb-4"><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Input label="Search" className="flex-1" placeholder="Code, company, sponsor, title or agreement type" value={q.q} onChange={(e) => pick({ q: e.target.value })} />
        <Select label="Expiry alert" placeholder="All" options={BANDS} value={q.band} onChange={(e) => pick({ band: e.target.value })} />
        <Select label="Sort" options={[['', 'Expiry date (soonest first)'], ['newest', 'Newest first'], ['code', 'Contract code'], ['title', 'Title']]} value={q.sort} onChange={(e) => pick({ sort: e.target.value })} />
        <Select label="Show" options={[['', 'Active'], ['1', `Archived${m ? ` (${m.archived})` : ''}`]]} value={q.archived} onChange={(e) => pick({ archived: e.target.value })} />
      </CardBody></Card>
      <ErrorBox error={list.error} />
      {list.loading && !d ? <div className="py-10 text-center text-sm text-muted">Loading contracts…</div> : (
        <DataTable rows={d?.items || []} onRowClick={(c) => nav(`/contracts/${c.id}`)} empty={arch ? 'No archived contracts.' : q.q || q.band ? 'No contracts match.' : 'No contracts yet.'} columns={[
          { key: 'code', label: 'Contract', render: (c) => <><b className="text-primary">{c.code}</b>{c.archivedAt && <div><Badge tone="gray">Archived</Badge></div>}</> },
          { key: 'division', label: 'Division', render: (c) => c.divisionLabel },
          { key: 'owner', label: 'Company / Sponsor', render: (c) => <><b>{c.owner}</b><div className="text-xs text-muted">{c.ownerKind}</div></> },
          { key: 'title', label: 'Agreement', render: (c) => <>{c.title}<div className="text-xs text-muted">{c.agreementType}{c.order ? ` · ${c.order.code}` : ''}</div></> },
          { key: 'expiry', label: 'Expiry', render: (c) => (c.expiryDate ? <>{fmtDate(c.expiryDate)}<div><ExpiryBadge band={c.band} /></div></> : '—') },
          { key: 'files', label: 'Files (original + versions)', hideMobile: true, render: (c) => (c.versions.length ? (
            <div className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
              {c.versions.map((v, i) => <Button safe key={v.id} size="sm" variant={i === c.versions.length - 1 ? 'secondary' : 'ghost'} title={v.filename} loading={busy === `v${v.id}`} onClick={() => download(`v${v.id}`, `/contracts/versions/${v.id}/download`, v.filename)}>⇩ v{v.version}</Button>)}
            </div>) : <span className="text-muted">No file yet</span>) },
        ]} />
      )}
      <Pager page={d?.page} pages={d?.pages} total={d?.total} onPage={(page) => setQ({ ...q, page })} />
      {d?.folders?.length > 0 && (
        <Section title="Download a whole folder (ZIP)" className="mt-4">
          <div className="flex flex-wrap gap-2">
            {d.folders.map((f) => <Button safe key={f.key} size="sm" variant="secondary" loading={busy === f.key} onClick={() => download(f.key, `/contracts/zip?${f.key}`, 'contracts.zip')}>⇩ {f.name} ({f.files} file{f.files > 1 ? 's' : ''})</Button>)}
            {q.division !== 'all' && <Button safe size="sm" loading={busy === 'division'} onClick={() => download('division', `/contracts/zip?division=${q.division}`, 'contracts.zip')}>⇩ Whole division</Button>}
          </div>
        </Section>
      )}
      <p className="mt-4 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-xs text-ink-2">
        Archiving hides a contract from alerts and the active list; <b>nothing is deleted</b> and every file stays downloadable under “Archived”. Files are stored <b>encrypted</b> on the server and are never overwritten — uploading again adds a new version. Every download and ZIP is written to the audit log, and each file’s checksum is verified on download so you receive the exact original. Virus scanning is <b>not installed</b> in this build (file type, size and content signature are checked). Contracts are visible to the Managing Director and Admin Manager only (assumption — to be confirmed with the client).
      </p>
      {adding && <ContractForm defaults={q.division !== 'all' ? { division: q.division } : {}} onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); toast(`Contract ${c.code} created`); nav(`/contracts/${c.id}`); }} />}
    </>
  );
}
