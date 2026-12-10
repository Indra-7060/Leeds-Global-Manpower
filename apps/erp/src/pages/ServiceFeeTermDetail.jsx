import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Button, DL, DataTable, ErrorBox, Loading, PageHeader, Stat, fmtDate, fmtDateTime, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, StageBadge } from '../components/common';
import { CancelInvoiceDialog, InvoiceActions, InvoiceForm, InvoiceState, ReceiptForm, TermForm, TermStatus, sfMoney } from '../components/ServiceFeeForms';

/** One service-charge agreement: terms, eligible workers, invoices, receipts, outstanding and audit history. */
export default function ServiceFeeTermDetail() {
  const { id } = useParams(); const toast = useToast(); const { can } = useAuth();
  const t = useLoad(() => api.get(`/service-fees/terms/${id}`), [id]);
  const history = useLoad(() => api.get(`/service-fees/terms/${id}/history`), [id]);
  const reload = () => { t.reload(); history.reload(); };
  useRealtime(['servicefees:changed'], reload);
  const [edit, setEdit] = useState(false); const [invoicing, setInvoicing] = useState(false); const [archiving, setArchiving] = useState(false);
  const [receipt, setReceipt] = useState(null); const [cancelling, setCancelling] = useState(null);
  if (t.error) return <><Link to="/service-fees" className="mb-2 inline-block text-sm font-semibold text-primary">← Service charges</Link><ErrorBox error={t.error} /></>;
  if (!t.data) return <Loading />;
  const x = t.data; const cur = x.currency; const archived = !!x.archivedAt;
  const name = `${x.client.name}${x.order ? ` · ${x.order.code}` : ''}`;
  const el = x.eligibleDetail;
  const done = (msg) => { setReceipt(null); setCancelling(null); setInvoicing(false); if (msg) toast(msg); reload(); };
  return (
    <>
      <PageHeader back={<Link to="/service-fees" className="mb-1 inline-block text-sm font-semibold text-primary">← Service charges</Link>}
        title={x.client.name} subtitle={`Service-charge agreement · ${x.order ? `order ${x.order.code}` : 'all orders of the client'}`}
        actions={!archived && <>
          {x.enabled && x.allowed > 0 && <Button onClick={() => setInvoicing(true)}>+ Invoice</Button>}
          <Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>
          {can('erp.admin') && <Button variant="ghost" onClick={() => setArchiving(true)}>Archive</Button>}
        </>} />
      <ArchivedBanner record={{ ...x, name: `the agreement for ${name}` }} canRestore={can('erp.admin')}
        onRestore={() => api.post(`/service-fees/terms/${x.id}/restore`).then(() => { toast('Agreement restored'); reload(); }).catch(toast.error)} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Workers reached" value={x.enabled ? x.eligible : '—'} hint={x.enabled ? `${x.allowed} invoiceable now` : 'Agreement not enabled'} tone="gold" />
        <Stat label="Estimate" value={x.enabled ? sfMoney(cur, x.estimate) : '—'} hint="Not revenue until invoiced and received" tone="blue" />
        <Stat label="Invoiced" value={sfMoney(cur, x.invoiced)} hint={`${x.invoiceCount} invoice(s), cancelled excluded`} />
        <Stat label="Collected" value={sfMoney(cur, x.collected)} tone="green" />
        <Stat label="Outstanding" value={sfMoney(cur, x.outstanding)} tone="amber" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Agreement" className="lg:col-span-2">
          <div className="mb-3"><TermStatus term={x} /></div>
          <DL items={[['Client', <Link key="c" className="text-primary" to={`/companies/${x.client.id}`}>{x.client.name}</Link>], ['Order', x.order ? <Link key="o" className="text-primary" to={`/orders/${x.order.id}`}>{x.order.code} · {x.order.qty} × {x.order.trade}</Link> : 'All orders'],
            ['Client pays a service charge?', x.enabled ? 'Yes' : 'No'], ['Negotiated charge', `${sfMoney(cur, x.amount)} · ${x.basisLabel}`], ['Invoice trigger', x.trigger], ['Taxable?', x.taxable ? 'Yes (flagged only, not calculated)' : 'No'],
            ['Agreement reference / notes', x.notes], ['Created', fmtDate(x.createdAt)], ['Last changed', x.updatedAt ? fmtDateTime(x.updatedAt) : '—']]} />
        </Section>
        <Section title="History">
          <ErrorBox error={history.error} />
          {history.data?.length ? <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">{history.data.map((h) => (
            <li key={h.id} className="border-b border-line pb-2 last:border-0"><div className="text-xs text-muted">{fmtDateTime(h.at)} · {h.user?.name || 'System'}{h.app ? '' : ' · Next.js app'}</div>{h.text}</li>))}</ul>
            : <p className="text-sm text-muted">{history.loading ? 'Loading…' : 'No history yet.'}</p>}
        </Section>
      </div>
      <Section title={el.stages ? `Workers at the trigger (${el.stages.join(', ')})` : 'Orders counted (trigger “Order confirmed” has no candidate gate)'} className="mt-4">
        {el.stages
          ? <DataTable rows={el.candidates} empty="No worker has reached the trigger yet." columns={[
            { key: 'code', label: 'Candidate', render: (c) => <Link className="font-semibold text-primary" to={`/candidates/${c.id}`}>{c.code}</Link> }, { key: 'name', label: 'Name' },
            { key: 'order', label: 'Order', render: (c) => c.order?.code ?? '—' }, { key: 'status', label: 'Stage', render: (c) => <StageBadge stage={c.status} /> }]} />
          : <DataTable rows={el.orders} empty="No orders for this client yet." columns={[
            { key: 'code', label: 'Order', render: (o) => <Link className="font-semibold text-primary" to={`/orders/${o.id}`}>{o.code}</Link> }, { key: 'trade', label: 'Trade' }, { key: 'qty', label: 'Qty', align: 'right' }, { key: 'status', label: 'Status' }]} />}
        <p className="mt-2 text-xs text-muted">{x.basis === 'order' ? 'A fixed per-order charge is invoiceable once, after any worker reaches the trigger (assumption — confirm with the client).' : `${x.invoicedWorkers} worker(s) already invoiced. Invoices record a number of workers, not which workers.`}</p>
      </Section>
      <Section title="Invoices" className="mt-4">
        <DataTable rows={x.invoices} empty="No invoices yet." columns={[
          { key: 'code', label: 'Invoice', render: (i) => <b className={i.cancelledAt ? 'text-muted line-through' : ''}>{i.code}</b> },
          { key: 'date', label: 'Date', render: (i) => fmtDate(i.date) },
          { key: 'invoiceNo', label: 'Invoice no.', render: (i) => i.invoiceNo || '—' },
          { key: 'workers', label: 'Basis', render: (i) => (x.basis === 'order' ? 'Per order' : `${i.workers} worker(s)`) },
          { key: 'amount', label: 'Amount', align: 'right', render: (i) => sfMoney(cur, i.amount) },
          { key: 'received', label: 'Received', align: 'right', render: (i) => sfMoney(cur, i.received) },
          { key: 'outstanding', label: 'Outstanding', align: 'right', render: (i) => sfMoney(cur, i.outstanding) },
          { key: 'state', label: 'Status', render: (i) => <><InvoiceState state={i.state} />{i.cancelledAt && <div className="mt-1 max-w-[16rem] text-xs text-muted">{fmtDateTime(i.cancelledAt)}{i.cancelledBy ? ` by ${i.cancelledBy}` : ''} · {i.cancelReason}</div>}</> },
          { key: 'note', label: 'Remarks', hideMobile: true, render: (i) => i.note || '—' },
          { key: 'act', label: '', render: (i) => <InvoiceActions inv={i} archived={archived} onReceipt={() => setReceipt(i)} onCancel={() => setCancelling(i)} /> },
        ]} />
      </Section>
      <Section title="Receipts" className="mt-4">
        <DataTable rows={x.receipts} empty="No receipts yet." columns={[
          { key: 'receiptNo', label: 'Receipt', render: (p) => <b>{p.receiptNo || '—'}</b> }, { key: 'date', label: 'Date', render: (p) => fmtDate(p.date) },
          { key: 'invoiceCode', label: 'Invoice' }, { key: 'amount', label: 'Amount', align: 'right', render: (p) => sfMoney(p.currency, p.amount) },
          { key: 'account', label: 'Account' }, { key: 'reference', label: 'Reference', render: (p) => p.reference || '—' }, { key: 'note', label: 'Remarks', hideMobile: true, render: (p) => p.note || '—' },
        ]} />
      </Section>
      {edit && <TermForm term={x} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); done('Agreement saved'); }} />}
      {invoicing && <InvoiceForm term={x} onClose={() => setInvoicing(false)} onSaved={(i) => done(`Invoice ${i.code} created`)} />}
      {receipt && <ReceiptForm invoice={receipt} currency={cur} onClose={() => setReceipt(null)} onSaved={(p) => done(`Receipt ${p.receiptNo} recorded`)} />}
      {cancelling && <CancelInvoiceDialog invoice={cancelling} currency={cur} onClose={() => setCancelling(null)} onDone={() => done()} />}
      {archiving && <ArchiveDialog kind="service-charge agreement" name={name} onClose={() => setArchiving(false)}
        onArchive={async (reason) => { await api.post(`/service-fees/terms/${x.id}/archive`, { reason }); setArchiving(false); done('Agreement archived'); }} />}
    </>
  );
}
