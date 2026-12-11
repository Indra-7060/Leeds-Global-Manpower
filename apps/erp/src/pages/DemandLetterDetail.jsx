import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Badge, Button, DL, ErrorBox, Input, Loading, Modal, PageHeader, fmtDate, fmtDateTime, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section } from '../components/common';
import { DemandLetterForm, DemandStatusBadge, SignedBadge, useDemandMeta } from '../components/DemandLetterForm';

export default function DemandLetterDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const d = useLoad(() => api.get(`/demand-letters/${id}`), [id]);
  const h = useLoad(() => api.get(`/demand-letters/${id}/history`), [id]);
  const meta = useDemandMeta();
  const reload = () => { d.reload(); h.reload(); };
  useRealtime(['demand:changed'], (p) => (!p?.id || String(p.id) === String(id)) && reload());
  const [modal, setModal] = useState(null); const [busy, setBusy] = useState(false);
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <Loading />;
  const x = d.data; const admin = can('erp.admin'); const archived = !!x.archivedAt;
  const setStatus = async (status) => {
    if (!confirm(`Change the status of ${x.code} from “${x.status}” to “${status}”?`)) return;
    setBusy(true);
    try { await api.put(`/demand-letters/${x.id}/status`, { status }); toast(`${x.code} is now ${status}`); reload(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!confirm(`Delete demand letter ${x.code}? This cannot be undone.`)) return;
    try { await api.del(`/demand-letters/${x.id}`); toast(`Demand letter ${x.code} deleted`); nav('/demand-letters'); } catch (e) { toast.error(e); }
  };
  const docs = x.documents.filter((k) => k.category === 'DEMAND_LETTER');
  return (
    <>
      <PageHeader back={<Link to="/demand-letters" className="mb-1 inline-block text-sm font-semibold text-primary">← Demand letters</Link>} title={`${x.code} · ${x.client.name}`}
        subtitle={<span><Link className="text-primary" to={`/companies/${x.client.id}`}>{x.client.name}</Link>{x.order && <> · <Link className="text-primary" to={`/orders/${x.order.id}`}>{x.order.code} · {x.order.qty} × {x.order.trade}</Link></>}</span>}
        actions={<>
          {!archived && <Button variant="secondary" onClick={() => setModal('edit')}>Edit</Button>}
          {!archived && admin && <Button variant="ghost" onClick={() => setModal('archive')}>Archive</Button>}
          {admin && x.documents.length === 0 && <Button variant="ghost" className="text-bad" onClick={del}>Delete</Button>}
        </>} />
      <ArchivedBanner record={{ ...x, name: x.code }} canRestore={admin} onRestore={() => api.post(`/demand-letters/${x.id}/restore`).then(() => { toast('Demand letter restored'); reload(); }).catch(toast.error)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Letter details" className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap gap-2"><DemandStatusBadge status={x.status} /><SignedBadge signed={x.signed} />{x.client.archivedAt && <Badge tone="amber">Client archived</Badge>}</div>
          <DL items={[['Client', x.client.name], ['Linked order', x.order ? `${x.order.code} · ${x.order.qty} × ${x.order.trade} (${x.order.status})` : ''], ['Letter date', fmtDate(x.letterDate)], ['Countries', x.countries], ['Trades', x.trades],
            ['Trade-wise quantities', x.quantities], ['Nationality', x.nationality], ['Salary & benefits', x.salaryBenefits], ['Signed letter received', x.signed], ['Agency allocation', x.agencyAllocation],
            ['Added', `${fmtDate(x.createdAt)}${x.createdBy ? ` by ${x.createdBy}` : ''}`], ['Last changed', x.updatedAt ? fmtDateTime(x.updatedAt) : '']]} />
          {x.notes && <p className="mt-3 whitespace-pre-wrap text-sm text-ink-2"><b>Notes:</b> {x.notes}</p>}
        </Section>
        <Section title="Status">
          <div className="mb-3 text-sm">Current: <DemandStatusBadge status={x.status} /></div>
          {archived ? <p className="text-sm text-muted">Restore the letter to change its status.</p> : (
            <div className="flex flex-wrap gap-2">{(meta.data?.statuses || []).filter((s) => s !== x.status).map((s) => <Button key={s} size="sm" variant="secondary" disabled={busy} onClick={() => setStatus(s)}>Mark {s}</Button>)}</div>
          )}
        </Section>
      </div>
      <Section title="Scanned / signed letter" className="mt-4" actions={!archived && <Button size="sm" onClick={() => setModal('upload')}>{docs.length ? 'Replace (new version)' : '+ Upload letter'}</Button>}>
        <LetterVersions docs={docs} />
      </Section>
      <Section title="History" className="mt-4">
        <ErrorBox error={h.error} />
        {!h.data ? <Loading /> : h.data.length === 0 ? <p className="text-sm text-muted">No history yet.</p> : (
          <ol className="relative ml-2 border-l border-line">{h.data.map((e) => <li key={e.id} className="mb-3 ml-4"><span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full bg-primary" /><div className="text-sm">{e.text}</div><div className="text-xs text-muted">{fmtDateTime(e.at)}{e.user?.name && ` · ${e.user.name}`}{e.app === '' && ' · earlier app'}</div></li>)}</ol>
        )}
      </Section>
      {modal === 'edit' && <DemandLetterForm letter={x} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Demand letter saved'); reload(); }} />}
      {modal === 'upload' && <UploadLetter letter={x} replacing={docs.length > 0} onClose={() => setModal(null)} onSaved={(doc) => { setModal(null); toast(`Letter v${doc.version} uploaded`); reload(); }} />}
      {modal === 'archive' && <ArchiveDialog kind="demand letter" name={x.code} onClose={() => setModal(null)} onArchive={async (reason) => { await api.post(`/demand-letters/${x.id}/archive`, { reason }); setModal(null); toast('Demand letter archived'); reload(); }} />}
    </>
  );
}

/** Current version first; older versions stay listed and can still be opened. */
function LetterVersions({ docs }) {
  const toast = useToast();
  if (!docs.length) return <p className="text-sm text-muted">No scanned letter uploaded yet.</p>;
  const open = (d) => api.openFile(d.file.id).catch(toast.error);
  return (
    <ul className="divide-y divide-line text-sm">
      {docs.map((d) => (
        <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div className="min-w-0">
            <button type="button" className="max-w-full truncate text-left font-semibold text-primary underline" onClick={() => open(d)}>v{d.version} · {d.file.originalName}</button>
            <div className="text-xs text-muted">{fmtDateTime(d.createdAt)}{d.uploadedBy && ` · ${d.uploadedBy}`}{d.note && ` · ${d.note}`}</div>
          </div>
          {d.isCurrent ? <Badge tone="green">Current</Badge> : <Badge>Earlier version</Badge>}
        </li>
      ))}
    </ul>
  );
}

function UploadLetter({ letter, replacing, onClose, onSaved }) {
  const [file, setFile] = useState(null); const [note, setNote] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.append('category', 'DEMAND_LETTER'); fd.append('file', file); if (note.trim()) fd.append('note', note.trim());
    try { onSaved(await api.upload(`/demand-letters/${letter.id}/documents`, fd)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={replacing ? `Replace letter of ${letter.code}` : `Upload letter for ${letter.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!file} onClick={save}>Upload</Button></>}>
      <div className="flex flex-col gap-3">
        <Input label="File (PDF, image or Word)" required type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} error={err?.fields?.file} />
        <Input label="Note (optional)" maxLength={190} placeholder="e.g. signed and stamped copy" value={note} onChange={(e) => setNote(e.target.value)} />
        {replacing && <p className="text-xs text-muted">The new file becomes the current version. Earlier versions are kept and can still be opened.</p>}
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
