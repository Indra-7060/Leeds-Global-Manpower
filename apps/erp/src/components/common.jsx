import { useEffect, useRef, useState } from 'react';
import { Badge, Input, Select, cx, useLoad } from '@lgm/shared';
import { api } from '../api';

const cache = {};
const once = (k, f) => (cache[k] ??= f().catch((e) => { delete cache[k]; throw e; }));
export const useCandidateMeta = () => useLoad(() => once('cand', () => api.get('/candidates/meta')), []);
export const useOrderMeta = () => useLoad(() => once('order', () => api.get('/orders/meta')), []);

const STAGE_TONE = { 'CV Submitted': 'gray', 'Client Review': 'blue', Interview: 'blue', Selected: 'teal', 'Offer Accepted': 'teal', 'Pre-Medical': 'amber', QVC: 'amber', 'Visa Printed': 'gold', 'Deployment Ready': 'gold', Arrived: 'green', Joined: 'green', Warranty: 'green', Rejected: 'red' };
export const StageBadge = ({ stage }) => <Badge tone={STAGE_TONE[stage] || 'gray'}>{stage || '—'}</Badge>;
const TRANSFER = { PENDING: ['Waiting', 'amber'], TRANSFERRED: ['Converted', 'green'], FAILED: ['Failed – retry', 'red'], RETURNED: ['Returned to marketing', 'blue'], NOT_SENT: ['Not sent', 'gray'] };
export const TransferBadge = ({ status }) => { const [l, t] = TRANSFER[status] || [status, 'gray']; return <Badge tone={t}>{l}</Badge>; };
const STEP_TONE = { DONE: 'green', IN_PROGRESS: 'blue', PENDING: 'amber', FAILED: 'red' };
export const StepBadge = ({ status }) => (status ? <Badge tone={STEP_TONE[status] || 'gray'}>{status.replace('_', ' ').toLowerCase()}</Badge> : <span className="text-muted">—</span>);
const AO_TONE = { OPEN: 'amber', PARTLY_PAID: 'blue', PAID: 'green', CANCELLED: 'gray' };
export const AoBadge = ({ status }) => <Badge tone={AO_TONE[status] || 'gray'}>{status.replace('_', ' ').toLowerCase()}</Badge>;

/** Searchable picker over an API lookup endpoint. value = { id, label } */
export function Lookup({ label, value, onChange, search, render = (x) => x.name, error, required, className, placeholder = 'Type to search', onCreate, createLabel = 'Add new' }) {
  const [q, setQ] = useState(value?.label || '');
  const [items, setItems] = useState([]); const [open, setOpen] = useState(false); const t = useRef();
  useEffect(() => { setQ(value?.label || ''); }, [value?.id]); // eslint-disable-line
  useEffect(() => { if (!open) return; clearTimeout(t.current); t.current = setTimeout(() => search(q).then(setItems).catch(() => setItems([])), 200); }, [q, open]); // eslint-disable-line
  return (
    <div className={cx('relative', className)}>
      <Input label={label} required={required} error={error} missing={!value} missingText={`${String(label).replace(/\s*\([^)]*\)/g, '')} is required – type and choose it from the list.`} value={q} placeholder={placeholder} autoComplete="off" onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); if (value) onChange(null); setOpen(true); }} />
      {value && <div className="mt-1 text-xs font-semibold text-ok">✓ Selected</div>}
      {!value && q.trim() && onCreate && !items.some((x) => render(x).trim().toLowerCase() === q.trim().toLowerCase()) && (
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={async () => { const x = await onCreate(q.trim()); if (x) { onChange({ id: x.id, label: render(x), raw: x }); setQ(render(x)); setOpen(false); } }}
          className="mt-1 w-full rounded-xl border border-dashed border-primary/50 bg-primary/5 px-3 py-2 text-left text-sm font-semibold text-primary">+ {createLabel} “{q.trim()}”</button>
      )}
      {open && items.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-line bg-white shadow-lg">
          {items.map((x) => <li key={x.id}><button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange({ id: x.id, label: render(x), raw: x }); setQ(render(x)); setOpen(false); }} className="w-full px-3 py-2 text-left text-sm hover:bg-primary-xl">{render(x)}</button></li>)}
        </ul>
      )}
    </div>
  );
}
export const searchCompanies = (q) => api.get(`/companies/lookup?q=${encodeURIComponent(q)}`);
/** Every division (Blue-Collar, Corporate, Both) – for modules that serve all clients, such as warranty cases. */
export const searchAllCompanies = (q) => api.get(`/companies/lookup?segment=all&q=${encodeURIComponent(q)}`);
export const searchOrders = (q) => api.get(`/orders?pageSize=20&q=${encodeURIComponent(q)}`).then((r) => r.items);
export const orderLabel = (o) => `${o.code} · ${o.qty} × ${o.trade} · ${o.client?.name ?? ''}`;

export function CountrySelect(props) {
  const m = useOrderMeta();
  return <Select placeholder="Choose…" options={m.data?.countries || []} {...props} />;
}
export const money = (n, cur = 'QAR') => (n === undefined || n === null ? '—' : `${cur}\u00a0${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`);
export const Section = ({ title, actions, children, className }) => (
  <section className={cx('rounded-[var(--radius-card)] border border-line bg-surface p-4 sm:p-5', className)}>
    {(title || actions) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">{title}</h2>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</div>}
    {children}
  </section>
);
/** Strip '' so optional fields validate. */
export const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== null && v !== undefined));
const ACRONYM = { CV: 'CV', QVC: 'QVC', PCC: 'PCC' };
/** PASSPORT → Passport, OFFER_LETTER → Offer letter, CV → CV */
export const docLabel = (k) => ACRONYM[k] || k.toLowerCase().replace(/_/g, ' ').replace(/^./, (m) => m.toUpperCase());

/** Names of the nine tracker steps (the API sends keys such as OFFER or RP). */
export const STEP_LABEL = { INTERVIEW: 'Interview', OFFER: 'Offer Letter', MEDICAL: 'Medical', QVC: 'QVC', VISA: 'Visa', RP: 'Residence Permit', TICKET: 'Ticket', ARRIVAL: 'Arrival', DEPLOYED: 'Deployed', COMPLETE: 'All steps done' };
export const stepLabel = (k) => (k ? STEP_LABEL[k] || k : '—');
