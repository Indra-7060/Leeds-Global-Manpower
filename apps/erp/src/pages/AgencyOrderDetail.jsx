import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Badge, Button, DL, ErrorBox, Input, Loading, Modal, PageHeader, Select, Stat, fmtDate, todayQatar, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { AoBadge, Section, money } from '../components/common';
import { AgencyOrderForm } from './AgencyOrders';

export default function AgencyOrderDetail() {
  const { id } = useParams(); const toast = useToast(); const { can } = useAuth();
  const a = useLoad(() => api.get(`/finance/agency-orders/${id}`), [id]);
  const meta = useLoad(() => api.get('/finance/meta'), []);
  useRealtime(['finance:changed'], a.reload);
  const [pay, setPay] = useState(false); const [edit, setEdit] = useState(false); const [cancel, setCancel] = useState(null);
  if (a.error) return <ErrorBox error={a.error} />;
  if (!a.data) return <Loading />;
  const x = a.data;
  return (
    <>
      <PageHeader back={<Link to="/agency-orders" className="mb-1 inline-block text-sm font-semibold text-primary">← Agency orders</Link>} title={`${x.code} · ${x.agency.name}`} subtitle={x.order ? <Link className="text-primary" to={`/orders/${x.order.id}`}>{x.order.code} · {x.order.trade} · {x.order.client.name}</Link> : 'Not linked to an order'}
        actions={<>{x.status !== 'CANCELLED' && x.balance > 0 && <Button onClick={() => setPay(true)}>+ Record payment</Button>}<Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button></>} />
      <div className="mb-4 grid grid-cols-3 gap-3"><Stat label="Total" value={money(x.total)} /><Stat label="Paid" value={money(x.paid)} tone="green" /><Stat label="Balance" value={money(x.balance)} tone={x.balance > 0 ? 'amber' : 'green'} /></div>
      <Section>
        <div className="mb-3"><AoBadge status={x.status} /></div>
        <DL items={[['Quantity', x.quantity], ['Fee per head', money(x.feePerHead)], ['Other charges', money(x.otherCharges)], ['Currency', x.currency], ['Date', fmtDate(x.orderDate)], ['Agency country', x.agency.country], ['Notes', x.notes]]} />
      </Section>
      <Section title="Payments" className="mt-4">
        {x.payments.length === 0 ? <p className="text-sm text-muted">No payments yet</p> : <ul className="divide-y divide-line">{x.payments.map((p) => (
          <li key={p.id} className={`flex flex-wrap items-center justify-between gap-2 py-2 ${p.status === 'CANCELLED' ? 'opacity-60' : ''}`}>
            <span><b className={p.status === 'CANCELLED' ? 'line-through' : ''}>{money(p.amount)}</b> · {fmtDate(p.date)} · {p.account}{p.method && ` · ${p.method}`}{p.ref && ` · ref ${p.ref}`}<div className="text-xs text-muted">{p.category} · {p.note}</div></span>
            {p.status === 'CANCELLED' ? <Badge>cancelled</Badge> : can('erp.admin') && <Button size="sm" variant="ghost" onClick={() => setCancel(p)}>Cancel payment</Button>}
          </li>))}</ul>}
      </Section>
      {x.payments.some((p) => p.status !== 'CANCELLED') && (
        <Section title="Paid by month" className="mt-4">
          <p className="mb-3 text-sm text-muted">What was paid to the agency for this order in each month (cancelled payments are left out). The monthly cost of all agencies is in the <Link className="font-semibold text-primary" to="/monthly">Monthly cost tracker</Link>.</p>
          <table className="w-full max-w-md text-sm"><thead className="text-left text-xs uppercase tracking-wide text-muted"><tr><th className="py-1.5">Month</th><th className="py-1.5 text-right">Payments</th><th className="py-1.5 text-right">Amount</th><th className="py-1.5 text-right">Paid so far</th></tr></thead>
            <tbody className="divide-y divide-line">{(() => {
              const by = {}; for (const p of x.payments) if (p.status !== 'CANCELLED') { const k = String(p.date).slice(0, 7); (by[k] ??= { n: 0, amt: 0 }); by[k].n += 1; by[k].amt += Number(p.amount); }
              let run = 0;
              return Object.keys(by).sort().map((k) => { run += by[k].amt; return <tr key={k}><td className="py-1.5 whitespace-nowrap">{new Date(`${k}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</td><td className="py-1.5 text-right">{by[k].n}</td><td className="py-1.5 text-right font-semibold whitespace-nowrap">{money(by[k].amt, x.currency)}</td><td className="py-1.5 text-right whitespace-nowrap">{money(run, x.currency)}</td></tr>; });
            })()}</tbody></table>
        </Section>
      )}
      {pay && <PaymentForm ao={x} accounts={meta.data?.accounts || []} onClose={() => setPay(false)} onSaved={(d) => { setPay(false); a.setData(d); toast('Payment recorded'); }} />}
      {edit && <AgencyOrderForm ao={x} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); a.reload(); toast('Saved'); }} />}
      {cancel && <CancelPayment p={cancel} onClose={() => setCancel(null)} onSaved={(d) => { setCancel(null); a.setData(d); toast('Payment cancelled'); }} />}
    </>
  );
}
function PaymentForm({ ao, accounts, onClose, onSaved }) {
  const [v, setV] = useState({ date: todayQatar(), amount: ao.balance, account: accounts[0] || '', method: 'Bank transfer', ref: '', category: 'Agency payment' });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => { try { onSaved(await api.post(`/finance/agency-orders/${ao.id}/payments`, v)); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={`Payment to ${ao.agency.name}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Record payment</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Date" type="date" required value={v.date} onChange={set('date')} error={err?.fields?.date} />
        <Input label={`Amount (balance ${money(ao.balance)})`} type="number" min="0.01" step="0.01" required value={v.amount} onChange={set('amount')} error={err?.fields?.amount} />
        <Select label="Paid from" options={accounts} value={v.account} onChange={set('account')} />
        <Select label="Type" options={['Agency payment', 'Agency advance']} value={v.category} onChange={set('category')} />
        <Select label="Method" options={['Bank transfer', 'Cash', 'Cheque', 'Exchange house', 'Other']} value={v.method} onChange={set('method')} />
        <Input label="Reference" value={v.ref} onChange={set('ref')} />
        <div className="col-span-2"><ErrorBox error={err} /></div>
      </div>
    </Modal>
  );
}
function CancelPayment({ p, onClose, onSaved }) {
  const [reason, setReason] = useState(''); const [err, setErr] = useState(null);
  const save = async () => { try { onSaved(await api.post(`/finance/payments/${p.id}/cancel`, { reason })); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={`Cancel payment of ${money(p.amount)}`} footer={<><Button safe variant="secondary" onClick={onClose}>Keep</Button><Button variant="danger" disabled={!reason.trim()} onClick={save}>Cancel payment</Button></>}>
      <p className="mb-3 text-sm text-muted">The payment stays in the ledger marked as cancelled, so the audit trail is kept.</p>
      <Input label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
