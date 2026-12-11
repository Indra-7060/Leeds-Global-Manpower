import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Badge, Button, DL, DataTable, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Select, Stat, Tabs, fmtDate, fmtDateTime, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, money } from '../components/common';
import { CaseForm, FeeAgreementForm, GuaranteeBadge, Notice, PaymentForm, RefundForm, RefundRuleNotice, RefundTable, StatusBadge, WorkflowStrip, useDomesticMeta } from '../components/DomesticForms';

/** One sponsor case: overview, guarantee window, money (finance only), refund claims, documents, history. */
export default function DomesticDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can, moneyOpen } = useAuth();
  const fin = moneyOpen('domestic_payments'); const admin = can('erp.admin');
  const [sp, setSp] = useSearchParams(); const tab = sp.get('tab') || 'overview';
  const c = useLoad(() => api.get(`/domestic/${id}`), [id]);
  const meta = useDomesticMeta();
  useRealtime(['domestic:changed'], c.reload);
  const [edit, setEdit] = useState(false); const [archiving, setArchiving] = useState(false); const [busy, setBusy] = useState(false);
  if (c.error) return <><Link to="/domestic" className="mb-2 inline-block text-sm font-semibold text-primary">← Domestic workers</Link><ErrorBox error={c.error} /></>;
  if (!c.data || !meta.data) return meta.error ? <ErrorBox error={meta.error} /> : <Loading />;
  const x = c.data; const m = meta.data;
  const archived = !!x.archivedAt;

  const advance = async () => {
    if (!window.confirm(`Move ${x.code} from “${x.status}” to “${x.nextStatus}”?`)) return;
    setBusy(true);
    try { const u = await api.post(`/domestic/${x.id}/advance`); toast(`${x.code}: ${x.status} → ${u.status}`); c.reload(); } catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const blocked = x.links.contracts + x.links.warrantyCases + x.links.documents > 0 || x.links.money;
  const del = async () => {
    if (!window.confirm(`Delete sponsor case ${x.code}? This cannot be undone. The history entries are kept.`)) return;
    try { await api.del(`/domestic/${x.id}`); toast(`Sponsor case ${x.code} deleted`); nav('/domestic'); } catch (e) { toast.error(e); }
  };
  const tabs = [['overview', 'Overview'], ['guarantee', 'Guarantee'], ...(fin ? [['payments', 'Fee & payments', x.payments?.length], ['refunds', 'Refund claims', x.refunds?.length]] : []), ['documents', 'Documents', x.documents.filter((d) => d.isCurrent).length], ['history', 'History']];

  return (
    <>
      <PageHeader back={<Link to="/domestic" className="mb-1 inline-block text-sm font-semibold text-primary">← Domestic workers</Link>}
        title={`${x.code} · ${x.customer || '(no name)'}`} subtitle={[x.sponsorType, x.category, x.origin].filter(Boolean).join(' · ')}
        actions={<>
          {!archived && x.nextStatus && <Button loading={busy} onClick={advance}>Next step: {x.nextStatus}</Button>}
          <Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>
          {!archived && admin && <Button variant="ghost" onClick={() => setArchiving(true)}>Archive</Button>}
          {admin && <Button variant="ghost" className="text-bad" disabled={blocked} title={blocked ? 'Linked fee agreement, payments, refund claims, contracts, documents or warranty cases – archive instead' : undefined} onClick={del}>Delete</Button>}
        </>} />
      <ArchivedBanner record={{ ...x, name: x.code }} canRestore={admin} onRestore={() => api.post(`/domestic/${x.id}/restore`).then(() => { toast('Sponsor case restored'); c.reload(); }).catch(toast.error)} />
      <Section className="mb-4"><div className="mb-2 flex flex-wrap items-center gap-2"><StatusBadge status={x.status} statuses={m.statuses} />{x.handoverDate && <GuaranteeBadge state={x.guarantee.state} />}</div><WorkflowStrip statuses={m.statuses} current={x.status} /></Section>
      <Tabs tabs={tabs} value={tab} onChange={(t) => setSp(t === 'overview' ? {} : { tab: t })} />

      {tab === 'overview' && <div className="grid gap-4 lg:grid-cols-3">
        <Section title="Sponsor" className="lg:col-span-2">
          <DL items={[['Sponsor full name', x.customer], ['Sponsor type', x.sponsorType], ['QID / sponsor reference', x.qidMasked], ['Mobile', x.mobile], ['Address', x.address], ['Next action', x.nextAction]]} />
        </Section>
        <Section title="Worker">
          <DL items={[['Worker category', x.category], ['Worker nationality', x.origin], ['Worker name', x.workerName], ['Worker passport', x.workerPassport], ['Arrival date', fmtDate(x.arrivalDate)], ['Handover date', fmtDate(x.handoverDate)], ['Handover evidence / note', x.handoverNote]]} />
        </Section>
        <Section title="Notes" className="lg:col-span-2"><p className="whitespace-pre-wrap text-sm">{x.notes || <span className="text-muted">No notes.</span>}</p></Section>
        <Section title="Record">
          <DL items={[['Opened', fmtDateTime(x.createdAt)], ['Opened by', x.createdBy], ['Last change', x.updatedAt ? fmtDateTime(x.updatedAt) : ''], ['Linked contracts', x.links.contracts], ['Warranty cases', x.warrantyCases.length ? x.warrantyCases.map((w) => `${w.code} (${w.status})`).join(', ') : '']]} />
          {!fin && <p className="mt-3 text-xs text-muted">Fee and payment details are visible to finance users only.</p>}
        </Section>
      </div>}

      {tab === 'guarantee' && <Section title="Nine-month guarantee">
        {x.handoverDate ? <div className="grid gap-3 sm:grid-cols-4">
          <Stat label="Handover" value={fmtDate(x.guarantee.start)} />
          <Stat label="Guarantee ends" value={fmtDate(x.guarantee.end)} tone="gold" />
          <Stat label="Days left" value={x.guarantee.daysLeft ?? '—'} tone={x.guarantee.state === 'Active' ? 'green' : x.guarantee.state === 'Expired' ? 'red' : 'amber'} />
          <Stat label="State" value={<GuaranteeBadge state={x.guarantee.state} />} tone="blue" />
        </div> : <Empty title="No handover date">Add a handover date on the sponsor case to start its nine-month window.</Empty>}
        <div className="mt-4"><Notice>The guarantee runs {m.guaranteeMonths} months from the <b>handover</b> date (assumption V8-Q3 — V4 counted from the deployment date; to be confirmed by the client). “Expiring soon” = within {m.alertDays} days.</Notice></div>
      </Section>}

      {tab === 'payments' && fin && <MoneyTab x={x} meta={m} archived={archived} onChanged={c.reload} />}
      {tab === 'refunds' && fin && <RefundsTab x={x} meta={m} archived={archived} onChanged={c.reload} />}
      {tab === 'documents' && <DocumentsTab x={x} meta={m} archived={archived} onChanged={c.reload} />}
      {tab === 'history' && <HistoryTab id={x.id} />}

      {edit && <CaseForm item={x} meta={m} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); toast('Sponsor case saved'); c.reload(); }} />}
      {archiving && <ArchiveDialog kind="sponsor case" name={x.code} onClose={() => setArchiving(false)} onArchive={async (reason) => { await api.post(`/domestic/${x.id}/archive`, { reason }); setArchiving(false); toast('Sponsor case archived'); c.reload(); }} />}
    </>
  );
}

function MoneyTab({ x, meta, archived, onChanged }) {
  const toast = useToast();
  const [fee, setFee] = useState(false); const [pay, setPay] = useState(null);
  const b = x.balance;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Agreed fee" value={x.account ? money(x.account.agreedFee) : '—'} hint={x.account ? `Government fees ${money(x.account.govFees)}` : 'No fee agreement yet'} />
        <Stat label="Received" value={b ? money(b.received) : '—'} tone="green" />
        <Stat label="Balance due" value={b ? money(b.balance) : '—'} tone="red" hint={b?.overpaid ? `Overpaid ${money(b.overpaid)}` : 'Not counted as earned revenue'} />
        <Stat label="Refunds paid" value={b ? money(b.refunded) : '—'} tone="amber" hint="Never reduces what the sponsor owes" />
      </div>
      <Section title="Fee agreement" actions={<Button size="sm" variant="secondary" onClick={() => setFee(true)}>{x.account ? 'Edit fee' : 'Set fee'}</Button>}>
        {x.account ? <DL items={[['Agreed recruitment fee', money(x.account.agreedFee)], ['Applicable government fees', money(x.account.govFees)], ['Notes', x.account.notes]]} />
          : <p className="text-sm text-muted">Record the sponsor’s fee agreement first so the balance can be calculated. Incoming payments need it.</p>}
      </Section>
      <Section title="Receipts & payments" className="mt-4" actions={!archived && <Button size="sm" onClick={() => setPay({})}>+ Payment</Button>}>
        <DataTable rows={x.payments} empty="No payments recorded yet." columns={[
          { key: 'date', label: 'Date', render: (p) => fmtDate(p.date) },
          { key: 'receiptNo', label: 'Receipt', render: (p) => p.receiptNo || '—' },
          { key: 'category', label: 'Type' },
          { key: 'in', label: 'Received', align: 'right', render: (p) => (p.direction === 'Incoming' ? money(p.amount) : '—') },
          { key: 'out', label: 'Refund paid', align: 'right', render: (p) => (p.direction === 'Outgoing' ? money(p.amount) : '—') },
          { key: 'account', label: 'Account', hideMobile: true },
          { key: 'reference', label: 'Reference', hideMobile: true, render: (p) => p.reference || '—' },
          { key: 'edit', label: '', render: (p) => <Button size="sm" variant="ghost" onClick={() => setPay(p)}>Correct</Button> },
        ]} />
        <p className="mt-2 text-xs text-muted">A receipt number (RC-…) is issued automatically for every incoming payment. Payments cannot be deleted — correct them instead (every correction is logged). A refund is recorded as “Refund paid” only after the Managing Director approved the claim.</p>
      </Section>
      {fee && <FeeAgreementForm caseRow={x} account={x.account} onClose={() => setFee(false)} onSaved={() => { setFee(false); toast('Fee agreement saved'); onChanged(); }} />}
      {pay && <PaymentForm caseRow={x} payment={pay.id ? pay : null} meta={meta} onClose={() => setPay(null)} onSaved={(p) => { setPay(null); toast(pay.id ? 'Payment corrected' : p.receiptNo ? `Payment recorded — receipt ${p.receiptNo}` : 'Payment recorded'); onChanged(); }} />}
    </>
  );
}

function RefundsTab({ x, meta, archived, onChanged }) {
  const toast = useToast(); const { can } = useAuth();
  const [adding, setAdding] = useState(false);
  const items = x.refunds.map((r) => ({ ...r, domesticCase: { id: x.id, code: x.code, customer: x.customer } }));
  return (
    <>
      <div className="mb-4"><RefundRuleNotice rule={meta.refundRule} /></div>
      <Section title="Refund claims" actions={!archived && <Button size="sm" onClick={() => setAdding(true)}>+ Refund claim</Button>}>
        <RefundTable items={items} canDecide={can('erp.refund.approve')} meta={meta} showCase={false} onChanged={onChanged} />
      </Section>
      {adding && <RefundForm caseRef={x} meta={meta} onClose={() => setAdding(false)} onSaved={(r) => { setAdding(false); toast(`Refund claim ${r.code} recorded — waiting for the Managing Director`); onChanged(); }} />}
    </>
  );
}

function DocumentsTab({ x, meta, archived, onChanged }) {
  const toast = useToast();
  const [upload, setUpload] = useState(null);
  const label = (k) => meta.docCategories.find(([key]) => key === k)?.[1] || k;
  const byCat = {};
  for (const d of x.documents) (byCat[d.category] ??= []).push(d);
  return (
    <Section title="Sponsor documents" actions={!archived && <Button size="sm" onClick={() => setUpload({})}>+ Upload document</Button>}>
      {Object.keys(byCat).length === 0 ? <p className="text-sm text-muted">No documents yet.</p> : (
        <div className="grid gap-3 md:grid-cols-2">{Object.entries(byCat).map(([cat, docs]) => <DocCard key={cat} label={label(cat)} docs={docs} archived={archived} onNewVersion={() => setUpload({ category: cat })} />)}</div>
      )}
      {archived && <p className="mt-3 text-xs text-muted">The case is archived — restore it to upload new documents. Existing files stay available.</p>}
      {upload && <UploadDoc caseId={x.id} categories={meta.docCategories} initial={upload} onClose={() => setUpload(null)} onSaved={(d) => { setUpload(null); toast(d.version > 1 ? `New version v${d.version} uploaded — the earlier file is kept in the history` : 'Document uploaded'); onChanged(); }} />}
      <p className="mt-3 text-xs text-muted">Signed sponsor contracts can also be filed in the Contract Library.</p>
    </Section>
  );
}
function DocCard({ label, docs, archived, onNewVersion }) {
  const toast = useToast(); const [old, setOld] = useState(false);
  const cur = docs.find((d) => d.isCurrent) || docs[0];
  return (
    <div className="rounded-2xl border border-line p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0"><b>{label}</b> <span className="text-xs text-muted">v{cur.version}</span>
          <button className="block max-w-full truncate text-left text-sm text-primary underline" onClick={() => api.openFile(cur.file.id).catch(toast.error)}>{cur.file.originalName}</button>
          <div className="text-xs text-muted">{fmtDateTime(cur.createdAt)}{cur.uploadedBy ? ` · ${cur.uploadedBy}` : ''}{cur.note ? ` · ${cur.note}` : ''}</div>
        </div>
        <Badge tone="green">Current</Badge>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button safe size="sm" variant="secondary" onClick={() => api.openFile(cur.file.id).catch(toast.error)}>Open</Button>
        {!archived && <Button size="sm" variant="ghost" onClick={onNewVersion}>Replace (new version)</Button>}
        {docs.length > 1 && <Button safe size="sm" variant="ghost" onClick={() => setOld(!old)}>{old ? 'Hide' : 'Show'} {docs.length - 1} earlier</Button>}
      </div>
      {old && <ul className="mt-2 border-t border-line pt-2 text-xs" aria-label={`${label} version history`}>{docs.filter((d) => d !== cur).map((d) => (
        <li key={d.id} className="flex flex-wrap items-center gap-2 py-0.5"><span className="font-semibold">v{d.version}</span><Badge tone="gray">Earlier</Badge>
          <button className="truncate text-primary underline" onClick={() => api.openFile(d.file.id).catch(toast.error)}>{d.file.originalName}</button>
          <span className="text-muted">{fmtDateTime(d.createdAt)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ''}</span></li>))}</ul>}
    </div>
  );
}
function UploadDoc({ caseId, categories, initial, onClose, onSaved }) {
  const [cat, setCat] = useState(initial.category || ''); const [file, setFile] = useState(null); const [note, setNote] = useState('');
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    const fd = new FormData(); fd.append('category', cat); if (note) fd.append('note', note); fd.append('file', file);
    try { onSaved(await api.upload(`/domestic/${caseId}/documents`, fd)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={initial.category ? 'Replace document (new version)' : 'Upload document'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!cat || !file} onClick={save}>Upload</Button></>}>
      <div className="flex flex-col gap-3">
        <Select label="Document type" required placeholder="Choose…" options={categories} value={cat} onChange={(e) => setCat(e.target.value)} disabled={!!initial.category} error={err?.fields?.category} />
        <Input label="File (PDF, image or Word)" required type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} error={err?.fields?.file} />
        <Input label="Note" maxLength={190} value={note} onChange={(e) => setNote(e.target.value)} />
        <p className="text-xs text-muted">Uploading a type that already exists makes a new version; earlier versions are kept.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

function HistoryTab({ id }) {
  const h = useLoad(() => api.get(`/domestic/${id}/history`), [id]);
  useRealtime(['domestic:changed'], h.reload);
  if (h.error) return <ErrorBox error={h.error} />;
  if (!h.data) return <Loading />;
  return (
    <Section title="History">
      {h.data.length === 0 ? <p className="text-sm text-muted">No history yet.</p> : (
        <ol className="divide-y divide-line text-sm">{h.data.map((l) => (
          <li key={l.id} className="flex flex-col gap-0.5 py-2 sm:flex-row sm:gap-4">
            <span className="shrink-0 text-xs text-muted sm:w-40">{fmtDateTime(l.at)}</span>
            <span className="min-w-0 flex-1">{l.text}</span>
            <span className="shrink-0 text-xs text-muted">{l.user?.name || 'System'}{l.app ? ` · ${l.app}` : ' · Next.js app'}</span>
          </li>))}</ol>
      )}
    </Section>
  );
}
