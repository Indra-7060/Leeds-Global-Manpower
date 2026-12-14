import { useState } from 'react';
import { Badge, Button, Card, CardBody, ErrorBox, Input, Loading, Modal, PageHeader, Pager, Select, Textarea, fmtDate, fmtDateTime, todayQatar, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, Section, clean, money, orderLabel, searchCompanies, searchOrders } from '../components/common';

const COLS = [['agencyPayments', 'Agency payments'], ['qvcVisa', 'QVC / visa'], ['otherExpenses', 'Other expenses'], ['totalCost', 'Total cost'], ['received', 'Received'], ['revenueEarned', 'Revenue earned'], ['deployed', 'Deployed'], ['payrollEstimate', 'Payroll estimate']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const n = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });

/** The V4 12-month cost tracker: agency payments, QVC/visa, other costs, money received, revenue earned and payroll estimate. */
export default function Monthly() {
  const toast = useToast();
  const [year, setYear] = useState(Number(todayQatar().slice(0, 4)));
  const d = useLoad(() => api.get(`/finance/monthly?year=${year}`), [year]);
  const [month, setMonth] = useState(todayQatar().slice(0, 7));
  const [ef, setEf] = useState({ q: '', sort: '', page: 1 }); // expense search / sort / page
  const pickMonth = (m) => { setMonth(m); setEf((x) => ({ ...x, page: 1 })); };
  const expQs = new URLSearchParams(Object.entries({ month, ...ef }).filter(([, v]) => v)).toString();
  const exp = useLoad(() => api.get(`/finance/expenses?${expQs}`), [expQs]);
  const rec = useLoad(() => api.get(`/finance/receipts?month=${month}`), [month]);
  const reloadAll = () => { d.reload(); exp.reload(); rec.reload(); };
  useRealtime(['finance:changed', 'candidate:changed'], reloadAll);
  const [form, setForm] = useState(null); // { kind: 'expense' | 'receipt', entry? }
  const [cancel, setCancel] = useState(null);
  const saved = (msg) => { setForm(null); setCancel(null); toast(msg); reloadAll(); };
  return (
    <>
      <PageHeader title="Monthly cost tracker" subtitle="12 months of agency payments, other costs, money received and revenue earned (by each order's revenue trigger)."
        actions={<><Button variant="secondary" onClick={() => setYear(year - 1)}>← {year - 1}</Button><Button variant="secondary" onClick={() => setYear(year + 1)}>{year + 1} →</Button><Button safe variant="secondary" onClick={() => api.download(`/finance/monthly?year=${year}&format=csv`).catch(toast.error)}>Export CSV</Button><Button variant="ghost" onClick={() => window.print()}>Print</Button></>} />
      <ErrorBox error={d.error} />
      {!d.data ? <Loading /> : (
        <Card className="print-full"><CardBody className="overflow-x-auto">
          <h2 className="mb-3 font-bold">{year} · {d.data.currency}</h2>
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="border-b border-line text-left text-xs uppercase text-muted"><th className="py-2 pr-2">Month</th>{COLS.map(([k, l]) => <th key={k} className="px-2 py-2 text-right">{l}</th>)}</tr></thead>
            <tbody>{d.data.months.map((m, i) => (
              <tr key={m.month} className="border-b border-line/60 hover:bg-surface-2"><td className="py-2 pr-2 font-semibold"><button className="hover:text-primary" onClick={() => pickMonth(m.month)}>{MONTHS[i]}</button></td>
                {COLS.map(([k]) => <td key={k} className={`px-2 py-2 text-right tabular-nums ${k === 'totalCost' ? 'font-semibold' : ''} ${k === 'revenueEarned' && m[k] ? 'text-ok' : ''}`}>{m[k] ? n(m[k]) : <span className="text-muted">–</span>}</td>)}</tr>))}</tbody>
            <tfoot><tr className="font-bold"><td className="py-2 pr-2">Total</td>{COLS.map(([k]) => <td key={k} className="px-2 py-2 text-right tabular-nums">{k === 'deployed' ? '' : n(d.data.totals[k])}</td>)}</tr></tfoot>
          </table>
          <p className="mt-2 text-xs text-muted">Payroll estimate = salary + food allowance of deployed workers at month end. Revenue earned = rate per head when the candidate reaches the order's trigger (selected / arrived / deployed). Cancelled payments are excluded.</p>
        </CardBody></Card>
      )}
      <div className="no-print mt-4 grid gap-4 lg:grid-cols-2">
        <Section title={`Received from clients · ${month}`} actions={<><Input aria-label="Month" type="month" value={month} onChange={(e) => pickMonth(e.target.value)} /><Button size="sm" onClick={() => setForm({ kind: 'receipt' })}>+ Receipt</Button></>}>
          <ErrorBox error={rec.error} />
          <EntryList rows={rec.data} empty="No payments received this month" onOpen={(e) => setForm({ kind: 'receipt', entry: e })} />
        </Section>
        <Section title={`Other expenses · ${month}`} actions={<Button size="sm" onClick={() => setForm({ kind: 'expense' })}>+ Expense</Button>}>
          <div className="mb-3 grid gap-2 sm:grid-cols-3">
            <Input label="Search expenses" className="sm:col-span-2" placeholder="Paid to, category, order, ref or note" value={ef.q} onChange={(e) => setEf({ ...ef, q: e.target.value, page: 1 })} />
            <Select label="Sort by" options={[['', 'Newest first'], ['date', 'Oldest first'], ['-amount', 'Largest amount'], ['amount', 'Smallest amount'], ['category', 'Category'], ['party', 'Paid to']]} value={ef.sort} onChange={(e) => setEf({ ...ef, sort: e.target.value, page: 1 })} />
          </div>
          <ErrorBox error={exp.error} />
          <EntryList rows={exp.data?.items} empty={ef.q ? 'No expenses match' : 'No expenses this month (agency payments are recorded on agency orders).'} onOpen={(e) => setForm({ kind: 'expense', entry: e })} />
          {exp.data?.total > 0 && <div className="mt-2 text-right text-sm text-muted">Total (not cancelled): <b className="tabular-nums text-ink">{money(exp.data.totalAmount)}</b></div>}
          <Pager page={exp.data?.page} pages={exp.data?.pages} total={exp.data?.total} onPage={(page) => setEf({ ...ef, page })} />
        </Section>
      </div>
      {form && <EntryForm kind={form.kind} entry={form.entry} onClose={() => setForm(null)} onCancel={() => { setCancel(form); setForm(null); }} onSaved={() => saved(form.entry ? `${form.kind === 'receipt' ? 'Receipt' : 'Expense'} updated` : form.kind === 'receipt' ? 'Receipt recorded' : 'Expense added')} />}
      {cancel && <CancelEntry kind={cancel.kind} entry={cancel.entry} onClose={() => setCancel(null)} onSaved={() => saved(`${cancel.kind === 'receipt' ? 'Receipt' : 'Expense'} cancelled`)} />}
    </>
  );
}
const isCancelled = (e) => e.status === 'CANCELLED';
function EntryList({ rows, empty, onOpen }) {
  if (!rows) return <Loading />;
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line text-sm">{rows.map((e) => (
      <li key={e.id}><button type="button" className="flex w-full justify-between gap-3 py-2 text-left hover:bg-surface-2" onClick={() => onOpen(e)}>
        <span className={isCancelled(e) ? 'text-muted line-through decoration-1' : ''}><b>{e.category}</b> · {e.party}{e.orderRef && ` · ${e.orderRef}`}
          <div className="text-xs text-muted no-underline">{fmtDate(e.date)} · {e.account}{e.method && ` · ${e.method}`}{e.ref && ` · ref ${e.ref}`}{e.note && ` · ${e.note}`}</div></span>
        <span className="shrink-0 text-right">{isCancelled(e) ? <Badge tone="red">Cancelled</Badge> : <b className="tabular-nums">{money(e.amount)}</b>}{isCancelled(e) && <div className="text-xs text-muted tabular-nums line-through">{money(e.amount)}</div>}</span>
      </button></li>))}</ul>
  );
}
/** Create or edit an expense / a payment received. Cancelled rows open read-only with their history. */
function EntryForm({ kind, entry, onClose, onSaved, onCancel }) {
  const { can } = useAuth();
  const meta = useLoad(() => api.get('/finance/meta'), []);
  const receipt = kind === 'receipt';
  const iso = (d) => (d ? String(d).slice(0, 10) : '');
  const [v, setV] = useState({ date: iso(entry?.date) || todayQatar(), amount: entry ? String(Number(entry.amount)) : '', account: entry?.account || '', category: entry?.category || '', party: entry?.party || '', method: entry?.method || '', ref: entry?.ref || '', note: entry?.note || '' });
  const [order, setOrder] = useState(entry?.orderId ? { id: entry.orderId, label: entry.orderRef } : null);
  const [company, setCompany] = useState(null);
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const locked = entry && isCancelled(entry);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const body = { ...clean({ ...v, account: v.account || meta.data?.accounts[0] }), ...(receipt ? { method: v.method, ref: v.ref, note: v.note } : { ref: v.ref, note: v.note }) };
      if (receipt && company) body.clientId = company.id;
      if (entry) { if ((order?.id ?? null) !== (entry.orderId ?? null)) body.orderId = order?.id ?? ''; } else if (order) body.orderId = order.id;
      if (entry) await api.put(`/finance/${kind}s/${entry.id}`, body); else await api.post(`/finance/${kind}s`, body);
      onSaved();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const f = err?.fields || {};
  const cats = receipt ? meta.data?.receiptCategories || [] : (meta.data?.categories || []).filter((c) => !c.startsWith('Agency'));
  const title = `${entry ? (locked ? 'View' : 'Edit') : receipt ? 'Record' : 'Add'} ${receipt ? 'payment received' : 'expense'}`;
  return (
    <Modal open onClose={onClose} title={title} footer={locked ? <Button safe onClick={onClose}>Close</Button> : <>
      {entry && can('erp.admin') && <Button variant="ghost" className="mr-auto text-bad" onClick={onCancel}>Cancel this {receipt ? 'receipt' : 'expense'}…</Button>}
      <Button safe variant="secondary" onClick={onClose}>Close</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      {locked && <div className="mb-3 rounded-xl border border-bad/20 bg-bad-l px-3 py-2 text-sm text-bad">Cancelled {fmtDateTime(entry.cancelledAt)}{entry.cancelReason && ` · ${entry.cancelReason}`}. Cancelled entries are kept for the record and excluded from all totals.</div>}
      <fieldset disabled={locked} className="grid grid-cols-2 gap-3">
        <Input label="Date" type="date" required value={v.date} onChange={set('date')} error={f.date} />
        <Input label="Amount (QAR)" type="number" min="0.01" step="0.01" required value={v.amount} onChange={set('amount')} error={f.amount} />
        <Select label="Category" required placeholder="Choose…" options={entry && !cats.includes(entry.category) ? [entry.category, ...cats] : cats} value={v.category} onChange={set('category')} error={f.category} />
        <Select label={receipt ? 'Received into' : 'Paid from'} options={meta.data?.accounts || []} value={v.account} onChange={set('account')} />
        {receipt && <Lookup label="Company (client)" className="col-span-2" placeholder={entry?.client || 'Type to search'} value={company} onChange={(c) => { setCompany(c); if (c) setV((o) => ({ ...o, party: '' })); }} search={searchCompanies} error={f.clientId} />}
        <Input label={receipt ? 'Received from' : 'Paid to'} required={!receipt} className="col-span-2" placeholder={receipt ? 'Filled from the company / order if left empty' : ''} value={v.party} onChange={set('party')} error={f.party} />
        <Lookup label="Order (optional)" className="col-span-2" value={order} onChange={setOrder} search={searchOrders} render={orderLabel} error={f.orderId} />
        {receipt && <Input label="Method" placeholder="Cash, bank transfer, cheque…" value={v.method} onChange={set('method')} />}
        <Input label="Reference" value={v.ref} onChange={set('ref')} />
        <Input label="Note" className={receipt ? 'col-span-2' : ''} value={v.note} onChange={set('note')} />
      </fieldset>
      <div className="mt-3"><ErrorBox error={err} /></div>
      {entry && <EntryHistory id={entry.id} />}
    </Modal>
  );
}
function EntryHistory({ id }) {
  const h = useLoad(() => api.get(`/finance/entries/${id}/history`), [id]);
  if (!h.data?.length) return null;
  return (
    <div className="mt-4 border-t border-line pt-3"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">History</div>
      <ul className="space-y-1 text-xs text-ink-2">{h.data.map((a) => <li key={a.id}><b>{fmtDateTime(a.at)}</b>{a.user && ` · ${a.user.name}`} — {a.text}</li>)}</ul></div>
  );
}
function CancelEntry({ kind, entry, onClose, onSaved }) {
  const [reason, setReason] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!confirm(`Cancel this ${kind} of ${money(entry.amount)} (${entry.party})? It will be removed from all totals. This cannot be undone.`)) return;
    setBusy(true); try { await api.post(`/finance/${kind}s/${entry.id}/cancel`, { reason }); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Cancel ${kind === 'receipt' ? 'payment received' : 'expense'}`} footer={<><Button safe variant="secondary" onClick={onClose}>Keep it</Button><Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={go}>Cancel {kind}</Button></>}>
      <p className="mb-3 text-sm"><b>{money(entry.amount)}</b> · {entry.category} · {entry.party} · {fmtDate(entry.date)}</p>
      <Textarea label="Reason" required value={reason} onChange={(e) => setReason(e.target.value)} error={err?.fields?.reason} maxLength={150} />
      <p className="mt-2 text-xs text-muted">The entry is kept for the audit trail, marked as cancelled and excluded from the monthly tracker and dashboard.</p>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
