import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Button, DL, DataTable, ErrorBox, Loading, PageHeader, Select, fmtDate, useAuth, useLoad, useReadOnly, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section } from '../components/common';
import { FeeStatus, HistorySection, PlacementForm, PlacementStage, VacancyBadge, VacancyForm, useCorpMeta } from '../components/CorporateForms';

/** One corporate vacancy: details, status, its candidate placements, archive / delete (administrators), history. */
export default function VacancyDetail() {
  const readOnly = useReadOnly(); // MD set Corporate to View only for this role: the status select saves at once, so it is disabled too
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can, moneyOpen } = useAuth(); const meta = useCorpMeta();
  const v = useLoad(() => api.get(`/corporate/vacancies/${id}`), [id]);
  useRealtime(['corporate:vacancy:changed', 'corporate:placement:changed'], v.reload);
  const [edit, setEdit] = useState(false); const [adding, setAdding] = useState(false); const [archiving, setArchiving] = useState(false); const [busy, setBusy] = useState(false);
  if (v.error) return <ErrorBox error={v.error} />;
  if (!v.data) return <Loading />;
  const x = v.data; const admin = can('erp.admin'); const fin = moneyOpen('corporate_fees'); const locked = !!x.archivedAt;
  const setStatus = async (status) => {
    if (status === x.status || !window.confirm(`Change ${x.code} from “${x.status}” to “${status}”?`)) return;
    setBusy(true);
    try { await api.put(`/corporate/vacancies/${x.id}/status`, { status }); toast(`Status changed to ${status}`); v.reload(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!window.confirm(`Delete vacancy ${x.code}? This cannot be undone.`)) return;
    try { await api.del(`/corporate/vacancies/${x.id}`); toast(`Vacancy ${x.code} deleted`); nav('/corporate/vacancies'); } catch (e) { toast.error(e); }
  };
  return (
    <>
      <PageHeader back={<Link to="/corporate/vacancies" className="mb-1 inline-block text-sm font-semibold text-primary">← Corporate vacancies</Link>} title={`${x.code} · ${x.title}`} subtitle={`${x.client.name} · ${x.quantity} position(s) · ${x.source}`}
        actions={<>
          {!locked && <Button onClick={() => setAdding(true)}>+ Add candidate</Button>}
          {!locked && <Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>}
          {!locked && admin && <Button variant="ghost" onClick={() => setArchiving(true)}>Archive</Button>}
          {admin && x.placements.length === 0 && <Button variant="ghost" onClick={del}>Delete</Button>}
        </>} />
      <ArchivedBanner record={{ ...x, name: x.code }} canRestore={admin} onRestore={() => api.post(`/corporate/vacancies/${x.id}/restore`).then(() => { toast('Vacancy restored'); v.reload(); }).catch(toast.error)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Section className="lg:col-span-2">
          <div className="mb-3"><VacancyBadge status={x.status} /></div>
          <DL items={[['Company', <Link key="c" to={`/companies/${x.client.id}`} className="text-primary underline">{x.client.name}</Link>], ['Job category', x.category], ['Positions', x.quantity], ['Candidate source', x.source], ['Opened', fmtDate(x.createdAt)], ['Notes', x.notes]]} />
        </Section>
        <Section title="Progress">
          <DL items={[['Candidates', x.summary.candidates], ['In progress', x.summary.active], ['Joined', `${x.summary.joined} of ${x.quantity}`]]} />
          {!locked && <div className="mt-4"><Select label="Status" options={meta.data?.vacancyStatuses || [x.status]} value={x.status} disabled={busy || readOnly} onChange={(e) => setStatus(e.target.value)} /></div>}
        </Section>
      </div>
      <Section title="Candidate placements" className="mt-4">
        <DataTable rows={x.placements} onRowClick={(p) => nav(`/corporate/placements/${p.id}`)} empty="No candidates yet — use “+ Add candidate”." columns={[
          { key: 'code', label: 'Placement', render: (p) => <b className="text-primary">{p.code}</b> },
          { key: 'candidateName', label: 'Candidate' },
          { key: 'source', label: 'Source', render: (p) => p.source + (p.country ? ` (${p.country})` : '') },
          { key: 'stage', label: 'Stage', render: (p) => <PlacementStage stage={p.stage} /> },
          { key: 'offerDate', label: 'Offer date', hideMobile: true, render: (p) => fmtDate(p.offerDate) },
          { key: 'joiningDate', label: 'Confirmed joining', render: (p) => fmtDate(p.joiningDate) },
          ...(fin ? [{ key: 'fee', label: 'Fee', render: (p) => <FeeStatus status={p.feeStatus} /> }] : []),
        ]} />
      </Section>
      <HistorySection url={`/corporate/vacancies/${x.id}/history`} deps={[x.updatedAt, x.archivedAt, x.placements.length]} />
      {edit && <VacancyForm vacancy={x} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); toast('Vacancy saved'); v.reload(); }} />}
      {adding && <PlacementForm vacancy={x} onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); toast(`${p.code} added`); v.reload(); }} />}
      {archiving && <ArchiveDialog kind="vacancy" name={x.code} onClose={() => setArchiving(false)} onArchive={async (reason) => { await api.post(`/corporate/vacancies/${x.id}/archive`, { reason }); setArchiving(false); toast('Vacancy archived'); v.reload(); }} />}
    </>
  );
}
