import { useState } from 'react';
import { Badge, Button, DataTable, ErrorBox, Input, Modal, Select, Textarea, fmtDate, fmtDateTime, fmtMoney, todayQatar, useLoad, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, Section, clean, docLabel } from './common';

/** Corporate placements (6 · Corporate): shared forms, badges and sections. Rules are enforced by /api/erp/corporate. */
export const useCorpMeta = () => useLoad(() => api.get('/corporate/meta'), []);
export const searchCorporateCompanies = (q) => api.get(`/corporate/companies/lookup?q=${encodeURIComponent(q)}`);
export const companyLabel = (c) => `${c.name}${c.segment === 'Both' ? ' (also Blue-Collar)' : ''}`;
export const searchVacancies = (q) => api.get(`/corporate/vacancies/lookup?q=${encodeURIComponent(q)}`);
export const vacancyLabel = (v) => `${v.code} · ${v.title} · ${v.client?.name ?? ''}`;
const iso = (d) => (d ? String(d).slice(0, 10) : '');

const VAC_TONE = { Open: 'green', Filled: 'blue', Closed: 'gray' };
export const VacancyBadge = ({ status }) => <Badge tone={VAC_TONE[status] || 'gray'}>{status}</Badge>;
const STAGE_TONE = { Shortlisted: 'gray', Interview: 'blue', Offer: 'gold', Joined: 'green', Cancelled: 'red', Replaced: 'amber' };
export const PlacementStage = ({ stage }) => <Badge tone={STAGE_TONE[stage] || 'gray'}>{stage}</Badge>;
const FEE_TONE = { 'Awaiting joining': 'gray', 'Not yet due': 'blue', 'Due today': 'amber', Overdue: 'red', Partial: 'gold', 'Partial — overdue': 'red', Paid: 'green', 'Credited in full': 'teal' };
export const FeeStatus = ({ status }) => (status ? <Badge tone={FEE_TONE[status] || 'gray'}>{status}</Badge> : <span className="text-muted">No fee set</span>);

function useSave(onSaved) {
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const run = async (fn) => { setBusy(true); setErr(null); try { onSaved(await fn()); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return { err, busy, run, f: err?.fields || {} };
}
/** `disabled` is only for a real reason other than empty fields (those are checked on Save); `why` says what it is. */
const Footer = ({ onClose, onSave, busy, disabled, why, label = 'Save' }) => <>{disabled && why && <span className="mr-auto self-center text-sm text-muted">{why}</span>}<Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={disabled} onClick={onSave}>{label}</Button></>;

/** New corporate company (Client segment “Corporate”). Same name rules as the blue-collar company form. */
export function CorporateCompanyForm({ onClose, onSaved }) {
  const meta = useCorpMeta();
  const [v, setV] = useState({ name: '', sector: '', city: '', phone: '', email: '', stage: 'Prospect', notes: '' });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const { err, busy, run, f } = useSave(onSaved);
  return (
    <Modal open onClose={onClose} title="New corporate company" footer={<Footer onClose={onClose} busy={busy} onSave={() => run(() => api.post('/corporate/companies', clean(v)))} />}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Company name" required className="sm:col-span-2" value={v.name} onChange={set('name')} error={f.name} />
        <Input label="Sector" value={v.sector} onChange={set('sector')} error={f.sector} />
        <Select label="Stage" options={meta.data?.clientStages || ['Active', 'Prospect']} value={v.stage} onChange={set('stage')} />
        <Input label="City" value={v.city} onChange={set('city')} />
        <Input label="Phone" value={v.phone} onChange={set('phone')} />
        <Input label="E-mail" type="email" className="sm:col-span-2" value={v.email} onChange={set('email')} error={f.email} />
        <Textarea label="Notes" className="sm:col-span-2" value={v.notes} onChange={set('notes')} />
      </div>
      <p className="mt-3 text-xs text-muted">The company is saved with division “Corporate”. A company that already exists as a Blue-Collar client cannot be added again here.</p>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Vacancy create / edit (Next.js saveVacancy fields). */
export function VacancyForm({ vacancy, company, onClose, onSaved }) {
  const meta = useCorpMeta();
  const [co, setCo] = useState(company || (vacancy ? { id: vacancy.clientId, label: vacancy.client?.name } : null));
  const [newCo, setNewCo] = useState(false);
  const [v, setV] = useState({ title: vacancy?.title || '', category: vacancy?.category || '', quantity: vacancy?.quantity ?? 1, source: vacancy?.source || 'Local Qatar', status: vacancy?.status || 'Open', notes: vacancy?.notes || '' });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const { err, busy, run, f } = useSave(onSaved);
  const save = () => run(() => { const body = { ...v, clientId: co?.id }; return vacancy ? api.put(`/corporate/vacancies/${vacancy.id}`, body) : api.post('/corporate/vacancies', body); });
  return (
    <Modal open onClose={onClose} title={vacancy ? `Edit ${vacancy.code}` : 'New vacancy'} footer={<Footer onClose={onClose} busy={busy} onSave={save} />}>
      <div className="flex flex-col gap-3">
        <div className="flex items-end gap-2">
          <Lookup className="flex-1" label="Company" required value={co} onChange={setCo} search={searchCorporateCompanies} render={companyLabel} error={f.clientId} />
          <Button size="sm" variant="ghost" onClick={() => setNewCo(true)}>+ New company</Button>
        </div>
        <p className="-mt-2 text-xs text-muted">Only Corporate companies are listed. Add one with “+ New company”.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Job title / vacancy" required className="sm:col-span-2" value={v.title} onChange={set('title')} error={f.title} />
          <Input label="Job category" list="corp-job-categories" value={v.category} onChange={set('category')} error={f.category} hint="Pick from the list or type a new one." />
          <datalist id="corp-job-categories">{(meta.data?.jobCategories || []).map((c) => <option key={c} value={c} />)}</datalist>
          <Input label="Number of vacancies" type="number" min="1" required value={v.quantity} onChange={set('quantity')} error={f.quantity} />
          <Select label="Candidate source" required options={meta.data?.vacancySources || []} value={v.source} onChange={set('source')} error={f.source} />
          <Select label="Status" required options={meta.data?.vacancyStatuses || []} value={v.status} onChange={set('status')} error={f.status} />
          <Input label="Notes" className="sm:col-span-2" maxLength={200} value={v.notes} onChange={set('notes')} error={f.notes} />
        </div>
        <ErrorBox error={err} />
      </div>
      {newCo && <CorporateCompanyForm onClose={() => setNewCo(false)} onSaved={(c) => { setNewCo(false); setCo({ id: c.id, label: c.name }); }} />}
    </Modal>
  );
}

/** Candidate placement create / edit (Next.js savePlacement fields; “Joined” ⇔ confirmed joining date). */
export function PlacementForm({ placement, vacancy, onClose, onSaved }) {
  const meta = useCorpMeta();
  const [vac, setVac] = useState(vacancy ? { id: vacancy.id, label: vacancyLabel(vacancy) } : placement ? { id: placement.vacancyId, label: vacancyLabel(placement.vacancy) } : null);
  const [v, setV] = useState({ candidateName: placement?.candidateName || '', source: placement?.source || 'Local Qatar', country: placement?.country || '', stage: placement?.stage || 'Shortlisted', offerDate: iso(placement?.offerDate), joiningDate: iso(placement?.joiningDate), notes: placement?.notes || '' });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const { err, busy, run, f } = useSave(onSaved);
  const save = () => run(() => {
    const body = { ...v, vacancyId: vac?.id, offerDate: v.offerDate || null, joiningDate: v.joiningDate || null };
    return placement ? api.put(`/corporate/placements/${placement.id}`, body) : api.post('/corporate/placements', body);
  });
  return (
    <Modal open onClose={onClose} title={placement ? `Edit ${placement.code}` : 'Add candidate'} footer={<Footer onClose={onClose} busy={busy} onSave={save} />}>
      <div className="flex flex-col gap-3">
        {vacancy ? <div className="text-sm"><span className="text-muted">Vacancy:</span> <b>{vac.label}</b></div>
          : <Lookup label="Vacancy" required value={vac} onChange={setVac} search={searchVacancies} render={vacancyLabel} error={f.vacancyId} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Candidate name" required className="sm:col-span-2" value={v.candidateName} onChange={set('candidateName')} error={f.candidateName} />
          <Select label="Source" required options={meta.data?.placementSources || []} value={v.source} onChange={set('source')} error={f.source} />
          <Input label="Country (overseas)" list="corp-countries" value={v.country} onChange={set('country')} error={f.country} />
          <datalist id="corp-countries">{(meta.data?.countries || []).map((c) => <option key={c} value={c} />)}</datalist>
          <Select label="Stage" required options={meta.data?.placementStages || []} value={v.stage} onChange={set('stage')} error={f.stage} />
          <Input label="Offer date" type="date" value={v.offerDate} onChange={set('offerDate')} error={f.offerDate} />
          <Input label="Confirmed joining date" type="date" className="sm:col-span-2" value={v.joiningDate} onChange={set('joiningDate')} error={f.joiningDate}
            hint="Only enter once joining is verified — the placement-fee clock starts from this date. Stage “Joined” needs this date." />
          <Input label="Notes" className="sm:col-span-2" maxLength={200} value={v.notes} onChange={set('notes')} error={f.notes} />
        </div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** Stage change with confirmation. “Joined” asks for the confirmed joining date; leaving “Joined” clears it. */
export function StageDialog({ placement, stages, onClose, onSaved }) {
  const [stage, setStage] = useState(placement.stage);
  const [joining, setJoining] = useState(iso(placement.joiningDate)); // never pre-filled: enter only once joining is verified
  const { err, busy, run, f } = useSave(onSaved);
  const leavingJoined = placement.joiningDate && stage !== 'Joined';
  const save = () => {
    const msg = leavingJoined ? `Move ${placement.code} to “${stage}”? The confirmed joining date (${fmtDate(placement.joiningDate)}) will be cleared.` : `Move ${placement.code} from “${placement.stage}” to “${stage}”?`;
    if (!window.confirm(msg)) return;
    run(() => api.put(`/corporate/placements/${placement.id}/stage`, stage === 'Joined' ? { stage, joiningDate: joining || null } : { stage, joiningDate: null }));
  };
  return (
    <Modal open onClose={onClose} title={`Change stage · ${placement.code}`} footer={<Footer onClose={onClose} busy={busy} disabled={stage === placement.stage && (stage !== 'Joined' || iso(placement.joiningDate) === joining)} why="Choose a different stage (or a new joining date) to save." onSave={save} label="Change stage" />}>
      <div className="flex flex-col gap-3">
        <Select label="Stage" required options={stages} value={stage} onChange={(e) => setStage(e.target.value)} error={f.stage} />
        {stage === 'Joined' && <Input label="Confirmed joining date" type="date" required value={joining} onChange={(e) => setJoining(e.target.value)} error={f.joiningDate} hint="Stage “Joined” needs the confirmed joining date. The placement-fee clock starts from this date." />}
        {leavingJoined && <p className="rounded-xl bg-warn-l px-3 py-2 text-sm text-warn">A confirmed joining date means the stage must be “Joined”, so the joining date is cleared when the stage changes.</p>}
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** Placement fee (finance only; Next.js savePlacementFee). The amount is calculated by the server. */
export function FeeForm({ placement, fee, onClose, onSaved }) {
  const meta = useCorpMeta();
  const [v, setV] = useState({
    basicSalary: fee ? Number(fee.basicSalary) : '', basis: fee?.basis || 'one', customFee: fee?.basis === 'custom' ? Number(fee.feeAmount) : '', dueMonths: String(fee?.dueMonths ?? 1),
    invoiceNo: fee?.invoiceNo || '', invoiceDate: iso(fee?.invoiceDate), creditNote: fee ? Number(fee.creditNote) || '' : '', creditReason: fee?.creditReason || '', note: fee?.note || '',
  });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const { err, busy, run, f } = useSave(onSaved);
  const basis = meta.data?.feeBasis || {};
  const preview = v.basis === 'half' ? Number(v.basicSalary || 0) * 0.5 : v.basis === 'one' ? Number(v.basicSalary || 0) : Number(v.customFee || 0);
  const save = () => run(() => api.put(`/corporate/placements/${placement.id}/fee`, { ...v, invoiceDate: v.invoiceDate || null, customFee: v.customFee === '' ? null : v.customFee, creditNote: v.creditNote === '' ? null : v.creditNote }));
  return (
    <Modal open onClose={onClose} title={`Placement fee — ${placement.code}`} footer={<Footer onClose={onClose} busy={busy} onSave={save} />}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Candidate monthly BASIC salary (QAR)" required type="number" min="0" className="sm:col-span-2" value={v.basicSalary} onChange={set('basicSalary')} error={f.basicSalary} />
        <Select label="Agreed fee basis" required options={Object.entries(basis)} value={v.basis} onChange={set('basis')} error={f.basis} />
        <Input label="Custom fee (QAR)" type="number" min="0" disabled={v.basis !== 'custom'} value={v.customFee} onChange={set('customFee')} error={f.customFee} hint="Only used for “Custom fixed fee”." />
        <Select label="Payment due after confirmed joining" required options={(meta.data?.feeDueMonths || [1, 3]).map((m) => [String(m), `${m} calendar month${m > 1 ? 's' : ''}`])} value={v.dueMonths} onChange={set('dueMonths')} error={f.dueMonths} />
        <div className="rounded-xl bg-surface-2 px-3 py-2 text-sm"><div className="text-xs text-muted">Fee (calculated)</div><b>{fmtMoney(Math.round(preview * 100) / 100)}</b></div>
        <Input label="Invoice number" value={v.invoiceNo} onChange={set('invoiceNo')} error={f.invoiceNo} />
        <Input label="Invoice date" type="date" value={v.invoiceDate} onChange={set('invoiceDate')} error={f.invoiceDate} />
        <Input label="Credit note (QAR)" type="number" min="0" value={v.creditNote} onChange={set('creditNote')} error={f.creditNote} />
        <Input label="Credit / cancellation reason" value={v.creditReason} onChange={set('creditReason')} error={f.creditReason} />
        <Input label="Contract wording / notes" className="sm:col-span-2" maxLength={200} value={v.note} onChange={set('note')} error={f.note} hint="The signed agreement decides the real trigger — note any exception here." />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Fee receipt (finance only; Next.js savePlacementPayment). An RC- receipt number is issued by the server. */
export function ReceiptForm({ fee, code, outstanding, onClose, onSaved }) {
  const meta = useCorpMeta();
  const [v, setV] = useState({ date: todayQatar(), amount: outstanding > 0 ? outstanding : '', account: 'Other bank', reference: '', note: '' });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const { err, busy, run, f } = useSave(onSaved);
  const save = () => { if (!window.confirm(`Record a receipt of ${fmtMoney(v.amount)} against ${code}? Receipts cannot be deleted.`)) return; run(() => api.post(`/corporate/fees/${fee.id}/receipts`, clean(v))); };
  return (
    <Modal open onClose={onClose} title={`Record fee receipt — ${code}`} footer={<Footer onClose={onClose} busy={busy} onSave={save} label="Record receipt" />}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Date received" type="date" required value={v.date} onChange={set('date')} error={f.date} />
        <Input label="Amount (QAR)" type="number" min="0.01" step="0.01" required value={v.amount} onChange={set('amount')} error={f.amount} hint={`Outstanding: ${fmtMoney(outstanding)}`} />
        <Select label="Account" required options={meta.data?.accounts || []} value={v.account} onChange={set('account')} error={f.account} />
        <Input label="Reference" value={v.reference} onChange={set('reference')} error={f.reference} />
        <Input label="Remarks" className="sm:col-span-2" value={v.note} onChange={set('note')} error={f.note} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}

/** Activity history (activity_log rows of this record; fee rows only for finance users – filtered by the server). */
export function HistorySection({ url, deps = [] }) {
  const h = useLoad(() => api.get(url), [url, ...deps]);
  return (
    <Section title="History" className="mt-4">
      <ErrorBox error={h.error} />
      {h.data && (h.data.length ? <ul className="divide-y divide-line text-sm">{h.data.map((x) => (
        <li key={x.id} className="flex flex-wrap justify-between gap-2 py-2"><span>{x.text}</span><span className="text-xs text-muted">{fmtDateTime(x.at)}{x.user?.name ? ` · ${x.user.name}` : ''}{x.app ? '' : ' · V8 app'}</span></li>))}</ul>
        : <p className="text-sm text-muted">No history yet.</p>)}
    </Section>
  );
}

/** Versioned placement documents: upload, new version, older versions, secure open (ERP only). */
export function PlacementDocuments({ placement, categories, onChanged }) {
  const toast = useToast(); const [upload, setUpload] = useState(null); const [open, setOpen] = useState({});
  const byCat = placement.documents.reduce((m, d) => ((m[d.category] ||= []).push(d), m), {});
  const locked = !!placement.archivedAt;
  return (
    <Section title="Documents" className="mt-4" actions={!locked && <Button size="sm" onClick={() => setUpload({})}>+ Upload document</Button>}>
      {Object.keys(byCat).length === 0 ? <p className="text-sm text-muted">No documents yet (e.g. corporate contract, CV, offer letter).</p> : (
        <div className="grid gap-3 md:grid-cols-2">{Object.entries(byCat).map(([cat, docs]) => {
          const cur = docs.find((d) => d.isCurrent) || docs[0]; const older = docs.filter((d) => d !== cur);
          return (
            <div key={cat} className="rounded-2xl border border-line p-3">
              <div className="min-w-0"><b>{docLabel(cat)}</b> <span className="text-xs text-muted">v{cur.version} · {fmtDate(cur.createdAt)}</span>
                <button type="button" className="block max-w-full truncate text-left text-sm text-primary underline" onClick={() => api.openFile(cur.file.id).catch(toast.error)}>{cur.file.originalName}</button></div>
              <div className="mt-2 flex flex-wrap gap-2">
                {!locked && <Button size="sm" variant="ghost" onClick={() => setUpload({ category: cat })}>Replace (new version)</Button>}
                {older.length > 0 && <Button safe size="sm" variant="ghost" onClick={() => setOpen({ ...open, [cat]: !open[cat] })}>{open[cat] ? 'Hide' : 'Show'} {older.length} older</Button>}
              </div>
              {open[cat] && <ul className="mt-2 border-t border-line pt-2 text-xs">{older.map((d) => <li key={d.id} className="py-0.5"><button type="button" className="text-primary underline" onClick={() => api.openFile(d.file.id).catch(toast.error)}>v{d.version} · {d.file.originalName}</button> <span className="text-muted">{fmtDate(d.createdAt)}</span></li>)}</ul>}
            </div>
          );
        })}</div>
      )}
      {upload && <UploadDoc placementId={placement.id} categories={categories} initial={upload} onClose={() => setUpload(null)} onSaved={() => { setUpload(null); toast('Document uploaded'); onChanged(); }} />}
    </Section>
  );
}
function UploadDoc({ placementId, categories, initial, onClose, onSaved }) {
  const [cat, setCat] = useState(initial.category || ''); const [file, setFile] = useState(null); const [note, setNote] = useState('');
  const { err, busy, run } = useSave(onSaved);
  const save = () => run(() => { const fd = new FormData(); fd.append('category', cat); if (note) fd.append('note', note); fd.append('file', file); return api.upload(`/corporate/placements/${placementId}/documents`, fd); });
  return (
    <Modal open onClose={onClose} title={initial.category ? `New version · ${docLabel(initial.category)}` : 'Upload document'} footer={<Footer onClose={onClose} busy={busy} onSave={save} label="Upload" />}>
      <div className="flex flex-col gap-3">
        <Select label="Document type" required placeholder="Choose…" options={categories.map((k) => [k, docLabel(k)])} value={cat} onChange={(e) => setCat(e.target.value)} disabled={!!initial.category} />
        <Input label="File (PDF, image or Word)" required type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" onChange={(e) => setFile(e.target.files[0] || null)} />
        <Input label="Note" maxLength={190} value={note} onChange={(e) => setNote(e.target.value)} />
        <p className="text-xs text-muted">Uploading a type that already exists makes a new version; older versions are kept.</p>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

/** Receipts of a fee (read-only list; receipts are never deleted – client decision A2 pending). */
export function ReceiptsTable({ payments }) {
  return <DataTable rows={payments} empty="No receipts yet" columns={[
    { key: 'receiptNo', label: 'Receipt', render: (p) => <b>{p.receiptNo || '—'}</b> }, { key: 'date', label: 'Date', render: (p) => fmtDate(p.date) },
    { key: 'amount', label: 'Amount', align: 'right', render: (p) => fmtMoney(p.amount) }, { key: 'account', label: 'Account' }, { key: 'reference', label: 'Reference', hideMobile: true, render: (p) => p.reference || '—' },
  ]} />;
}

/** Illustrative calculator (Next.js corporate/fee-calculator.tsx): fee = basic monthly salary × 100% or 50%. */
export function FeeCalculator() {
  const [salary, setSalary] = useState('6000'); const [rate, setRate] = useState('1');
  const s = Math.max(0, Number(salary) || 0);
  return (
    <Section title="Illustrative fee calculator" className="mt-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Input label="Candidate basic monthly salary (QAR)" type="number" min="0" value={salary} onChange={(e) => setSalary(e.target.value)} />
        <Select label="Negotiated fee" options={[['1', 'One month’s basic (100%)'], ['0.5', 'Half month’s basic (50%)']]} value={rate} onChange={(e) => setRate(e.target.value)} />
        <div><div className="text-xs font-semibold uppercase tracking-wide text-muted">Sample client placement fee</div><div className="mt-1 text-2xl font-bold">{fmtMoney(s * Number(rate))}</div></div>
      </div>
      <p className="mt-2 text-xs text-muted">Invoice milestone, payment terms and any warranty are negotiated separately with each client.</p>
    </Section>
  );
}
