import { useEffect, useRef, useState } from 'react';
import { Badge, Button, Field, Input, Select, cx, useLoad } from '@lgm/shared';
import { api } from '../api';

let metaPromise = null;
export const useMeta = () => useLoad(() => (metaPromise ??= api.get('/meta').catch((e) => { metaPromise = null; throw e; })), []);

const OUTCOME_TONE = { 'Order Confirmed': 'green', 'Requirement Received': 'teal', Interested: 'teal', 'Quotation Requested': 'blue', 'Quotation Sent': 'blue', Negotiation: 'gold', 'Follow-up Required': 'amber', 'Call Back Later': 'amber', 'Not Available': 'gray', 'Not Interested': 'red', Cancelled: 'red' };
export const OutcomeBadge = ({ outcome }) => (outcome ? <Badge tone={OUTCOME_TONE[outcome] || 'gray'}>{outcome}</Badge> : <Badge>—</Badge>);
const TRANSFER = { NOT_SENT: ['Not sent', 'gray'], PENDING: ['With recruitment', 'amber'], TRANSFERRED: ['Converted to orders', 'green'], FAILED: ['Transfer failed', 'red'], RETURNED: ['Returned to marketing', 'blue'] };
export const TransferBadge = ({ status }) => { const [l, t] = TRANSFER[status] || [status, 'gray']; return <Badge tone={t}>{l}</Badge>; };
export const VisitStatus = ({ status }) => <Badge tone={status === 'COMPLETED' ? 'green' : status === 'IN_PROGRESS' ? 'teal' : 'red'}>{status === 'IN_PROGRESS' ? 'In progress' : status === 'COMPLETED' ? 'Completed' : 'Cancelled'}</Badge>;

/** Search existing companies or type a new name. value: { clientId, name } */
export function CompanyPicker({ value, onChange, error, label = 'Company', mustExist = false }) {
  const [q, setQ] = useState(value?.name || '');
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const t = useRef();
  useEffect(() => {
    clearTimeout(t.current);
    if (!open) return;
    t.current = setTimeout(() => api.get(`/companies/lookup?q=${encodeURIComponent(q)}`).then(setItems).catch(() => setItems([])), 200);
  }, [q, open]);
  const exact = items.find((c) => c.name.toLowerCase() === q.trim().toLowerCase());
  return (
    <div className="relative">
      <Input label={label} required value={q} error={error} missing={mustExist ? !value?.clientId : undefined} missingText={mustExist ? `${label} is required – choose it from the list.` : undefined} placeholder="Type to search or add a new company" autoComplete="off"
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { setQ(e.target.value); onChange({ clientId: null, name: e.target.value }); setOpen(true); }} />
      {value?.clientId ? <div className="mt-1 text-xs font-semibold text-ok">✓ Existing company selected</div> : q.trim() && <div className="mt-1 text-xs text-muted">{exact ? 'Pick it from the list to use the existing record' : 'A new company will be created'}</div>}
      {open && items.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-line bg-white shadow-lg">
          {items.map((c) => <li key={c.id}><button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-primary-xl" onMouseDown={(e) => e.preventDefault()} onClick={() => { setQ(c.name); onChange({ clientId: c.id, name: c.name }); setOpen(false); }}><b>{c.name}</b>{c.city && <span className="text-muted"> · {c.city}</span>}</button></li>)}
        </ul>
      )}
    </div>
  );
}

/** Follow-up picker with the client's fixed options + custom date/time. value: { type, dueAt, note } */
export function FollowUpPicker({ value, onChange, allowNone = true, error, required = false }) {
  const meta = useMeta();
  const types = meta.data?.followTypes || [];
  return (
    <div className="flex flex-col gap-3">
      <Field required={required} missing={!value.type} name="Follow-up" missingText="Choose when to follow up.">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {allowNone && <Choice active={value.type === 'NONE'} onClick={() => onChange({ ...value, type: 'NONE' })}>No follow-up needed</Choice>}
        {types.map((t) => <Choice key={t.key} active={value.type === t.key} onClick={() => onChange({ ...value, type: t.key })}>{t.label}</Choice>)}
      </div>
      </Field>
      {value.type === 'CUSTOM' && <Input label="Follow-up date & time (Qatar)" type="datetime-local" required value={value.dueAt || ''} onChange={(e) => onChange({ ...value, dueAt: e.target.value })} error={error} />}
      {value.type && value.type !== 'NONE' && <Input label="What to do" placeholder="e.g. Call Mr Ahmed for the quotation decision" value={value.note || ''} onChange={(e) => onChange({ ...value, note: e.target.value })} />}
    </div>
  );
}
const Choice = ({ active, onClick, children }) => <button type="button" onClick={onClick} className={cx('rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition', active ? 'border-primary bg-primary-xl text-primary-d ring-2 ring-primary/20' : 'border-line bg-white hover:bg-surface-2')}>{children}</button>;

/** Editable manpower requirement lines. */
export function RequirementsEditor({ rows, onChange, errors = {}, atLeastOne = false }) {
  const meta = useMeta();
  const set = (i, k, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="flex flex-col gap-3">
      {rows.map((r, i) => (
        <div key={i} className="rounded-2xl border border-line bg-surface-2 p-3">
          <div className="mb-2 flex items-center justify-between"><b className="text-sm">Requirement {i + 1}</b><button type="button" className="text-sm font-semibold text-bad" onClick={() => onChange(rows.filter((_, j) => j !== i))}>Remove</button></div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Input label="Trade / position" required className="col-span-2" value={r.trade || ''} onChange={(e) => set(i, 'trade', e.target.value)} error={errors[`requirements.${i}.trade`]} />
            <Input label="Quantity" type="number" min="1" required value={r.quantity ?? ''} onChange={(e) => set(i, 'quantity', e.target.value)} error={errors[`requirements.${i}.quantity`]} />
            <Select label="Nationality" placeholder="Any" options={meta.data?.nationalities || []} value={r.nationality || ''} onChange={(e) => set(i, 'nationality', e.target.value)} />
            <Select label="Gender" placeholder="Any" options={['Male', 'Female']} value={r.gender || ''} onChange={(e) => set(i, 'gender', e.target.value)} />
            <Input label="Salary (QAR)" type="number" min="0" value={r.salary ?? ''} onChange={(e) => set(i, 'salary', e.target.value)} />
            <Input label="Food allowance" type="number" min="0" value={r.foodAllowance ?? ''} onChange={(e) => set(i, 'foodAllowance', e.target.value)} />
            <Input label="Contract (years)" type="number" min="0" step="0.5" value={r.contractYears ?? ''} onChange={(e) => set(i, 'contractYears', e.target.value)} />
            <Input label="Accommodation" value={r.accommodation || ''} onChange={(e) => set(i, 'accommodation', e.target.value)} />
            <Input label="Transport" value={r.transport || ''} onChange={(e) => set(i, 'transport', e.target.value)} />
            <Input label="Notes" className="col-span-2" value={r.notes || ''} onChange={(e) => set(i, 'notes', e.target.value)} />
          </div>
        </div>
      ))}
      <Field required={atLeastOne} missing={!rows.length} name="Requirement" missingText="Add at least one requirement (trade and quantity).">
        <Button type="button" variant="secondary" onClick={() => onChange([...rows, { trade: '', quantity: 1 }])}>+ Add requirement</Button>
      </Field>
    </div>
  );
}
/** Strips empty strings so optional numeric fields validate. */
export const cleanReq = (rows) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k, v]) => v !== '' && v !== null && v !== undefined && !['id', 'orderId', 'order', 'leadId', 'visitId', 'clientId', 'workspace', 'createdAt', 'updatedAt'].includes(k))));
