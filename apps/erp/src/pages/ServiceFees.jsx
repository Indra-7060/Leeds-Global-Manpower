import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Button, Card, CardBody, Checkbox, DataTable, Empty, ErrorBox, Input, PageHeader, Pager, Select, Stat, Tabs, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CancelInvoiceDialog, InvoiceActions, InvoiceForm, InvoiceState, ReceiptForm, TermForm, TermStatus, sfMoney, useServiceMeta } from '../components/ServiceFeeForms';

const EVENTS = ['servicefees:changed'];
const qsOf = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null)).toString();
const stop = (f) => (e) => { e.stopPropagation(); f(); };

/** Blue-Collar Service Charges (Next.js /service-fees): agreements, invoices and receipts. Management only (erp.finance). */
export default function ServiceFees() {
  const { can } = useAuth();
  if (!can('erp.finance')) return <><PageHeader title="Blue-Collar Service Charges" /><Card><Empty title="Finance only">Service-charge agreements, invoices and receipts are visible to the Managing Director, Admin Manager and recruitment administrators only.</Empty></Card></>;
  return <ServiceFeesPage />;
}

function ServiceFeesPage() {
  const [sp, setSp] = useSearchParams();
  const tab = ['agreements', 'invoices', 'receipts'].includes(sp.get('tab')) ? sp.get('tab') : 'agreements';
  const summary = useLoad(() => api.get('/service-fees/summary'), []);
  const meta = useServiceMeta();
  useRealtime(EVENTS, summary.reload);
  const s = summary.data;
  return (
    <>
      <PageHeader title="Blue-Collar Service Charges" subtitle="Optional client-paid service charge per deployed worker or per order — off unless the agreement enables it. Management only." />
      <ErrorBox error={summary.error} />
      {s && <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Agreements" value={s.agreements} hint={`${s.enabled} enabled`} />
        <Stat label="Workers ready to invoice" value={s.workersReady} hint={`Reached the agreed trigger, not yet invoiced${s.ordersReady ? ` · ${s.ordersReady} per-order charge(s)` : ''}`} tone="gold" />
        <Stat label="Outstanding (USD)" value={sfMoney('USD', s.outstanding.USD)} hint={`${s.openInvoices} open invoice(s) in all currencies`} tone="amber" />
        <Stat label="Outstanding (QAR)" value={sfMoney('QAR', s.outstanding.QAR)} hint="No currency conversion" tone="amber" />
        <Stat label="Contractual estimate (USD)" value={sfMoney('USD', s.estimate.USD)} hint={`Not revenue until invoiced and received${s.estimate.QAR ? ` · QAR ${Number(s.estimate.QAR).toLocaleString('en-US')}` : ''}`} tone="blue" />
      </div>}
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={[['agreements', 'Agreements'], ['invoices', 'Invoices'], ['receipts', 'Receipts']]} />
      {tab === 'agreements' && <Agreements onChanged={summary.reload} />}
      {tab === 'invoices' && <Invoices onChanged={summary.reload} />}
      {tab === 'receipts' && <Receipts />}
      {meta.data?.notice && <p className="mt-6 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-sm text-ink-2">{meta.data.notice}</p>}
    </>
  );
}

function Agreements({ onChanged }) {
  const nav = useNavigate(); const toast = useToast(); const meta = useServiceMeta();
  const [q, setQ] = useState({ q: '', enabled: '', currency: '', basis: '', archived: '', sort: '', page: 1 });
  const qs = qsOf(q);
  const rows = useLoad(() => api.get(`/service-fees/terms?${qs}`), [qs]);
  useRealtime(EVENTS, rows.reload);
  const [adding, setAdding] = useState(false); const [invoicing, setInvoicing] = useState(null);
  const upd = (k) => (e) => setQ({ ...q, [k]: e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value, page: 1 });
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button onClick={() => setAdding(true)}>+ New agreement</Button>
        <Button safe variant="secondary" onClick={() => api.download(`/service-fees/terms?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button>
      </div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
        <Input label="Search" className="sm:col-span-3 lg:col-span-2" placeholder="Client, order, trigger or notes" value={q.q} onChange={upd('q')} />
        <Select label="Status" placeholder="All" options={[['1', 'Enabled'], ['0', 'Not enabled']]} value={q.enabled} onChange={upd('enabled')} />
        <Select label="Currency" placeholder="All" options={meta.data?.currencies || []} value={q.currency} onChange={upd('currency')} />
        <Select label="Basis" placeholder="All" options={Object.entries(meta.data?.basis || {})} value={q.basis} onChange={upd('basis')} />
        <Select label="Sort" options={[['', 'Newest first'], ['oldest', 'Oldest first'], ['client', 'Client A–Z']]} value={q.sort} onChange={upd('sort')} />
        <Checkbox label="Show archived only" checked={q.archived === '1'} onChange={upd('archived')} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <p className="py-8 text-center text-sm text-muted">Loading…</p> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(t) => nav(`/service-fees/terms/${t.id}`)} empty={q.archived ? 'No archived agreements' : 'No service-charge agreements. Clients are not charged unless an agreement is enabled.'} columns={[
          { key: 'client', label: 'Client', render: (t) => <span className="font-semibold">{t.client.name}</span> },
          { key: 'order', label: 'Order', render: (t) => t.order?.code ?? 'All orders' },
          { key: 'status', label: 'Status', render: (t) => <TermStatus term={t} /> },
          { key: 'charge', label: 'Negotiated charge', render: (t) => <>{sfMoney(t.currency, t.amount)}<div className="text-xs text-muted">{t.basisLabel}</div></> },
          { key: 'trigger', label: 'Trigger', hideMobile: true },
          { key: 'taxable', label: 'Taxable', hideMobile: true, render: (t) => (t.taxable ? 'Yes' : 'No') },
          { key: 'workers', label: 'Workers', render: (t) => (t.enabled ? `${t.eligible} reached · ${t.allowed} invoiceable` : '—') },
          { key: 'estimate', label: 'Estimate', align: 'right', hideMobile: true, render: (t) => (t.enabled ? sfMoney(t.currency, t.estimate) : '—') },
          { key: 'inv', label: 'Invoiced / collected', align: 'right', render: (t) => `${sfMoney(t.currency, t.invoiced)} / ${sfMoney(t.currency, t.collected)}` },
          { key: 'out', label: 'Outstanding', align: 'right', render: (t) => sfMoney(t.currency, t.outstanding) },
          { key: 'act', label: '', render: (t) => (t.enabled && t.allowed > 0 && !t.archivedAt ? <Button size="sm" onClick={stop(() => setInvoicing(t))}>+ Invoice</Button> : null) },
        ]} />)}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <TermForm onClose={() => setAdding(false)} onSaved={(t) => { setAdding(false); toast('Service-charge agreement added'); onChanged(); nav(`/service-fees/terms/${t.id}`); }} />}
      {invoicing && <InvoiceForm term={invoicing} onClose={() => setInvoicing(null)} onSaved={(i) => { setInvoicing(null); toast(`Invoice ${i.code} created`); rows.reload(); onChanged(); }} />}
    </>
  );
}

function Invoices({ onChanged }) {
  const toast = useToast(); const meta = useServiceMeta();
  const [q, setQ] = useState({ q: '', state: '', currency: '', from: '', to: '', page: 1 });
  const qs = qsOf(q);
  const rows = useLoad(() => api.get(`/service-fees/invoices?${qs}`), [qs]);
  useRealtime(EVENTS, rows.reload);
  const [receipt, setReceipt] = useState(null); const [cancelling, setCancelling] = useState(null);
  const upd = (k) => (e) => setQ({ ...q, [k]: e.target.value, page: 1 });
  const done = (msg) => { setReceipt(null); setCancelling(null); if (msg) toast(msg); rows.reload(); onChanged(); };
  const totals = Object.entries(rows.data?.totals || {});
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2"><Button safe variant="secondary" onClick={() => api.download(`/service-fees/invoices?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
        <Input label="Search" className="sm:col-span-3 lg:col-span-2" placeholder="Invoice, invoice no. or client" value={q.q} onChange={upd('q')} />
        <Select label="Status" placeholder="All" options={meta.data?.states || ['Unpaid', 'Partial', 'Paid', 'Cancelled']} value={q.state} onChange={upd('state')} />
        <Select label="Currency" placeholder="All" options={meta.data?.currencies || []} value={q.currency} onChange={upd('currency')} />
        <Input label="From" type="date" value={q.from} onChange={upd('from')} />
        <Input label="To" type="date" value={q.to} onChange={upd('to')} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {totals.length > 0 && <p className="mb-2 text-sm text-ink-2">{totals.map(([c, t]) => <span key={c} className="mr-4">{c}: invoiced <b>{sfMoney(c, t.amount)}</b> · received <b>{sfMoney(c, t.received)}</b> · outstanding <b>{sfMoney(c, t.outstanding)}</b></span>)}</p>}
      {rows.loading && !rows.data ? <p className="py-8 text-center text-sm text-muted">Loading…</p> : (
        <DataTable rows={rows.data?.items || []} empty="No invoices yet." columns={[
          { key: 'code', label: 'Invoice', render: (i) => <b className={i.cancelledAt ? 'text-muted line-through' : 'text-primary'}>{i.code}</b> },
          { key: 'client', label: 'Client', render: (i) => <Link className="font-semibold text-primary" to={`/service-fees/terms/${i.term.id}`}>{i.term.client.name}</Link> },
          { key: 'date', label: 'Date', render: (i) => fmtDate(i.date) },
          { key: 'invoiceNo', label: 'Invoice no.', hideMobile: true, render: (i) => i.invoiceNo || '—' },
          { key: 'basis', label: 'Basis', hideMobile: true, render: (i) => (i.term.basis === 'order' ? 'Per order' : `${i.workers} worker(s)`) },
          { key: 'amount', label: 'Amount', align: 'right', render: (i) => sfMoney(i.term.currency, i.amount) },
          { key: 'received', label: 'Received', align: 'right', render: (i) => sfMoney(i.term.currency, i.received) },
          { key: 'outstanding', label: 'Outstanding', align: 'right', render: (i) => sfMoney(i.term.currency, i.outstanding) },
          { key: 'state', label: 'Status', render: (i) => <><InvoiceState state={i.state} />{i.cancelReason && <div className="mt-1 max-w-[14rem] text-xs text-muted">{i.cancelReason}</div>}</> },
          { key: 'act', label: '', render: (i) => <InvoiceActions inv={i} onReceipt={() => setReceipt(i)} onCancel={() => setCancelling(i)} /> },
        ]} />)}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {receipt && <ReceiptForm invoice={receipt} currency={receipt.term.currency} onClose={() => setReceipt(null)} onSaved={(p) => done(`Receipt ${p.receiptNo} recorded`)} />}
      {cancelling && <CancelInvoiceDialog invoice={cancelling} currency={cancelling.term.currency} onClose={() => setCancelling(null)} onDone={() => done()} />}
    </>
  );
}
function Receipts() {
  const toast = useToast(); const meta = useServiceMeta();
  const [q, setQ] = useState({ q: '', currency: '', account: '', from: '', to: '', page: 1 });
  const qs = qsOf(q);
  const rows = useLoad(() => api.get(`/service-fees/receipts?${qs}`), [qs]);
  useRealtime(EVENTS, rows.reload);
  const upd = (k) => (e) => setQ({ ...q, [k]: e.target.value, page: 1 });
  const totals = Object.entries(rows.data?.totals || {});
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2"><Button safe variant="secondary" onClick={() => api.download(`/service-fees/receipts?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
        <Input label="Search" className="sm:col-span-3 lg:col-span-2" placeholder="Receipt, invoice, client or reference" value={q.q} onChange={upd('q')} />
        <Select label="Currency" placeholder="All" options={meta.data?.currencies || []} value={q.currency} onChange={upd('currency')} />
        <Select label="Account" placeholder="All" options={meta.data?.accounts || []} value={q.account} onChange={upd('account')} />
        <Input label="From" type="date" value={q.from} onChange={upd('from')} />
        <Input label="To" type="date" value={q.to} onChange={upd('to')} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {totals.length > 0 && <p className="mb-2 text-sm text-ink-2">Received: {totals.map(([c, t]) => <b key={c} className="mr-3">{sfMoney(c, t)}</b>)}</p>}
      {rows.loading && !rows.data ? <p className="py-8 text-center text-sm text-muted">Loading…</p> : (
        <DataTable rows={rows.data?.items || []} empty="No receipts yet." columns={[
          { key: 'receiptNo', label: 'Receipt', render: (p) => <b>{p.receiptNo || '—'}</b> },
          { key: 'date', label: 'Date', render: (p) => fmtDate(p.date) },
          { key: 'client', label: 'Client', render: (p) => (p.serviceInvoice ? <Link className="font-semibold text-primary" to={`/service-fees/terms/${p.serviceInvoice.termId}`}>{p.serviceInvoice.term.client.name}</Link> : '—') },
          { key: 'invoice', label: 'Invoice', render: (p) => p.serviceInvoice?.code ?? '—' },
          { key: 'amount', label: 'Amount', align: 'right', render: (p) => sfMoney(p.currency, p.amount) },
          { key: 'account', label: 'Account' },
          { key: 'reference', label: 'Reference', hideMobile: true, render: (p) => p.reference || '—' },
          { key: 'note', label: 'Remarks', hideMobile: true, render: (p) => p.note || '—' },
        ]} />)}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      <p className="mt-3 text-xs text-muted">Receipts cannot be edited or deleted here (pending client decision). They are not posted to the finance ledger.</p>
    </>
  );
}
