import { useState } from 'react';
import { Badge, Button, ErrorBox, Input, Modal, Select, Textarea, todayQatar, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, clean, searchCompanies } from './common';

/** Blue-Collar service charges — shared forms and helpers (Agreements / Invoices / Receipts and the agreement page). */
let metaCache = null;
export const useServiceMeta = () => useLoad(() => (metaCache ??= api.get('/service-fees/meta').catch((e) => { metaCache = null; throw e; })), []);
/** Same format as the Next.js page: "USD 1,234.50". Currencies are never converted. */
export const sfMoney = (cur, n) => `${cur} ${Number(n ?? 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const STATE_TONE = { Paid: 'green', Partial: 'blue', Unpaid: 'amber', Cancelled: 'gray' };
export const InvoiceState = ({ state }) => <Badge tone={STATE_TONE[state] || 'gray'}>{state}</Badge>;
export const TermStatus = ({ term }) => (term.archivedAt ? <Badge tone="red">Archived</Badge> : term.enabled ? <Badge tone="green">Active</Badge> : <Badge>Not enabled</Badge>);
export const termLabel = (t) => `${t.client?.name ?? ''} · ${t.basisLabel ?? t.basis} · ${sfMoney(t.currency, t.amount)}`;
const YN = [['Yes', 'Yes'], ['No', 'No']];

/** Create / edit an agreement (Next.js serviceTerms form: client, optional order, enabled, currency, basis, charge, trigger, taxable, notes). */
export function TermForm({ term, onClose, onSaved }) {
  const meta = useServiceMeta(); const m = meta.data;
  const [client, setClient] = useState(term ? { id: term.client.id, label: term.client.name } : null);
  const [v, setV] = useState({
    orderId: term?.orderId ?? '', enabled: term ? (term.enabled ? 'Yes' : 'No') : 'No', currency: term?.currency ?? 'USD', basis: term?.basis ?? 'worker',
    amount: term ? Number(term.amount) : '', trigger: term?.trigger ?? 'Verified arrival', taxable: term ? (term.taxable ? 'Yes' : 'No') : 'No', notes: term?.notes ?? '',
  });
  const orders = useLoad(() => (client ? api.get(`/orders?clientId=${client.id}&pageSize=200`).then((r) => r.items) : Promise.resolve([])), [client?.id]);
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const f = err?.fields || {};
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { ...clean(v), clientId: client?.id ?? '', orderId: v.orderId || '', notes: v.notes, enabled: v.enabled === 'Yes', taxable: v.taxable === 'Yes' };
    try { onSaved(term ? await api.put(`/service-fees/terms/${term.id}`, body) : await api.post('/service-fees/terms', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={term ? 'Edit service-charge agreement' : 'New service-charge agreement'} wide
      footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <ErrorBox error={meta.error} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Lookup label="Client (Blue-Collar)" required value={client} onChange={(c) => { setClient(c); setV((s) => ({ ...s, orderId: '' })); }} search={searchCompanies} error={f.clientId} />
        <Select label="Order (optional — blank = all orders of the client)" placeholder={client ? 'All orders' : 'Choose the client first'} disabled={!client}
          options={(orders.data || []).map((o) => [o.id, `${o.code} · ${o.qty} × ${o.trade} · ${o.status}`])} value={v.orderId} onChange={set('orderId')} error={f.orderId} />
        <Select label="Client pays a service charge?" required options={YN} value={v.enabled} onChange={set('enabled')} hint="No charge unless the signed agreement enables it." error={f.enabled} />
        <Select label="Currency" required options={m?.currencies || ['USD', 'QAR']} value={v.currency} onChange={set('currency')} error={f.currency} />
        <Select label="Charge basis" required options={Object.entries(m?.basis || { worker: 'Per deployed worker', order: 'Fixed per order' })} value={v.basis} onChange={set('basis')} error={f.basis} />
        <Input label="Negotiated charge" required type="number" min="0" step="0.01" value={v.amount} onChange={set('amount')} error={f.amount} />
        <Select label="Invoice trigger" required options={m?.triggers || []} value={v.trigger} onChange={set('trigger')} error={f.trigger}
          hint={m?.triggerStages?.[v.trigger] ? `Counts candidates at: ${m.triggerStages[v.trigger].join(', ')}` : 'No candidate gate: counts the ordered quantity.'} />
        <Select label="Taxable?" required options={YN} value={v.taxable} onChange={set('taxable')} hint="Taxes are only flagged, not calculated." error={f.taxable} />
        <Input label="Agreement reference / notes" className="sm:col-span-2" maxLength={200} value={v.notes} onChange={set('notes')} error={f.notes} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Create an invoice for an agreement (Next.js serviceInvoices form). `term` comes from the list / detail (with allowed figures). */
export function InvoiceForm({ term, onClose, onSaved }) {
  const perWorker = term.basis === 'worker';
  const [v, setV] = useState({ workers: perWorker ? term.allowed : 1, invoiceNo: '', date: todayQatar(), note: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const f = err?.fields || {};
  const amount = Number(term.amount) * (perWorker ? Math.max(0, Number(v.workers) || 0) : 1);
  const save = async () => {
    setBusy(true); setErr(null);
    try { onSaved(await api.post('/service-fees/invoices', { termId: term.id, ...clean(v), ...(perWorker ? {} : { workers: 1 }) })); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Create service-charge invoice" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Create invoice</Button></>}>
      <p className="mb-3 text-sm text-ink-2"><b>{term.client?.name}</b> · {term.basisLabel} · {sfMoney(term.currency, term.amount)} · trigger “{term.trigger}”</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {perWorker
          ? <Input label="Workers invoiced" required type="number" min="1" max={term.allowed} value={v.workers} onChange={set('workers')} error={f.workers} hint={`At most ${term.allowed}: workers who reached the trigger and are not yet invoiced.`} />
          : <div className="text-sm text-muted sm:col-span-2">Fixed per-order charge — invoiced once (assumption — confirm with the client).</div>}
        <Input label="Invoice number" maxLength={40} value={v.invoiceNo} onChange={set('invoiceNo')} error={f.invoiceNo} />
        <Input label="Invoice date" required type="date" value={v.date} onChange={set('date')} error={f.date} />
        <Input label="Remarks" maxLength={200} value={v.note} onChange={set('note')} error={f.note} />
      </div>
      <div className="mt-3 rounded-xl bg-surface-2 px-3 py-2 text-sm">Invoice amount: <b>{sfMoney(term.currency, amount)}</b></div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Record money received against an invoice (Next.js servicePayments form). Amount ≤ outstanding; an RC- receipt number is issued. */
export function ReceiptForm({ invoice, currency, onClose, onSaved }) {
  const meta = useServiceMeta();
  const [v, setV] = useState({ date: todayQatar(), amount: invoice.outstanding, account: meta.data?.defaultAccount || 'Other bank', reference: '', note: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const f = err?.fields || {};
  const save = async () => {
    setBusy(true); setErr(null);
    try { onSaved(await api.post(`/service-fees/invoices/${invoice.id}/receipts`, clean(v))); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Receipt — ${invoice.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save receipt</Button></>}>
      <p className="mb-3 text-sm text-ink-2">Outstanding: <b>{sfMoney(currency, invoice.outstanding)}</b>. A receipt number is issued automatically.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Date received" required type="date" value={v.date} onChange={set('date')} error={f.date} />
        <Input label={`Amount (${currency})`} required type="number" min="0.01" step="0.01" max={invoice.outstanding} value={v.amount} onChange={set('amount')} error={f.amount} />
        <Select label="Account" required options={meta.data?.accounts || ['Cash', 'QIIB', 'Other bank']} value={v.account} onChange={set('account')} error={f.account} />
        <Input label="Reference" maxLength={200} value={v.reference} onChange={set('reference')} error={f.reference} />
        <Input label="Remarks" className="sm:col-span-2" maxLength={200} value={v.note} onChange={set('note')} error={f.note} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Cancel an invoice with a reason (only while it has no receipts). It stays visible, labelled "Cancelled". */
export function CancelInvoiceDialog({ invoice, currency, onClose, onDone }) {
  const toast = useToast();
  const [reason, setReason] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!window.confirm(`Cancel invoice ${invoice.code} (${sfMoney(currency, invoice.amount)})? It stays on record as “Cancelled” and no longer counts as invoiced.`)) return;
    setBusy(true); setErr(null);
    try { await api.post(`/service-fees/invoices/${invoice.id}/cancel`, { reason: reason.trim() }); toast(`${invoice.code} cancelled`); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Cancel invoice ${invoice.code}`} footer={<><Button safe variant="secondary" onClick={onClose}>Keep invoice</Button><Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={go}>Cancel invoice</Button></>}>
      <p className="mb-3 text-sm">Only invoices without receipts can be cancelled. The invoice is kept with its reason; the workers it covered become invoiceable again.</p>
      <Textarea label="Reason" required maxLength={190} value={reason} onChange={(e) => setReason(e.target.value)} error={err?.fields?.reason} />
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** "+ Receipt" while money is outstanding; "Cancel" only without receipts (receipts are never deleted). */
export function InvoiceActions({ inv, archived, onReceipt, onCancel }) {
  if (inv.cancelledAt || archived || inv.term?.archivedAt) return null;
  const receipts = inv.receiptCount ?? inv.payments?.length ?? 0;
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {inv.outstanding > 0 && <Button size="sm" onClick={onReceipt}>+ Receipt</Button>}
      {receipts === 0 && <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button>}
    </div>
  );
}
