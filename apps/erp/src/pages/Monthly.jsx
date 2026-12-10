import { useState } from 'react';
import { Button, Card, CardBody, ErrorBox, Input, Loading, Modal, PageHeader, Select, fmtDate, todayQatar, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, Section, clean, money, orderLabel, searchOrders } from '../components/common';

const COLS = [['agencyPayments', 'Agency payments'], ['qvcVisa', 'QVC / visa'], ['otherExpenses', 'Other expenses'], ['totalCost', 'Total cost'], ['received', 'Received'], ['revenueEarned', 'Revenue earned'], ['deployed', 'Deployed'], ['payrollEstimate', 'Payroll estimate']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const n = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

/** The V4 12-month cost tracker: agency payments, QVC/visa, other costs, money received, revenue earned and payroll estimate. */
export default function Monthly() {
  const toast = useToast();
  const [year, setYear] = useState(Number(todayQatar().slice(0, 4)));
  const d = useLoad(() => api.get(`/finance/monthly?year=${year}`), [year]);
  const [month, setMonth] = useState(todayQatar().slice(0, 7));
  const exp = useLoad(() => api.get(`/finance/expenses?month=${month}`), [month]);
  useRealtime(['finance:changed', 'candidate:changed'], () => { d.reload(); exp.reload(); });
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Monthly cost tracker" subtitle="12 months of agency payments, other costs, money received and revenue earned (by each order's revenue trigger)."
        actions={<><Button variant="secondary" onClick={() => setYear(year - 1)}>← {year - 1}</Button><Button variant="secondary" onClick={() => setYear(year + 1)}>{year + 1} →</Button><Button variant="secondary" onClick={() => api.download(`/finance/monthly?year=${year}&format=csv`).catch(toast.error)}>Export CSV</Button><Button variant="ghost" onClick={() => window.print()}>Print</Button></>} />
      <ErrorBox error={d.error} />
      {!d.data ? <Loading /> : (
        <Card className="print-full"><CardBody className="overflow-x-auto">
          <h2 className="mb-3 font-bold">{year} · {d.data.currency}</h2>
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="border-b border-line text-left text-xs uppercase text-muted"><th className="py-2 pr-2">Month</th>{COLS.map(([k, l]) => <th key={k} className="px-2 py-2 text-right">{l}</th>)}</tr></thead>
            <tbody>{d.data.months.map((m, i) => (
              <tr key={m.month} className="border-b border-line/60 hover:bg-surface-2"><td className="py-2 pr-2 font-semibold"><button className="hover:text-primary" onClick={() => setMonth(m.month)}>{MONTHS[i]}</button></td>
                {COLS.map(([k]) => <td key={k} className={`px-2 py-2 text-right tabular-nums ${k === 'totalCost' ? 'font-semibold' : ''} ${k === 'revenueEarned' && m[k] ? 'text-ok' : ''}`}>{m[k] ? n(m[k]) : <span className="text-muted">–</span>}</td>)}</tr>))}</tbody>
            <tfoot><tr className="font-bold"><td className="py-2 pr-2">Total</td>{COLS.map(([k]) => <td key={k} className="px-2 py-2 text-right tabular-nums">{k === 'deployed' ? '' : n(d.data.totals[k])}</td>)}</tr></tfoot>
          </table>
          <p className="mt-2 text-xs text-muted">Payroll estimate = salary + food allowance of deployed workers at month end. Revenue earned = rate per head when the candidate reaches the order's trigger (selected / arrived / deployed). Cancelled payments are excluded.</p>
        </CardBody></Card>
      )}
      <Section title={`Other expenses · ${month}`} className="no-print mt-4" actions={<><Input aria-label="Month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} /><Button size="sm" onClick={() => setAdding(true)}>+ Expense</Button></>}>
        <ErrorBox error={exp.error} />
        {(exp.data || []).length === 0 ? <p className="text-sm text-muted">No expenses this month (agency payments are recorded on agency orders).</p> : <ul className="divide-y divide-line text-sm">{exp.data.map((e) => <li key={e.id} className="flex justify-between gap-3 py-2"><span><b>{e.category}</b> · {e.party}{e.orderRef && ` · ${e.orderRef}`}<div className="text-xs text-muted">{fmtDate(e.date)} · {e.account}{e.note && ` · ${e.note}`}</div></span><b className="tabular-nums">{money(e.amount)}</b></li>)}</ul>}
      </Section>
      {adding && <ExpenseForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); toast('Expense added'); d.reload(); exp.reload(); }} />}
    </>
  );
}
function ExpenseForm({ onClose, onSaved }) {
  const meta = useLoad(() => api.get('/finance/meta'), []);
  const [v, setV] = useState({ date: todayQatar(), amount: '', account: '', category: '', party: '', ref: '', note: '' }); const [order, setOrder] = useState(null); const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => { try { await api.post('/finance/expenses', clean({ ...v, account: v.account || meta.data?.accounts[0], orderId: order?.id })); onSaved(); } catch (e) { setErr(e); } };
  const f = err?.fields || {};
  return (
    <Modal open onClose={onClose} title="Add expense" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Date" type="date" required value={v.date} onChange={set('date')} />
        <Input label="Amount (QAR)" type="number" min="0.01" step="0.01" required value={v.amount} onChange={set('amount')} error={f.amount} />
        <Select label="Category" required placeholder="Choose…" options={(meta.data?.categories || []).filter((c) => !c.startsWith('Agency'))} value={v.category} onChange={set('category')} error={f.category} />
        <Select label="Paid from" options={meta.data?.accounts || []} value={v.account} onChange={set('account')} />
        <Input label="Paid to" required className="col-span-2" value={v.party} onChange={set('party')} error={f.party} />
        <Lookup label="Order (optional)" className="col-span-2" value={order} onChange={setOrder} search={searchOrders} render={orderLabel} />
        <Input label="Reference" value={v.ref} onChange={set('ref')} />
        <Input label="Note" value={v.note} onChange={set('note')} />
        <div className="col-span-2"><ErrorBox error={err} /></div>
      </div>
    </Modal>
  );
}
