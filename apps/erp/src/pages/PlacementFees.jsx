import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Card, CardBody, DataTable, Empty, ErrorBox, Input, Loading, PageHeader, Pager, Select, Stat, fmtDate, fmtMoney, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup } from '../components/common';
import { FeeCalculator, FeeStatus, ReceiptForm, companyLabel, searchCorporateCompanies, useCorpMeta } from '../components/CorporateForms';

/** Placement fees & collections (Next.js /corporate/fees) — finance users only (erp.finance; enforced by the API too). */
export default function PlacementFees() {
  const { can } = useAuth();
  if (!can('erp.finance')) return <><PageHeader title="Placement fees" /><Card><Empty title="Finance only">Placement fees and receipts are visible to the Managing Director, Admin Manager and recruitment administrators only.</Empty></Card></>;
  return <FeesList />;
}

function FeesList() {
  const nav = useNavigate(); const toast = useToast(); const meta = useCorpMeta();
  const [q, setQ] = useState({ q: '', status: '', page: 1 }); const [co, setCo] = useState(null);
  const qs = new URLSearchParams(Object.entries({ ...q, clientId: co?.id || '' }).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/corporate/fees?${qs}`), [qs]);
  useRealtime(['corporate:fee:changed', 'corporate:placement:changed'], rows.reload);
  const [receipt, setReceipt] = useState(null);
  const t = rows.data?.totals;
  return (
    <>
      <PageHeader title="Placement fees" subtitle="Half or one month of basic salary (or a custom fee), due 1 or 3 months after confirmed joining. Management only."
        actions={<Button safe variant="secondary" onClick={() => api.download(`/corporate/fees?${qs}&format=csv`, 'placement-fees.csv').catch(toast.error)}>Export CSV</Button>} />
      {t && <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Accrued" value={fmtMoney(t.accrued)} hint="Joined — fee earned" />
        <Stat label="Invoiced" value={fmtMoney(t.invoiced)} hint="Invoice date entered" tone="blue" />
        <Stat label="Collected" value={fmtMoney(t.collected)} hint="Cash actually received" tone="green" />
        <Stat label="Outstanding" value={fmtMoney(t.outstanding)} hint="Accrued − collected" tone="amber" />
        <Stat label="Overdue" value={fmtMoney(t.overdue)} hint="Outstanding past the due date" tone="red" />
      </div>}
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3">
        <Input label="Search" placeholder="Placement, candidate, company or invoice" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Lookup label="Company" value={co} onChange={(v) => { setCo(v); setQ({ ...q, page: 1 }); }} search={searchCorporateCompanies} render={companyLabel} placeholder="Any company" />
        <Select label="Status" placeholder="Any" options={meta.data?.feeStatuses || []} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })} />
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(f) => nav(`/corporate/placements/${f.placement.id}`)} empty="No placement fees yet — open a placement and use “Set fee”." columns={[
          { key: 'code', label: 'Placement', render: (f) => <b className="text-primary">{f.placement.code}</b> },
          { key: 'candidate', label: 'Candidate', render: (f) => f.placement.candidateName },
          { key: 'company', label: 'Company', render: (f) => f.placement.vacancy.client.name },
          { key: 'joining', label: 'Confirmed joining', render: (f) => fmtDate(f.placement.joiningDate) },
          { key: 'fee', label: 'Fee', align: 'right', render: (f) => `${fmtMoney(f.feeAmount)}${Number(f.creditNote) ? ` − ${fmtMoney(f.creditNote)} credit` : ''}` },
          { key: 'due', label: 'Due date', render: (f) => (f.summary.due ? fmtDate(f.summary.due) : '—') },
          { key: 'invoice', label: 'Invoice', hideMobile: true, render: (f) => (f.invoiceNo ? `${f.invoiceNo} (${f.invoiceDate ? fmtDate(f.invoiceDate) : 'no date'})` : '—') },
          { key: 'collected', label: 'Collected', align: 'right', render: (f) => fmtMoney(f.summary.collected) },
          { key: 'outstanding', label: 'Outstanding', align: 'right', render: (f) => fmtMoney(f.summary.outstanding) },
          { key: 'status', label: 'Status', render: (f) => <FeeStatus status={f.summary.status} /> },
          { key: 'act', label: '', render: (f) => (f.placement.joiningDate && f.summary.outstanding > 0 && !f.placement.archivedAt
            ? <Button size="sm" onClick={(e) => { e.stopPropagation(); setReceipt(f); }}>+ Receipt</Button> : null) },
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      <FeeCalculator />
      <p className="mt-4 rounded-2xl border border-line bg-surface-2 px-4 py-3 text-sm text-ink-2">
        Four things are kept apart: <b>accrued</b> (candidate has joined), <b>invoiced</b> (an invoice date is entered), <b>due date</b> (confirmed joining + {(meta.data?.feeDueMonths || [1, 3]).join(' or ')} calendar months) and <b>collected</b> (a receipt is recorded). A due date never counts as cash received. The signed agreement decides the real trigger — note any exception on the fee. VAT/taxes and replacement terms are not calculated here.
      </p>
      {receipt && <ReceiptForm fee={receipt} code={receipt.placement.code} outstanding={receipt.summary.outstanding} onClose={() => setReceipt(null)} onSaved={(r) => { setReceipt(null); toast(`Receipt ${r.receiptNo} recorded`); rows.reload(); }} />}
    </>
  );
}
