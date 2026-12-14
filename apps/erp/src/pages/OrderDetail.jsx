import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Badge, Button, DL, DataTable, ErrorBox, Loading, PageHeader, Stat, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { AoBadge, Section, StageBadge, money, stepLabel } from '../components/common';
import { OrderForm } from './Orders';
import { CandidateForm } from './Candidates';
import { SubmitCvs } from './Submissions';
import { InterviewForm } from './Interviews';
import { DemandLetterSection } from '../components/DemandLetterSection';

export default function OrderDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const o = useLoad(() => api.get(`/orders/${id}`), [id]);
  useRealtime(['order:changed', 'candidate:changed', 'interview:changed', 'finance:changed'], o.reload);
  const [sp] = useSearchParams();
  const [modal, setModal] = useState(sp.get('do') === 'submit' ? 'submit' : null);
  if (o.error) return <ErrorBox error={o.error} />;
  if (!o.data) return <Loading />;
  const x = o.data; const s = x.summary; const fin = can('erp.finance');
  const del = async () => { if (!confirm(`Delete order ${x.code}?`)) return; try { await api.del(`/orders/${id}`); toast('Order deleted'); nav('/orders'); } catch (e) { toast.error(e); } };
  const mode = { ONLINE: 'Online interview', DIRECT: 'Direct interview (overseas)', CV_ONLY: 'CV selection only' }[x.interviewMode] || '—';
  return (
    <>
      <PageHeader back={<Link to="/orders" className="mb-1 inline-block text-sm font-semibold text-primary">← Orders</Link>} title={`${x.code} · ${x.qty} × ${x.trade}`} subtitle={<Link className="text-primary" to={`/companies/${x.client.id}`}>{x.client.name}</Link>}
        actions={<>
          <Button onClick={() => setModal('candidate')}>+ Candidate</Button>
          <Button variant="secondary" onClick={() => setModal('submit')}>Submit CVs</Button>
          <Button variant="secondary" onClick={() => setModal('interview')}>Schedule interview</Button>
          <Button variant="secondary" onClick={() => setModal('edit')}>Edit</Button>
          {can('erp.delete') && <Button variant="ghost" onClick={del}>Delete</Button>}
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Required" value={s.total} /><Stat label="Candidates" value={s.candidates} tone="blue" /><Stat label="Selected+" value={s.selected} tone="teal" /><Stat label="Deployed" value={s.deployed} tone="green" />
        {fin && <Stat label="Revenue earned" value={money(s.revenueEarned)} hint={`${money(x.ratePerHead)} / head when ${String(x.revenueTrigger || '').toLowerCase()}`} tone="gold" />}
      </div>
      <Section title="Order details">
        <div className="mb-3 flex flex-wrap gap-2"><Badge tone="teal">{x.status}</Badge>{x.lead && <Link to={`/leads/${x.lead.id}`}><Badge tone="gold">From lead {x.lead.code} · {x.lead.executive?.name}</Badge></Link>}</div>
        <DL items={[['Source country', x.country], ['Work country', x.workCountry], ['Job location', x.jobLocation], ['Agency', x.agencyRef?.name || x.agency], ['Gender', x.gender], ['Age', x.ageRange], ['Experience', x.experience],
          ['Salary', money(x.salary)], ['Food allowance', money(x.foodAllowance)], ['Accommodation', x.accommodation], ['Transport', x.transport], ['Contract', x.contractYears ? `${x.contractYears} years` : ''], ['Working hours', x.workingHours], ['Interview', mode],
          fin && ['QVC fee', `${money(x.qvcFee)}${x.qvcPayer ? ` · paid by ${x.qvcPayer.toLowerCase().replace('_', ' ')}` : ''}`], fin && ['Visa fee', `${money(x.visaFee)}${x.visaPayer ? ` · paid by ${x.visaPayer.toLowerCase().replace('_', ' ')}` : ''}`], ['Order date', fmtDate(x.orderDate)]]} />
        {x.interviewRequirements && <p className="mt-3 whitespace-pre-wrap text-sm"><b>Interview requirements:</b> {x.interviewRequirements}</p>}
        {x.notes && <p className="mt-2 whitespace-pre-wrap text-sm text-ink-2">{x.notes}</p>}
      </Section>
      <Section title={`Candidates (${x.candidates.length})`} className="mt-4">
        <DataTable rows={x.candidates} onRowClick={(c) => nav(`/candidates/${c.id}`)} empty="No candidates yet – add one or create from a CV" columns={[
          { key: 'name', label: 'Candidate', render: (c) => <span><b>{c.name}</b> <span className="text-muted">{c.code}</span></span> },
          { key: 'passport', label: 'Passport' }, { key: 'status', label: 'Stage', render: (c) => <StageBadge stage={c.status} /> },
          { key: 'step', label: 'Next step', render: (c) => (c.status === 'Rejected' ? '—' : stepLabel(c.process?.currentStep)) },
        ]} />
      </Section>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Section title="CV submissions">{x.submissions.length ? <ul className="divide-y divide-line text-sm">{x.submissions.map((s2) => <li key={s2.id} className="flex justify-between py-2"><span><b>{s2.code}</b> · {fmtDate(s2.submittedAt)} · {s2._count.items} CV(s)</span><Badge>{s2.status}</Badge></li>)}</ul> : <p className="text-sm text-muted">None yet</p>}<Link to={`/submissions?orderId=${x.id}`} className="mt-2 inline-block text-sm font-semibold text-primary">Open submissions →</Link></Section>
        <Section title="Interviews">{x.interviewsV2.length ? <ul className="divide-y divide-line text-sm">{x.interviewsV2.map((i) => <li key={i.id}><Link className="flex justify-between py-2" to={`/interviews/${i.id}`}><span>{fmtDate(i.date)} · {i.type === 'ONLINE' ? `Online ${i.platform}` : `Direct ${i.city}`}</span><Badge>{i.status}</Badge></Link></li>)}</ul> : <p className="text-sm text-muted">None scheduled</p>}</Section>
      </div>
      <DemandLetterSection company={{ id: x.client.id, label: x.client.name }} order={{ id: x.id, code: x.code, trade: x.trade }} canAdd={!x.client.archivedAt} />
      {fin && x.agencyOrders && <Section title="Agency orders" className="mt-4">{x.agencyOrders.length ? <ul className="divide-y divide-line text-sm">{x.agencyOrders.map((a) => <li key={a.id}><Link className="flex justify-between py-2" to={`/agency-orders/${a.id}`}><span><b>{a.code}</b> · {a.agency.name} · {a.quantity} × {money(a.feePerHead)}<span className="block text-xs text-muted">Billed {money(a.total, a.currency)} · paid {money(a.paid, a.currency)} · <b className={a.balance > 0 ? 'text-warn' : 'text-ok'}>balance {money(a.balance, a.currency)}</b></span></span><AoBadge status={a.status} /></Link></li>)}</ul> : <p className="text-sm text-muted">No agency order. <Link className="font-semibold text-primary" to={`/agency-orders?new=${x.id}`}>Create one →</Link></p>}</Section>}
      {modal === 'edit' && <OrderForm order={x} onClose={() => setModal(null)} onSaved={() => { setModal(null); o.reload(); toast('Order saved'); }} />}
      {modal === 'candidate' && <CandidateForm order={x} onClose={() => setModal(null)} onSaved={(c) => { setModal(null); toast(`Candidate ${c.code} added`); o.reload(); }} />}
      {modal === 'submit' && <SubmitCvs order={x} onClose={() => setModal(null)} onSaved={() => { setModal(null); toast('CVs submitted'); o.reload(); }} />}
      {modal === 'interview' && <InterviewForm order={{ id: x.id, label: `${x.code} · ${x.trade}`, raw: x }} onClose={() => setModal(null)} onSaved={(i) => { setModal(null); nav(`/interviews/${i.id}`); }} />}
    </>
  );
}
