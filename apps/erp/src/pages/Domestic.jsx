import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Loading, PageHeader, Pager, Select, Stat, Tabs, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, money } from '../components/common';
import { CaseForm, GuaranteeBadge, Notice, PaymentForm, RefundCalc, RefundForm, RefundRuleNotice, RefundTable, StatusBadge, WorkflowStrip, useDomesticMeta, useFinance } from '../components/DomesticForms';

/** Domestic Workers — individual sponsor cases (Next.js /domestic, /domestic/warranty, /domestic/payments). */
export default function Domestic() {
  const fin = useFinance(); const meta = useDomesticMeta();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'cases';
  const summary = useLoad(() => api.get('/domestic/summary'), []);
  useRealtime(['domestic:changed'], summary.reload);
  const tabs = [['cases', 'Sponsor cases'], ['guarantees', 'Guarantees'], ...(fin ? [['payments', 'Sponsor payments'], ['refunds', 'Refund claims']] : [])];
  const s = summary.data;
  return (
    <>
      <PageHeader title="Domestic Workers" subtitle="Individual Qatari and eligible resident sponsors (not corporate customers)" />
      <ErrorBox error={summary.error} />
      {s && <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Enquiries" value={s.enquiries} hint="Cases at “Customer Enquiry”" />
        <Stat label="Workers shared" value={s.profilesShared} hint="Profiles stage or later" tone="blue" />
        <Stat label="Visa cases" value={s.visaCases} hint="Visa & Travel" tone="gold" />
        <Stat label="Handovers" value={s.handovers} hint="Arrival / guarantee" tone="green" />
        <Stat label="Guarantees expiring" value={s.guarantees.expiringSoon} hint={`Within ${meta.data?.alertDays ?? 30} days`} tone="amber" onClick={() => setSp({ tab: 'guarantees', state: 'Expiring soon' })} />
        {s.finance && <>
          <Stat label="Balance due" value={money(s.finance.balanceDue)} hint="Not counted as earned revenue" tone="red" onClick={() => setSp({ tab: 'payments' })} />
          <Stat label="Received" value={money(s.finance.received)} hint={`of ${money(s.finance.agreedFees)} agreed`} tone="teal" />
          <Stat label="Refund decisions pending" value={s.finance.pendingRefunds} hint="Managing Director" tone="amber" onClick={() => setSp({ tab: 'refunds', status: 'Pending review' })} />
        </>}
      </div>}
      {meta.data && <Section title="Domestic worker workflow" className="mb-4"><WorkflowStrip statuses={meta.data.statuses} /></Section>}
      <Tabs tabs={tabs} value={tab} onChange={(t) => setSp({ tab: t })} />
      {meta.error && <ErrorBox error={meta.error} />}
      {!meta.data ? (meta.error ? null : <Loading />) : (
        <>
          {tab === 'cases' && <Cases meta={meta.data} fin={fin} />}
          {tab === 'guarantees' && <Guarantees key={sp.get('state') || ''} meta={meta.data} fin={fin} initialState={sp.get('state') || ''} />}
          {tab === 'payments' && fin && <Payments meta={meta.data} />}
          {tab === 'refunds' && fin && <Refunds key={sp.get('status') || ''} meta={meta.data} initialStatus={sp.get('status') || ''} />}
        </>
      )}
    </>
  );
}

function Cases({ meta, fin }) {
  const nav = useNavigate(); const toast = useToast();
  const [q, setQ] = useState({ q: '', status: '', category: '', sponsorType: '', origin: '', archived: '', sort: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/domestic?${qs}`), [qs]);
  useRealtime(['domestic:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  const upd = (k) => (e) => setQ({ ...q, [k]: e.target.type === 'checkbox' ? (e.target.checked ? '1' : '') : e.target.value, page: 1 });
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button onClick={() => setAdding(true)}>+ New sponsor case</Button>
        <Button safe variant="secondary" onClick={() => api.download(`/domestic?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button>
      </div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Input label="Search" className="sm:col-span-2" placeholder="Case, sponsor, mobile, worker…" value={q.q} onChange={upd('q')} />
        <Select label="Status" placeholder="Any" options={meta.statuses} value={q.status} onChange={upd('status')} />
        <Select label="Category" placeholder="Any" options={meta.categories} value={q.category} onChange={upd('category')} />
        <Select label="Sponsor type" placeholder="Any" options={meta.sponsorTypes} value={q.sponsorType} onChange={upd('sponsorType')} />
        <Select label="Sort by" placeholder="Newest first" options={[['code', 'Case code'], ['customer', 'Sponsor name'], ['status', 'Status'], ['handover', 'Handover date']]} value={q.sort} onChange={upd('sort')} />
        <div className="sm:col-span-2 lg:col-span-6"><Checkbox label="Show archived cases only" checked={q.archived === '1'} onChange={upd('archived')} /></div>
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(c) => nav(`/domestic/${c.id}`)} empty={q.archived ? 'No archived sponsor cases' : 'No sponsor cases yet.'} columns={[
          { key: 'code', label: 'Case', render: (c) => <b className="text-primary">{c.code}</b> },
          { key: 'customer', label: 'Sponsor', render: (c) => <><b>{c.customer || '—'}</b><div className="text-xs text-muted">{c.sponsorType} · {c.mobile || 'no mobile'}</div></> },
          { key: 'qid', label: 'QID', hideMobile: true, render: (c) => c.qidMasked },
          { key: 'category', label: 'Category', render: (c) => c.category || '—' },
          { key: 'origin', label: 'Nationality' },
          { key: 'worker', label: 'Worker', hideMobile: true, render: (c) => c.workerName || '—' },
          { key: 'status', label: 'Status', render: (c) => <StatusBadge status={c.status} statuses={meta.statuses} /> },
          { key: 'guarantee', label: 'Handover / guarantee', render: (c) => (c.handoverDate ? <>{fmtDate(c.handoverDate)}<div className="text-xs text-muted">{c.guarantee.state}{c.guarantee.daysLeft != null && c.guarantee.daysLeft >= 0 ? ` · ${c.guarantee.daysLeft} d left` : ''}</div></> : '—') },
          ...(fin ? [{ key: 'balance', label: 'Balance due', align: 'right', render: (c) => (c.balance ? money(c.balance.balance) : <span className="text-xs text-muted">no fee agreement</span>) }] : []),
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      <div className="mt-4"><Notice>Sponsors are individuals — there are no company, CR or purchase-order fields. The QID is stored encrypted and shown masked. Fees, payment timing, guarantees and refunds must be validated against current Qatar law and the signed contract. {fin ? '' : 'Fee and payment details are visible to finance users only.'}</Notice></div>
      {adding && <CaseForm meta={meta} onClose={() => setAdding(false)} onSaved={(c) => { setAdding(false); toast(`Sponsor case ${c.code} opened`); nav(`/domestic/${c.id}`); }} />}
    </>
  );
}

function Guarantees({ meta, fin, initialState }) {
  const nav = useNavigate(); const toast = useToast();
  const [q, setQ] = useState({ q: '', state: initialState });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/domestic/guarantees?${qs}`), [qs]);
  useRealtime(['domestic:changed'], rows.reload);
  return (
    <>
      <div className="mb-3 flex justify-end"><Button safe variant="secondary" onClick={() => api.download(`/domestic/guarantees?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" className="sm:col-span-2" placeholder="Case, sponsor or worker" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value })} />
        <Select label="State" placeholder="Any" options={['Active', 'Expiring soon', 'Expired']} value={q.state} onChange={(e) => setQ({ ...q, state: e.target.value })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(c) => nav(`/domestic/${c.id}`)} empty="No handover dates recorded yet — add a handover date on the sponsor case to start its nine-month window." columns={[
          { key: 'code', label: 'Case', render: (c) => <b className="text-primary">{c.code}</b> },
          { key: 'customer', label: 'Sponsor', render: (c) => c.customer || '—' },
          { key: 'workerName', label: 'Worker', hideMobile: true, render: (c) => c.workerName || '—' },
          { key: 'handover', label: 'Handover', render: (c) => fmtDate(c.guarantee.start) },
          { key: 'end', label: 'Guarantee ends', render: (c) => fmtDate(c.guarantee.end) },
          { key: 'days', label: 'Days left', align: 'right', render: (c) => c.guarantee.daysLeft ?? '—' },
          { key: 'state', label: 'State', render: (c) => <GuaranteeBadge state={c.guarantee.state} /> },
        ]} />
      )}
      <div className="mt-4"><Notice>The guarantee runs {meta.guaranteeMonths} months from the <b>handover</b> date (assumption V8-Q3, not yet confirmed by the client); “Expiring soon” = within {meta.alertDays} days. {fin ? 'Refund claims are under “Refund claims”.' : 'Refund claims and fee amounts are visible to finance users only.'}</Notice></div>
    </>
  );
}

function Payments({ meta }) {
  const nav = useNavigate(); const toast = useToast();
  const [b, setB] = useState({ q: '', state: '' });
  const bqs = new URLSearchParams(Object.entries(b).filter(([, v]) => v)).toString();
  const balances = useLoad(() => api.get(`/domestic/balances?${bqs}`), [bqs]);
  const [l, setL] = useState({ q: '', direction: '', page: 1 });
  const lqs = new URLSearchParams(Object.entries(l).filter(([, v]) => v)).toString();
  const ledger = useLoad(() => api.get(`/domestic/payments?${lqs}`), [lqs]);
  useRealtime(['domestic:changed'], () => { balances.reload(); ledger.reload(); });
  const [pay, setPay] = useState(null);
  const t = balances.data?.totals;
  return (
    <>
      {t && <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Agreed fees" value={money(t.fee)} hint="Cases with a fee agreement" />
        <Stat label="Received" value={money(t.received)} hint="Receipts issued" tone="green" />
        <Stat label="Balance due" value={money(t.balance)} hint="Not counted as earned revenue" tone="red" />
      </div>}
      <Section title="Sponsor accounts" actions={<Button safe size="sm" variant="secondary" onClick={() => api.download(`/domestic/balances?${bqs}&format=csv`).catch(toast.error)}>Export CSV</Button>}>
        <div className="mb-3 grid gap-3 sm:grid-cols-3">
          <Input label="Search" className="sm:col-span-2" placeholder="Case or sponsor" value={b.q} onChange={(e) => setB({ ...b, q: e.target.value })} />
          <Select label="Status" placeholder="Any" options={['Balance due', 'Settled', 'No fee agreement']} value={b.state} onChange={(e) => setB({ ...b, state: e.target.value })} />
        </div>
        <ErrorBox error={balances.error} />
        {balances.loading && !balances.data ? <Loading /> : <DataTable rows={balances.data?.items || []} onRowClick={(c) => nav(`/domestic/${c.id}?tab=payments`)} empty="No sponsor cases yet." columns={[
          { key: 'code', label: 'Case', render: (c) => <b className="text-primary">{c.code}</b> },
          { key: 'customer', label: 'Sponsor', render: (c) => c.customer || '—' },
          { key: 'agreedFee', label: 'Agreed fee', align: 'right', render: (c) => money(c.agreedFee) },
          { key: 'received', label: 'Received', align: 'right', render: (c) => money(c.received) },
          { key: 'balance', label: 'Balance due', align: 'right', render: (c) => money(c.balance) },
          { key: 'state', label: 'Status', render: (c) => c.state },
          { key: 'pay', label: '', render: (c) => <Button size="sm" variant="secondary" onClick={(e) => { e.stopPropagation(); setPay(c); }}>+ Payment</Button> },
        ]} />}
      </Section>
      <Section title="Receipt & payment ledger" className="mt-4" actions={<Button safe size="sm" variant="secondary" onClick={() => api.download(`/domestic/payments?${lqs}&format=csv`).catch(toast.error)}>Export CSV</Button>}>
        <div className="mb-3 grid gap-3 sm:grid-cols-3">
          <Input label="Search" className="sm:col-span-2" placeholder="Receipt, reference, case or sponsor" value={l.q} onChange={(e) => setL({ ...l, q: e.target.value, page: 1 })} />
          <Select label="Direction" placeholder="Any" options={['Incoming', 'Outgoing']} value={l.direction} onChange={(e) => setL({ ...l, direction: e.target.value, page: 1 })} />
        </div>
        <ErrorBox error={ledger.error} />
        {ledger.loading && !ledger.data ? <Loading /> : <DataTable rows={ledger.data?.items || []} onRowClick={(p) => nav(`/domestic/${p.domesticCase.id}?tab=payments`)} empty="No payments recorded yet." columns={[
          { key: 'date', label: 'Date', render: (p) => fmtDate(p.date) },
          { key: 'receiptNo', label: 'Receipt', render: (p) => p.receiptNo || '—' },
          { key: 'case', label: 'Case', render: (p) => `${p.domesticCase.code} · ${p.domesticCase.customer}` },
          { key: 'category', label: 'Type' },
          { key: 'in', label: 'Received', align: 'right', render: (p) => (p.direction === 'Incoming' ? money(p.amount) : '—') },
          { key: 'out', label: 'Refund paid', align: 'right', render: (p) => (p.direction === 'Outgoing' ? money(p.amount) : '—') },
          { key: 'account', label: 'Account', hideMobile: true },
          { key: 'reference', label: 'Reference', hideMobile: true, render: (p) => p.reference || '—' },
        ]} />}
        <Pager page={ledger.data?.page} pages={ledger.data?.pages} total={ledger.data?.total} onPage={(page) => setL({ ...l, page })} />
      </Section>
      <div className="mt-4"><Notice>Advances are tracked as received money, not earned revenue. A receipt number (RC-…) is issued automatically for every incoming payment. Amounts must respect applicable Ministry price caps and the approved contract. A refund is only ever recorded here as “Refund paid” <b>after</b> the Managing Director has approved the claim — the system never pays anything by itself. Payments cannot be deleted; correct them on the sponsor case.</Notice></div>
      {pay && <PaymentForm caseRow={pay} meta={meta} onClose={() => setPay(null)} onSaved={(p) => { setPay(null); toast(p.receiptNo ? `Payment recorded — receipt ${p.receiptNo}` : 'Payment recorded'); balances.reload(); ledger.reload(); }} />}
    </>
  );
}

function Refunds({ meta, initialStatus }) {
  const toast = useToast();
  const [q, setQ] = useState({ q: '', status: initialStatus });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/domestic/refunds?${qs}`), [qs]);
  useRealtime(['domestic:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button onClick={() => setAdding(true)}>+ Refund claim</Button>
        <Button safe variant="secondary" onClick={() => api.download(`/domestic/refunds?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button>
      </div>
      <div className="mb-4"><RefundRuleNotice rule={meta.refundRule} /></div>
      <Section title="Refund estimate (calculator)" className="mb-4"><RefundCalc meta={meta} /></Section>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" className="sm:col-span-2" placeholder="Claim, case or sponsor" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value })} />
        <Select label="Status" placeholder="Any" options={meta.refundStatuses || []} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : <RefundTable items={rows.data?.items || []} canDecide={!!rows.data?.canDecide} meta={meta} onChanged={rows.reload} />}
      {adding && <RefundForm meta={meta} onClose={() => setAdding(false)} onSaved={(x) => { setAdding(false); toast(`Refund claim ${x.code} recorded — waiting for the Managing Director`); rows.reload(); }} />}
    </>
  );
}
