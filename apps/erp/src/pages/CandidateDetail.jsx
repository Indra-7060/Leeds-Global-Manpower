import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Badge, Button, DL, ErrorBox, Input, Loading, Modal, PageHeader, Select, fmtDate, fmtDateTime, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, StageBadge, StepBadge, docLabel, useCandidateMeta } from '../components/common';
import { CandidateForm } from './Candidates';
import { TravelPanel } from '../components/TravelPanel';

const label = docLabel;
/** The document that belongs to each step of the nine-step tracker (shown inside the step, with upload). */
const STEP_DOCS = { INTERVIEW: ['CV'], OFFER: ['OFFER_LETTER', 'SIGNED_OFFER_LETTER'], MEDICAL: ['MEDICAL'], QVC: ['QVC'], VISA: ['VISA'], RP: ['RESIDENCE_PERMIT'], TICKET: ['TICKET'] };
const iso = (d) => (d ? String(d).slice(0, 10) : '');

export default function CandidateDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const c = useLoad(() => api.get(`/candidates/${id}`), [id]);
  const meta = useCandidateMeta();
  useRealtime(['candidate:changed'], (p) => (!p?.id || String(p.id) === String(id)) && c.reload());
  const [edit, setEdit] = useState(false); const [upload, setUpload] = useState(null);
  if (c.error) return <ErrorBox error={c.error} />;
  if (!c.data || !meta.data) return <Loading />;
  const x = c.data;
  const del = async () => { if (!confirm(`Delete candidate ${x.code}? This cannot be undone. A candidate with documents, interviews, CV submissions, warranty or finance records cannot be deleted.`)) return; try { await api.del(`/candidates/${id}`); toast('Candidate deleted'); nav('/candidates'); } catch (e) { toast.error(e); } };
  const byCat = {};
  for (const d of x.documents) (byCat[d.category] ??= []).push(d);
  return (
    <>
      <PageHeader back={<Link to="/candidates" className="mb-1 inline-block text-sm font-semibold text-primary">← Candidates</Link>} title={x.name} subtitle={<span>{x.code} · <Link className="text-primary" to={`/companies/${x.client.id}`}>{x.client.name}</Link>{x.order && <> · <Link className="text-primary" to={`/orders/${x.order.id}`}>{x.order.code}</Link></>}</span>}
        actions={<><Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>{can('erp.delete') && <Button variant="ghost" onClick={del}>Delete</Button>}</>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Section className="lg:col-span-2">
          <div className="mb-3 flex flex-wrap gap-2"><StageBadge stage={x.status} />{x.missingDocs.length > 0 && <Badge tone="amber">{x.missingDocs.length} required document(s) missing</Badge>}</div>
          <DL items={[['Passport', x.passport], ['Passport expiry', fmtDate(x.passportExpiry)], ['Country', x.country], ['Nationality', x.nationality], ['Trade', x.trade], ['Agency', x.agency], ['Date of birth', fmtDate(x.dateOfBirth)], ['Experience', x.experience], ['Phone', x.phone], ['E-mail', x.email], ['Visa number', x.visaNumber]]} />
        </Section>
        <Section title="Stage history">
          <ol className="relative ml-2 border-l border-line">{x.history.map((h) => <li key={h.id} className="mb-3 ml-4"><span className="absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full bg-primary" /><div className="text-sm font-semibold">{h.stage}</div>{h.detail && <div className="text-xs text-ink-2">{h.detail}</div>}<div className="text-xs text-muted">{fmtDateTime(h.at)}</div></li>)}</ol>
        </Section>
      </div>
      <Tracker candidate={x} steps={meta.data.steps} statuses={meta.data.stepStatuses} onSaved={c.reload} onUpload={(category) => setUpload({ category })} />
      <TravelPanel candidateId={x.id} className="mt-4" reloadKey={`${x.updatedAt}|${x.process?.updatedAt}|${x.documents.length}`} onChanged={c.reload} onUploadTicket={() => setUpload({ category: 'TICKET' })} />
      <Section title="Documents" className="mt-4" actions={<Button size="sm" onClick={() => setUpload({})}>+ Upload document</Button>}>
        {x.missingDocs.length > 0 && <p className="mb-3 text-sm text-warn">Missing: {x.missingDocs.map(label).join(', ')}</p>}
        {Object.keys(byCat).length === 0 ? <p className="text-sm text-muted">No documents yet</p> : (
          <div className="grid gap-3 md:grid-cols-2">
            {Object.entries(byCat).map(([cat, docs]) => <DocCard key={cat} cat={cat} docs={docs} candidateId={x.id} onChanged={c.reload} onNewVersion={() => setUpload({ category: cat })} />)}
          </div>
        )}
      </Section>
      {edit && <CandidateForm candidate={x} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); c.reload(); toast('Saved'); }} />}
      {upload && <UploadDoc candidateId={x.id} categories={meta.data.docCategories} initial={upload} onClose={() => setUpload(null)} onSaved={() => { setUpload(null); c.reload(); toast('Document uploaded'); }} />}
    </>
  );
}

/** The V4 nine-step tracker. Saving moves the stage forward automatically – never backwards. */
function Tracker({ candidate, steps, statuses, onSaved, onUpload }) {
  const toast = useToast();
  const docOf = (cat) => candidate.documents.find((d) => d.category === cat && d.isCurrent) || candidate.documents.find((d) => d.category === cat);
  const init = () => Object.fromEntries(steps.flatMap((s) => [[s.date, iso(candidate.process?.[s.date])], [s.status, candidate.process?.[s.status] || '']]));
  const [v, setV] = useState(init); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  useEffect(() => setV(init()), [candidate.process?.updatedAt]); // eslint-disable-line
  const closed = candidate.status === 'Rejected';
  const dirty = steps.some((s) => v[s.date] !== iso(candidate.process?.[s.date]) || v[s.status] !== (candidate.process?.[s.status] || ''));
  const save = async () => {
    setBusy(true); setErr(null);
    const body = {};
    for (const s of steps) {
      if (v[s.date] !== iso(candidate.process?.[s.date])) body[s.date] = v[s.date] || null;
      if (v[s.status] !== (candidate.process?.[s.status] || '')) body[s.status] = v[s.status];
    }
    try { const r = await api.put(`/candidates/${candidate.id}/process`, body); toast(`Saved · stage ${r.stage}`); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const cur = candidate.process?.currentStep;
  return (
    <Section title="Process tracker (9 steps)" className="mt-4" actions={!closed && <>{!dirty && <span className="text-xs text-muted">Change a date or status to save</span>}<Button size="sm" loading={busy} disabled={!dirty} title={dirty ? undefined : 'Nothing has changed yet'} onClick={save}>Save tracker</Button></>}>
      {closed && <p className="mb-3 rounded-xl bg-bad-l p-3 text-sm text-bad">This candidate was rejected – the tracker is closed.</p>}
      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {steps.map((s, i) => (
          <li key={s.key} className={`rounded-2xl border p-3 ${cur === s.key ? 'border-primary bg-primary-xl' : 'border-line bg-surface-2'}`}>
            <div className="mb-2 flex items-center justify-between gap-2"><b className="text-sm">{i + 1}. {s.label}</b><StepBadge status={candidate.process?.[s.status]} /></div>
            <div className="grid grid-cols-2 gap-2">
              <Input aria-label={`${s.label} date`} type="date" disabled={closed} value={v[s.date]} onChange={(e) => setV({ ...v, [s.date]: e.target.value })} />
              <Select aria-label={`${s.label} status`} disabled={closed} options={statuses.map((k) => [k, k ? label(k) : '—'])} value={v[s.status]} onChange={(e) => setV({ ...v, [s.status]: e.target.value })} error={err?.fields?.[s.status]} />
            </div>
            {(STEP_DOCS[s.key] || []).map((cat) => {
              const d = docOf(cat);
              const needed = cat !== 'SIGNED_OFFER_LETTER';
              return (
                <div key={cat} className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-xs">
                  <span className="min-w-0">{d ? <span className="font-semibold text-ok">✓ </span> : needed ? <span className="font-semibold text-warn">! </span> : <span className="text-muted">· </span>}
                    {d ? <button type="button" className="truncate text-primary underline" onClick={() => api.openFile(d.file.id).catch(toast.error)}>{label(cat)}</button> : <span className={needed ? 'text-warn' : 'text-muted'}>{label(cat)} {needed ? 'missing' : '(optional)'}</span>}</span>
                  {!closed && <button type="button" className="shrink-0 font-semibold text-primary" onClick={() => onUpload(cat)}>{d ? 'New version' : 'Upload'}</button>}
                </div>
              );
            })}
          </li>
        ))}
      </ol>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Section>
  );
}

function DocCard({ cat, docs, candidateId, onChanged, onNewVersion }) {
  const toast = useToast(); const cur = docs.find((d) => d.isCurrent) || docs[0]; const [old, setOld] = useState(false);
  const expired = cur.expiryDate && new Date(cur.expiryDate) < new Date();
  const setStatus = async (status) => { try { await api.put(`/candidates/${candidateId}/documents/${cur.id}`, { status }); onChanged(); } catch (e) { toast.error(e); } };
  return (
    <div className="rounded-2xl border border-line p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><b>{label(cat)}</b> <span className="text-xs text-muted">v{cur.version}</span>
          <button className="block max-w-full truncate text-left text-sm text-primary underline" onClick={() => api.openFile(cur.file.id).catch(toast.error)}>{cur.file.originalName}</button>
          <div className="text-xs text-muted">{cur.expiryDate && <span className={expired ? 'font-semibold text-bad' : ''}>Expires {fmtDate(cur.expiryDate)} · </span>}{cur.verifiedBy ? `${label(cur.status)} by ${cur.verifiedBy.name}` : 'Not verified'}</div>
        </div>
        <Badge tone={cur.status === 'VERIFIED' ? 'green' : cur.status === 'REJECTED' ? 'red' : 'amber'}>{label(cur.status)}</Badge>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {cur.status !== 'VERIFIED' && <Button size="sm" variant="secondary" onClick={() => setStatus('VERIFIED')}>Verify</Button>}
        {cur.status !== 'REJECTED' && <Button size="sm" variant="ghost" onClick={() => setStatus('REJECTED')}>Reject</Button>}
        <Button size="sm" variant="ghost" onClick={onNewVersion}>New version</Button>
        {docs.length > 1 && <Button safe size="sm" variant="ghost" onClick={() => setOld(!old)}>{old ? 'Hide' : 'Show'} {docs.length - 1} older</Button>}
      </div>
      {old && <ul className="mt-2 border-t border-line pt-2 text-xs">{docs.filter((d) => d !== cur).map((d) => <li key={d.id} className="py-0.5"><button className="text-primary underline" onClick={() => api.openFile(d.file.id).catch(toast.error)}>v{d.version} · {d.file.originalName}</button> <span className="text-muted">{fmtDate(d.createdAt)}</span></li>)}</ul>}
    </div>
  );
}

function UploadDoc({ candidateId, categories, initial, onClose, onSaved }) {
  const [cat, setCat] = useState(initial.category || ''); const [file, setFile] = useState(null); const [exp, setExp] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.append('category', cat); fd.append('file', file); if (exp) fd.append('expiryDate', exp);
    try { await api.upload(`/candidates/${candidateId}/documents`, fd); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Upload document" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Upload</Button></>}>
      <div className="flex flex-col gap-3">
        <Select label="Document type" required placeholder="Choose…" options={categories.map((k) => [k, label(k)])} value={cat} onChange={(e) => setCat(e.target.value)} />
        <Input label="File (PDF, image or Word)" required type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} />
        <Input label="Expiry date (passport, visa, medical…)" type="date" value={exp} onChange={(e) => setExp(e.target.value)} />
        <p className="text-xs text-muted">Uploading a type that already exists makes a new version; older versions are kept.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
