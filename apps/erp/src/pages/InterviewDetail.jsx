import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Badge, Button, Field, Checkbox, DL, ErrorBox, Loading, Modal, PageHeader, Select, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, StageBadge, money } from '../components/common';
import { InterviewForm } from './Interviews';

export default function InterviewDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const i = useLoad(() => api.get(`/interviews/${id}`), [id]);
  useRealtime(['interview:changed'], i.reload);
  const [edit, setEdit] = useState(false); const [adding, setAdding] = useState(false);
  if (i.error) return <ErrorBox error={i.error} />;
  if (!i.data) return <Loading />;
  const x = i.data; const online = x.type === 'ONLINE';
  const entry = async (e, body) => { try { i.setData(await api.put(`/interviews/${id}/entries/${e.id}`, body)); } catch (er) { toast.error(er); } };
  const del = async () => { if (!confirm('Delete this interview?')) return; try { await api.del(`/interviews/${id}`); nav('/interviews'); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader back={<Link to="/interviews" className="mb-1 inline-block text-sm font-semibold text-primary">← Interviews</Link>} title={`${online ? 'Online' : 'Direct'} interview · ${fmtDate(x.date) || 'date TBC'}`} subtitle={<span>{x.client.name}{x.order && <> · <Link className="text-primary" to={`/orders/${x.order.id}`}>{x.order.code} {x.order.trade}</Link></>}</span>}
        actions={<><Button onClick={() => setAdding(true)} disabled={!x.order} title={x.order ? undefined : 'This interview has no order, so there are no candidates to add'}>+ Add candidates</Button><Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>{can('erp.delete') && <Button variant="ghost" onClick={del}>Delete</Button>}</>} />
      <Section>
        <div className="mb-3"><Badge tone="teal">{x.status}</Badge></div>
        <DL items={[['Time', x.time], ['Interviewer', x.interviewer], online ? ['Platform', x.platform] : ['City', x.city], online ? ['Meeting link', x.meetingLink && <a className="text-primary underline" href={x.meetingLink} target="_blank" rel="noreferrer noopener">{x.meetingLink}</a>] : ['Venue', x.venue],
          !online && ['Travelling', x.assignedPerson], !online && ['Travel', [fmtDate(x.travelFrom), fmtDate(x.travelTo)].filter(Boolean).join(' → ')], !online && x.travelCost !== undefined && ['Travel cost', money(x.travelCost)], !online && x.otherExpenses !== undefined && ['Other expenses', money(x.otherExpenses)]]} />
        {x.feedback && <p className="mt-3 whitespace-pre-wrap text-sm"><b>Feedback:</b> {x.feedback}</p>}
      </Section>
      <Section title={`Candidates (${x.entries.length})`} className="mt-4">
        {x.entries.length === 0 ? <p className="text-sm text-muted">Add the order's candidates to this interview.</p> : (
          <ul className="divide-y divide-line">{x.entries.map((e) => (
            <li key={e.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <Link to={`/candidates/${e.candidate.id}`}><b>{e.candidate.name}</b> <span className="text-xs text-muted">{e.candidate.code} · {e.candidate.passport}</span> <StageBadge stage={e.candidate.status} /></Link>
              <div className="flex gap-2">
                <Select aria-label="Attended" options={[['', 'Attended?'], ['Yes', 'Attended'], ['No', 'Absent']]} value={e.attended || ''} onChange={(ev) => entry(e, { attended: ev.target.value })} />
                <Select aria-label="Decision" options={['Pending', 'Selected', 'Rejected']} value={e.decision || 'Pending'} onChange={(ev) => entry(e, { decision: ev.target.value })} />
              </div>
            </li>))}</ul>
        )}
        <p className="mt-2 text-xs text-muted">“Selected” marks the interview step done and moves the candidate forward; “Rejected” closes the candidate.</p>
      </Section>
      {edit && <InterviewForm interview={x} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); i.reload(); toast('Saved'); }} />}
      {adding && <AddCandidates interview={x} onClose={() => setAdding(false)} onSaved={(d) => { setAdding(false); i.setData(d); }} />}
    </>
  );
}
function AddCandidates({ interview, onClose, onSaved }) {
  const o = useLoad(() => api.get(`/orders/${interview.order.id}`), [interview.order.id]);
  const [sel, setSel] = useState(new Set()); const [err, setErr] = useState(null);
  const on = new Set(interview.entries.map((e) => e.candidate.id));
  const list = (o.data?.candidates || []).filter((c) => !on.has(c.id) && c.status !== 'Rejected');
  const save = async () => { try { onSaved(await api.post(`/interviews/${interview.id}/candidates`, { candidateIds: [...sel] })); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title="Add candidates" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Add {sel.size}</Button></>}>
      {!o.data ? <Loading /> : list.length === 0 ? <p className="text-sm text-muted">No more candidates on this order.</p> : <ul className="max-h-80 divide-y divide-line overflow-y-auto">{list.map((c) => <li key={c.id} className="py-2"><Checkbox checked={sel.has(c.id)} onChange={() => setSel((s) => { const n = new Set(s); n.has(c.id) ? n.delete(c.id) : n.add(c.id); return n; })} label={<span>{c.name} <span className="text-muted">{c.code} · {c.status}</span></span>} /></li>)}</ul>}
      {list.length > 0 && <Field className="mt-2" required missing={!sel.size} name="Candidates" missingText="Tick at least one candidate to add."><span className="sr-only" tabIndex={-1}>Candidates</span></Field>}
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
