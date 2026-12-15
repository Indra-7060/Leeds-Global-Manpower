import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Badge, Button, Field, Card, CardBody, Checkbox, ErrorBox, Input, Loading, Modal, PageHeader, Pager, Select, Textarea, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, StageBadge } from '../components/common';

/** CVs sent to the client in batches, and the client's decision per CV. */
export default function Submissions() {
  const [sp] = useSearchParams(); const orderId = sp.get('orderId') || ''; const toast = useToast();
  const [q, setQ] = useState({ q: '', status: '', sort: '', page: 1 }); const [picking, setPicking] = useState(false);
  const qs = new URLSearchParams(Object.entries({ ...q, orderId }).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/cv/submissions?${qs}`), [qs]);
  const list = rows.data?.items;
  useRealtime(['candidate:changed'], rows.reload);
  const decide = async (s, it, decision) => { try { await api.put(`/cv/submissions/${s.id}/items/${it.id}`, { decision }); rows.reload(); } catch (e) { toast.error(e); } };
  return (
    <>
      <PageHeader title="CV submissions" subtitle="CVs sent to client companies. Record the company's answer per candidate (shortlisted / rejected), then schedule the interview – online or on location." actions={<Button onClick={() => setPicking(true)}>+ Send CVs to a company</Button>} />
      {picking && <PickOrder onClose={() => setPicking(false)} />}
      {orderId && <p className="mb-3 text-sm">Showing one order · <Link className="font-semibold text-primary" to="/submissions">show all</Link></p>}
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-4">
        <Input label="Search" className="sm:col-span-2" placeholder="Submission, order, trade, company or candidate" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Select label="Status" placeholder="Any" options={[['SUBMITTED', 'Submitted'], ['FEEDBACK', 'Feedback received']]} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })} />
        <Select label="Sort by" options={[['', 'Newest first'], ['date', 'Oldest first'], ['company', 'Company A–Z'], ['-company', 'Company Z–A'], ['order', 'Order'], ['-candidates', 'Most CVs'], ['status', 'Status']]} value={q.sort} onChange={(e) => setQ({ ...q, sort: e.target.value, page: 1 })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {!list ? <Loading /> : list.length === 0 ? <p className="py-10 text-center text-muted">{q.q || q.status ? 'No CV submissions match' : 'No CV submissions yet'}</p> : (
        <div className="flex flex-col gap-3">
          {list.map((s) => (
            <Section key={s.id} title={<span>{s.code} · <Link className="text-primary" to={`/orders/${s.order.id}`}>{s.order.code} {s.order.trade}</Link> <span className="font-normal text-muted">· {s.client.name} · {fmtDate(s.submittedAt)} · {s.method}</span></span>} actions={<Badge tone={s.status === 'FEEDBACK' ? 'teal' : 'amber'}>{s.status === 'FEEDBACK' ? 'Feedback received' : 'Awaiting client'}</Badge>}>
              <ul className="divide-y divide-line">{s.items.map((it) => (
                <li key={it.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <Link to={`/candidates/${it.candidate.id}`} className="min-w-0"><b>{it.candidate.name}</b> <span className="text-xs text-muted">{it.candidate.code}</span> <StageBadge stage={it.candidate.status} /></Link>
                  <div className="flex gap-1">{['PENDING', 'SHORTLISTED', 'REJECTED'].map((d) => <Button key={d} size="sm" variant={it.decision === d ? (d === 'REJECTED' ? 'danger' : 'primary') : 'ghost'} disabled={it.decision === 'REJECTED' && d !== 'REJECTED'} title={it.decision === 'REJECTED' && d !== 'REJECTED' ? 'The client rejected this CV – the decision is final' : undefined} onClick={() => it.decision !== d && (d !== 'REJECTED' || confirm(`Record that the client rejected ${it.candidate.name}? The candidate will be marked Rejected and this cannot be undone.`)) && decide(s, it, d)}>{d.toLowerCase()}</Button>)}</div>
                </li>))}</ul>
              {s.notes && <p className="mt-2 text-sm text-ink-2">{s.notes}</p>}
            </Section>
          ))}
        </div>
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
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
    <Modal open onClose={onClose} title={`Submit CVs for ${order.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Submit {sel.size} CV(s)</Button></>}>
      <div className="flex flex-col gap-3">
        {eligible.length === 0 ? <p className="text-sm text-muted">Add candidates to this order first.</p> : <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-xl border border-line px-3">{eligible.map((c) => <li key={c.id} className="py-2"><Checkbox checked={sel.has(c.id)} onChange={() => toggle(c.id)} label={<span>{c.name} <span className="text-muted">{c.code} · {c.status}</span></span>} /></li>)}</ul>}
        <Field required missing={!sel.size} name="Candidates" missingText="Tick at least one candidate to submit."><span className="sr-only" tabIndex={-1}>Candidates</span></Field>
        <div className="grid grid-cols-2 gap-3"><Select label="Sent by" options={['Email', 'WhatsApp', 'Portal', 'Hand delivery']} value={v.method} onChange={(e) => setV({ ...v, method: e.target.value })} /><Input label="Date" type="date" value={v.submittedAt} onChange={(e) => setV({ ...v, submittedAt: e.target.value })} /></div>
        <Textarea label="Notes" value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** "Send CVs": choose the order (company + position), then choose the candidates on that order. */
function PickOrder({ onClose }) {
  const nav = useNavigate();
  const orders = useLoad(() => api.get('/orders?pageSize=200&sort=-date'), []);
  const [id, setId] = useState('');
  const open = (orders.data?.items || []).filter((o) => !['Closed', 'Cancelled'].includes(o.status));
  return (
    <Modal open onClose={onClose} title="Send CVs to a company" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => nav(`/orders/${id}?do=submit`)}>Next: choose candidates →</Button></>}>
      <p className="mb-3 text-sm text-muted">CVs are always sent for an order, so the company's answer and the interview stay linked to the right position.</p>
      <ErrorBox error={orders.error} />
      <Select label="Order" required placeholder={orders.data ? 'Choose the company and position…' : 'Loading…'} value={id} onChange={(e) => setId(e.target.value)}
        options={open.map((o) => [o.id, `${o.code} · ${o.client?.name || ''} · ${o.qty} × ${o.trade}`])} />
    </Modal>
  );
}
