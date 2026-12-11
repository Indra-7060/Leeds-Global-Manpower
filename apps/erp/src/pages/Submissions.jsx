import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge, Button, Checkbox, ErrorBox, Input, Loading, Modal, PageHeader, Select, Textarea, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, StageBadge } from '../components/common';

/** CVs sent to the client in batches, and the client's decision per CV. */
export default function Submissions() {
  const [sp] = useSearchParams(); const orderId = sp.get('orderId') || ''; const toast = useToast();
  const rows = useLoad(() => api.get(`/cv/submissions${orderId ? `?orderId=${orderId}` : ''}`), [orderId]);
  useRealtime(['candidate:changed'], rows.reload);
  const decide = async (s, it, decision) => { try { await api.put(`/cv/submissions/${s.id}/items/${it.id}`, { decision }); rows.reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="CV submissions" subtitle="CVs sent to clients. Record shortlisted / rejected per candidate. Submit new CVs from an order page." />
      {orderId && <p className="mb-3 text-sm">Showing one order · <Link className="font-semibold text-primary" to="/submissions">show all</Link></p>}
      <ErrorBox error={rows.error} />
      {!rows.data ? <Loading /> : rows.data.length === 0 ? <p className="py-10 text-center text-muted">No CV submissions yet</p> : (
        <div className="flex flex-col gap-3">
          {rows.data.map((s) => (
            <Section key={s.id} title={<span>{s.code} · <Link className="text-primary" to={`/orders/${s.order.id}`}>{s.order.code} {s.order.trade}</Link> <span className="font-normal text-muted">· {s.client.name} · {fmtDate(s.submittedAt)} · {s.method}</span></span>} actions={<Badge tone={s.status === 'FEEDBACK' ? 'teal' : 'amber'}>{s.status === 'FEEDBACK' ? 'Feedback received' : 'Awaiting client'}</Badge>}>
              <ul className="divide-y divide-line">{s.items.map((it) => (
                <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link to={`/candidates/${it.candidate.id}`} className="min-w-0"><b>{it.candidate.name}</b> <span className="text-xs text-muted">{it.candidate.code}</span> <StageBadge stage={it.candidate.status} /></Link>
                  <div className="flex gap-1">{['PENDING', 'SHORTLISTED', 'REJECTED'].map((d) => <Button key={d} size="sm" variant={it.decision === d ? (d === 'REJECTED' ? 'danger' : 'primary') : 'ghost'} onClick={() => it.decision !== d && decide(s, it, d)}>{d.toLowerCase()}</Button>)}</div>
                </li>))}</ul>
              {s.notes && <p className="mt-2 text-sm text-ink-2">{s.notes}</p>}
            </Section>
          ))}
        </div>
      )}
    </>
  );
}
export function SubmitCvs({ order, onClose, onSaved }) {
  const eligible = order.candidates.filter((c) => !['Rejected'].includes(c.status));
  const [sel, setSel] = useState(() => new Set(eligible.filter((c) => c.status === 'CV Submitted').map((c) => c.id)));
  const [v, setV] = useState({ method: 'Email', notes: '', submittedAt: '' }); const [err, setErr] = useState(null);
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const save = async () => { try { await api.post('/cv/submissions', { orderId: order.id, candidateIds: [...sel], method: v.method, notes: v.notes || undefined, submittedAt: v.submittedAt || undefined }); onSaved(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={`Submit CVs for ${order.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!sel.size} onClick={save}>Submit {sel.size} CV(s)</Button></>}>
      <div className="flex flex-col gap-3">
        {eligible.length === 0 ? <p className="text-sm text-muted">Add candidates to this order first.</p> : <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line px-3">{eligible.map((c) => <li key={c.id} className="py-2"><Checkbox checked={sel.has(c.id)} onChange={() => toggle(c.id)} label={<span>{c.name} <span className="text-muted">{c.code} · {c.status}</span></span>} /></li>)}</ul>}
        <div className="grid grid-cols-2 gap-3"><Select label="Sent by" options={['Email', 'WhatsApp', 'Portal', 'Hand delivery']} value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })} /><Input label="Date" type="date" value={v.submittedAt} onChange={(e) => setV({ ...v, submittedAt: e.target.value })} /></div>
        <Textarea label="Notes" value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
