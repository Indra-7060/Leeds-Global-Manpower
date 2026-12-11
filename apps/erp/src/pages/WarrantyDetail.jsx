import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Badge, Button, DL, ErrorBox, Input, Loading, Modal, PageHeader, Select, cx, fmtDate, fmtDateTime, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, Section, StageBadge, docLabel } from '../components/common';
import { AdvanceDialog, ExpiryBadge, WarrantyForm, WarrantyStatusBadge, candidateLabel, searchCandidates, useWarrantyMeta } from '../components/WarrantyCommon';

export default function WarrantyDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can } = useAuth(); const meta = useWarrantyMeta();
  const c = useLoad(() => api.get(`/warranty/${id}`), [id]);
  const history = useLoad(() => api.get(`/warranty/${id}/history`), [id]);
  const reload = () => { c.reload(); history.reload(); };
  useRealtime(['warranty:changed'], reload);
  const [modal, setModal] = useState(null); const [upload, setUpload] = useState(null);
  if (c.error) return <><Link to="/warranty" className="mb-2 inline-block text-sm font-semibold text-primary">← Warranty & replacements</Link><ErrorBox error={c.error} /></>;
  if (!c.data) return <Loading />;
  const x = c.data; const admin = can('erp.admin'); const active = !x.archivedAt;
  const statuses = meta.data?.statuses || [];
  const del = async () => {
    if (!window.confirm(`Delete warranty case ${x.code}? This cannot be undone.`)) return;
    try { await api.del(`/warranty/${x.id}`); toast(`Warranty case ${x.code} deleted`); nav('/warranty'); } catch (e) { toast.error(e); }
  };
  const unlink = async () => {
    if (!window.confirm(`Remove the replacement candidate from ${x.code}? The candidate record itself is not changed.`)) return;
    try { await api.del(`/warranty/${x.id}/replacement`); toast('Replacement link removed'); reload(); } catch (e) { toast.error(e); }
  };
  const byCat = {};
  for (const d of x.documents) (byCat[d.category] ??= []).push(d);
  return (
    <>
      <PageHeader back={<Link to="/warranty" className="mb-1 inline-block text-sm font-semibold text-primary">← Warranty & replacements</Link>}
        title={`${x.code} · ${x.division}`}
        subtitle={x.client ? <Link className="text-primary" to={`/companies/${x.client.id}`}>{x.client.name}</Link> : <span>{x.clientLabel || '—'} <span className="text-muted">(household / unregistered client)</span></span>}
        actions={<>
          {active && x.nextStatus && <Button onClick={() => setModal('advance')}>Next step → {x.nextStatus}</Button>}
          {active && <Button variant="secondary" onClick={() => setModal('edit')}>Edit</Button>}
          {active && admin && <Button variant="ghost" onClick={() => setModal('archive')}>Archive</Button>}
          {admin && <Button variant="ghost" className="text-bad" disabled={x.deleteBlockers.length > 0} title={x.deleteBlockers.length ? `Cannot delete: ${x.deleteBlockers.join('; ')}` : 'Delete this case'} onClick={del}>Delete</Button>}
        </>} />
      <ArchivedBanner record={{ ...x, name: x.code }} canRestore={admin} onRestore={() => api.post(`/warranty/${x.id}/restore`).then(() => { toast('Warranty case restored'); reload(); }).catch(toast.error)} />

      <div className="grid gap-4 lg:grid-cols-3">
        <Section className="lg:col-span-2" title="Case">
          <div className="mb-3 flex flex-wrap gap-2"><WarrantyStatusBadge status={x.status} /><ExpiryBadge expiry={x.expiry} />{x.claimType && <Badge tone="blue">{x.claimType}</Badge>}</div>
          <DL items={[
            ['Issue', x.issue],
            ['Client / household', x.clientName],
            ['Warranty start', fmtDate(x.warrantyStart)],
            ['Warranty expiry', x.warrantyExpiry ? <span className="inline-flex items-center gap-2">{fmtDate(x.warrantyExpiry)}<ExpiryBadge expiry={x.expiry} /></span> : '—'],
            ['Linked order', x.order ? <Link className="text-primary" to={`/orders/${x.order.id}`}>{x.order.code} · {x.order.qty} × {x.order.trade}</Link> : '—'],
            x.division === 'Domestic' && ['Domestic sponsor case', x.domesticCase ? <Link className="text-primary" to={`/domestic/${x.domesticCase.id}`}>{x.domesticCase.code} · {x.domesticCase.customer}{x.domesticCase.workerName ? ` · ${x.domesticCase.workerName}` : ''}</Link> : '—'],
            ['Complaint date', fmtDate(x.complaintDate)],
            ['Claim type', x.claimType],
            ['Resolved date', fmtDate(x.resolvedAt)],
            ['Resolution', x.resolution],
            ['Notes', x.notes && <span className="whitespace-pre-line">{x.notes}</span>],
            ['Opened', `${fmtDateTime(x.createdAt)}${x.createdBy ? ` by ${x.createdBy}` : ''}`],
          ]} />
          {meta.data && <p className="mt-4 text-xs text-muted">{meta.data.expiryHelp}</p>}
        </Section>
        <Section title="Workflow">
          <ol className="relative ml-2 border-l border-line">
            {statuses.map((s, i) => {
              const cur = statuses.indexOf(x.status); const done = i < cur; const now = i === cur;
              return (
                <li key={s} className="mb-3 ml-4">
                  <span className={cx('absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full', now ? 'bg-primary' : done ? 'bg-ok' : 'bg-line')} />
                  <div className={cx('text-sm', now ? 'font-bold text-ink' : done ? 'text-ink-2' : 'text-muted')}>{s}{now && ' · current'}</div>
                </li>
              );
            })}
          </ol>
          {active && x.nextStatus && <Button size="sm" className="mt-1" onClick={() => setModal('advance')}>Next step → {x.nextStatus}</Button>}
          <p className="mt-3 text-xs text-muted">Status list pending client confirmation (W4).</p>
        </Section>
      </div>

      <Section title="Replacement tracking" className="mt-4" actions={active && <Button size="sm" variant="secondary" onClick={() => setModal('replacement')}>{x.replacementCandidate ? 'Change replacement' : '+ Record replacement candidate'}</Button>}>
        <div className="grid gap-3 md:grid-cols-2">
          <CandidateCard title="Original candidate" cand={x.candidate} empty="No candidate on this case." />
          <CandidateCard title="Replacement candidate" cand={x.replacementCandidate} empty="No replacement recorded."
            action={active && x.replacementCandidate && <Button size="sm" variant="ghost" onClick={unlink}>Unlink</Button>} />
        </div>
        <p className="mt-3 text-xs text-muted">The replacement is a recorded link to an existing candidate only. Replacement period, cost and who pays are not defined yet (client question W2) and are not applied.</p>
      </Section>

      <Section title="Documents" className="mt-4" actions={active && <Button size="sm" onClick={() => setUpload({})}>+ Upload document</Button>}>
        {Object.keys(byCat).length === 0 ? <p className="text-sm text-muted">No documents yet.</p> : (
          <div className="grid gap-3 md:grid-cols-2">
            {Object.entries(byCat).map(([cat, docs]) => <DocCard key={cat} cat={cat} docs={docs} canReplace={active} onNewVersion={() => setUpload({ category: cat })} />)}
          </div>
        )}
      </Section>

      <Section title="History" className="mt-4">
        <ErrorBox error={history.error} />
        {history.data && (history.data.length === 0 ? <p className="text-sm text-muted">No history yet.</p> : (
          <ol className="relative ml-2 border-l border-line">
            {history.data.map((h) => (
              <li key={h.id} className="mb-3 ml-4">
                <span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full bg-primary" />
                <div className="text-sm">{h.text}</div>
                <div className="text-xs text-muted">{fmtDateTime(h.at)}{h.user?.name ? ` · ${h.user.name}` : ''}{h.app === '' ? ' · Next.js app' : ''}</div>
              </li>
            ))}
          </ol>
        ))}
      </Section>

      {modal === 'edit' && <WarrantyForm record={x} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Warranty case updated'); reload(); }} />}
      {modal === 'advance' && <AdvanceDialog record={x} onClose={() => setModal(null)} onDone={(w) => { setModal(null); toast(`Moved to ${w.status}`); reload(); }} />}
      {modal === 'archive' && <ArchiveDialog kind="warranty case" name={x.code} onClose={() => setModal(null)} onArchive={async (reason) => { await api.post(`/warranty/${x.id}/archive`, { reason }); setModal(null); toast('Warranty case archived'); reload(); }} />}
      {modal === 'replacement' && <ReplacementDialog record={x} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('Replacement candidate recorded'); reload(); }} />}
      {upload && <UploadDoc caseId={x.id} categories={meta.data?.docCategories || []} initial={upload} onClose={() => setUpload(null)} onSaved={(d) => { setUpload(null); toast(d.version > 1 ? `New version v${d.version} uploaded` : 'Document uploaded'); reload(); }} />}
    </>
  );
}

function CandidateCard({ title, cand, empty, action }) {
  return (
    <div className="rounded-2xl border border-line p-3">
      <div className="mb-1 flex items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-muted">{title}{action}</div>
      {!cand ? <p className="text-sm text-muted">{empty}</p> : cand.missing ? <p className="text-sm text-warn">Candidate #{cand.id} no longer exists.</p> : (
        <div>
          <Link to={`/candidates/${cand.id}`} className="font-semibold text-primary">{cand.code} · {cand.name}</Link>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm">
            <StageBadge stage={cand.status} />
            {cand.client && <Link to={`/companies/${cand.client.id}`} className="text-ink-2 hover:underline">{cand.client.name}</Link>}
            {cand.order && <Link to={`/orders/${cand.order.id}`} className="text-ink-2 hover:underline">{cand.order.code}</Link>}
          </div>
        </div>
      )}
    </div>
  );
}

function ReplacementDialog({ record, onClose, onSaved }) {
  const [cand, setCand] = useState(null); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    try { await api.post(`/warranty/${record.id}/replacement`, { candidateId: cand.id }); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Record replacement candidate" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!cand} onClick={save}>Record</Button></>}>
      <div className="flex flex-col gap-3">
        <Lookup label="Replacement candidate" required value={cand} onChange={setCand} search={searchCandidates} render={candidateLabel} error={err?.fields?.candidateId} />
        <p className="text-xs text-muted">Choose an existing candidate record (different from the original candidate). Only the link is recorded.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function DocCard({ cat, docs, canReplace, onNewVersion }) {
  const toast = useToast(); const cur = docs.find((d) => d.isCurrent) || docs[0]; const [old, setOld] = useState(false);
  return (
    <div className="rounded-2xl border border-line p-3">
      <div className="min-w-0"><b>{docLabel(cat)}</b> <span className="text-xs text-muted">v{cur.version}</span>
        <button className="block max-w-full truncate text-left text-sm text-primary underline" onClick={() => api.openFile(cur.file.id).catch(toast.error)}>{cur.title || cur.file.originalName}</button>
        <div className="text-xs text-muted">{fmtDate(cur.createdAt)}{cur.uploadedBy ? ` · ${cur.uploadedBy}` : ''}{cur.note ? ` · ${cur.note}` : ''}</div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {canReplace && <Button size="sm" variant="ghost" onClick={onNewVersion}>Replace (new version)</Button>}
        {docs.length > 1 && <Button safe size="sm" variant="ghost" onClick={() => setOld(!old)}>{old ? 'Hide' : 'Show'} {docs.length - 1} older</Button>}
      </div>
      {old && <ul className="mt-2 border-t border-line pt-2 text-xs">{docs.filter((d) => d !== cur).map((d) => <li key={d.id} className="py-0.5"><button className="text-primary underline" onClick={() => api.openFile(d.file.id).catch(toast.error)}>v{d.version} · {d.file.originalName}</button> <span className="text-muted">{fmtDate(d.createdAt)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ''}</span></li>)}</ul>}
    </div>
  );
}

function UploadDoc({ caseId, categories, initial, onClose, onSaved }) {
  const [cat, setCat] = useState(initial.category || categories[0] || ''); const [file, setFile] = useState(null); const [note, setNote] = useState('');
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.append('category', cat); fd.append('file', file); if (note) fd.append('note', note);
    try { onSaved(await api.upload(`/warranty/${caseId}/documents`, fd)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={initial.category ? `New version · ${docLabel(initial.category)}` : 'Upload document'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!cat || !file} onClick={save}>Upload</Button></>}>
      <div className="flex flex-col gap-3">
        <Select label="Document type" required options={categories.map((k) => [k, docLabel(k)])} value={cat} onChange={(e) => setCat(e.target.value)} disabled={!!initial.category} error={err?.fields?.category} />
        <Input label="File (PDF, image or Word)" required type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} error={err?.fields?.file} />
        <Input label="Note" maxLength={190} value={note} onChange={(e) => setNote(e.target.value)} />
        <p className="text-xs text-muted">Uploading a type that already exists makes a new version; older versions are kept and can still be opened.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
