import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Badge, Button, Field, Card, CardBody, Checkbox, DL, ErrorBox, Input, Loading, Modal, PageHeader, Select, Textarea, fmtDate, fmtDateTime, fmtMoney, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CountrySelect, TransferBadge, clean } from '../components/common';

export default function LeadDetail() {
  const { id } = useParams(); const toast = useToast(); const { can } = useAuth();
  const l = useLoad(() => api.get(`/leads/${id}`), [id]);
  useRealtime(['lead:changed'], l.reload);
  const [returning, setReturning] = useState(false); const [reason, setReason] = useState('');
  if (l.error) return <ErrorBox error={l.error} />;
  if (!l.data) return <Loading />;
  const x = l.data;
  const open = ['PENDING', 'FAILED'].includes(x.transferStatus);
  const ret = async () => { try { await api.post(`/leads/${id}/return`, { reason }); toast('Lead returned to marketing'); setReturning(false); l.reload(); } catch (e) { toast.error(e); } };
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader back={<Link to="/leads" className="mb-1 inline-block text-sm font-semibold text-primary">← Leads</Link>} title={`Lead ${x.code}`} subtitle={`${x.client.name} · sent ${fmtDateTime(x.sentAt)}`}
        actions={open && can('lead.convert') && <Button variant="secondary" onClick={() => setReturning(true)}>Return to marketing</Button>} />
      {x.transferStatus === 'FAILED' && <div className="mb-4 rounded-2xl border border-bad/20 bg-bad-l p-4 text-sm text-bad"><b>The last conversion failed</b> and was fully rolled back – no order was created. {x.events.find((e) => e.status === 'ERROR')?.message} Check the values and retry below.</div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardBody>
          <div className="mb-3"><TransferBadge status={x.transferStatus} /></div>
          <DL items={[['Company', <Link key="company" className="text-primary" to={`/companies/${x.client.id}`}>{x.client.name}</Link>], ['Industry', x.client.industry], ['Phone', x.client.phone], ['E-mail', x.client.email],
            ['Marketing executive', x.executive?.name], ['Executive phone', x.executive?.phone], ['Visit', x.visit ? `${fmtDate(x.visit.date)} · ${x.visit.outcome}` : 'Entered manually'], ['Person met', x.visit ? [x.visit.personMet, x.visit.personMetDesignation, x.visit.personMetPhone].filter(Boolean).join(' · ') : '']]} />
          {(x.notes || x.visit?.discussion) && <p className="mt-4 whitespace-pre-wrap rounded-xl bg-surface-2 p-3 text-sm">{x.notes || x.visit.discussion}</p>}
        </CardBody></Card>
        <Card><CardBody>
          <h2 className="mb-2 font-bold">History</h2>
          <ol className="relative ml-2 border-l border-line">{x.events.map((e) => <li key={e.id} className="mb-3 ml-4"><span className={`absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full ${e.status === 'ERROR' ? 'bg-bad' : 'bg-primary'}`} /><div className="text-sm font-semibold">{e.action.toLowerCase().replace(/_/g, ' ')}</div><div className="text-xs text-ink-2">{e.message}</div><div className="text-xs text-muted">{fmtDateTime(e.createdAt)}{e.user && ` · ${e.user.name}`}</div></li>)}</ol>
        </CardBody></Card>
      </div>
      {open && can('lead.convert') ? <ConvertForm lead={x} onDone={() => l.reload()} /> : (
        <Card className="mt-4"><CardBody>
          <h2 className="mb-3 font-bold">Requirements</h2>
          <ul className="divide-y divide-line text-sm">{x.requirements.map((r) => <li key={r.id} className="flex justify-between py-2"><span>{r.quantity} × <b>{r.trade}</b> {r.nationality && `· ${r.nationality}`} {r.salary && `· ${fmtMoney(r.salary)}`}</span>{r.order ? <Link to={`/orders/${r.order.id}`}><Badge tone="green">{r.order.code}</Badge></Link> : <Badge>no order</Badge>}</li>)}</ul>
        </CardBody></Card>
      )}
      <Modal open={returning} onClose={() => setReturning(false)} title="Return lead to marketing" footer={<><Button safe variant="secondary" onClick={() => setReturning(false)}>Cancel</Button><Button onClick={ret}>Return</Button></>}>
        <Textarea label="What is missing or needs changing?" required value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </div>
  );
}

function ConvertForm({ lead, onDone }) {
  const toast = useToast(); const { can } = useAuth(); const fin = can('erp.finance');
  const NAT = { India: 'India', Nepal: 'Nepal', Bangladesh: 'Bangladesh', Philippines: 'Philippines' };
  const [rows, setRows] = useState([]);
  useEffect(() => setRows(lead.requirements.filter((r) => !r.orderId).map((r) => ({ use: true, requirementId: r.id, trade: r.trade, qty: r.quantity, country: NAT[r.nationality] || (r.nationality ? 'Other' : ''), workCountry: r.workCountry || 'Qatar', gender: r.gender || '', salary: r.salary ?? '', foodAllowance: r.foodAllowance ?? '', accommodation: r.accommodation || '', transport: r.transport || '', contractYears: r.contractYears ?? '', interviewMode: '', ratePerHead: '', notes: r.notes || '' }))), [lead.id, lead.requirements.length]); // eslint-disable-line
  const [notes, setNotes] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  const set = (i, k, v) => setRows((s) => s.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const submit = async () => {
    setBusy(true); setErr(null);
    const orders = rows.filter((r) => r.use).map(({ use: _use, ...r }) => clean(r));
    try { const out = await api.post(`/leads/${lead.id}/${lead.transferStatus === 'FAILED' ? 'retry' : 'convert'}`, { orders, notes: notes || undefined }); toast(`Created ${out.orders.map((o) => o.code).join(', ')}`); onDone(); }
    catch (e) { setErr(e); onDone(); } finally { setBusy(false); }
  };
  return (
    <Card className="mt-4"><CardBody data-form-scope>
      <h2 className="font-bold">Convert into orders</h2>
      <p className="mb-4 text-sm text-muted">One order per requirement. The company becomes a recruitment client. This can only happen once; a failure is rolled back completely and can be retried.</p>
      <div className="flex flex-col gap-3">
        {rows.map((r, i) => (
          <div key={r.requirementId} className="rounded-2xl border border-line bg-surface-2 p-3">
            <div className="mb-2"><Checkbox label={<b>Create an order for {r.qty} × {r.trade}</b>} checked={r.use} onChange={(e) => set(i, 'use', e.target.checked)} /></div>
            {r.use && <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Input label="Trade" required className="col-span-2" value={r.trade} onChange={(e) => set(i, 'trade', e.target.value)} />
              <Input label="Quantity" type="number" min="1" required value={r.qty} onChange={(e) => set(i, 'qty', e.target.value)} />
              <CountrySelect label="Source country" required value={r.country} onChange={(e) => set(i, 'country', e.target.value)} error={err?.fields?.[`orders.${i}.country`]} />
              <Input label="Work country" value={r.workCountry} onChange={(e) => set(i, 'workCountry', e.target.value)} />
              <Select label="Interview mode" placeholder="Decide later" options={[['ONLINE', 'Online'], ['DIRECT', 'Direct (overseas)'], ['CV_ONLY', 'CV selection only']]} value={r.interviewMode} onChange={(e) => set(i, 'interviewMode', e.target.value)} />
              <Input label="Salary (QAR)" type="number" min="0" value={r.salary} onChange={(e) => set(i, 'salary', e.target.value)} />
              <Input label="Contract (years)" type="number" min="0" step="0.5" value={r.contractYears} onChange={(e) => set(i, 'contractYears', e.target.value)} error={err?.fields?.[`orders.${i}.contractYears`]} />
              {fin && <Input label="Rate per head (QAR)" type="number" min="0" value={r.ratePerHead} onChange={(e) => set(i, 'ratePerHead', e.target.value)} />}
            </div>}
          </div>
        ))}
        <Textarea label="Note for the history" value={notes} onChange={(e) => setNotes(e.target.value)} />
        <ErrorBox error={err} />
        <Field required missing={!rows.some((r) => r.use)} name="Order" missingText="Tick at least one requirement to create its order."><span className="sr-only" tabIndex={-1}>Orders</span></Field>
        <div><Button size="lg" validate loading={busy} onClick={submit}>{lead.transferStatus === 'FAILED' ? 'Retry conversion' : 'Create orders'}</Button></div>
      </div>
    </CardBody></Card>
  );
}
