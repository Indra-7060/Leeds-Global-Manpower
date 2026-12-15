import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';

export const cx = (...a) => a.filter(Boolean).join(' ');

// ───────── buttons & badges ─────────
const BTN = {
  primary: 'bg-primary text-white hover:bg-primary-d shadow-sm',
  secondary: 'bg-white text-ink border border-line hover:bg-surface-2',
  ghost: 'text-ink-2 hover:bg-black/5',
  danger: 'bg-bad text-white hover:brightness-95',
  gold: 'bg-gold text-white hover:brightness-95',
};
/**
 * View-only modules (the Managing Director's Roles & Access matrix): AppShell provides `true` for the current page. Every Button is then
 * disabled unless it is marked `safe` (export / download / open a file / show-hide / close). Deny-by-default: a read-only button that was
 * not marked only becomes unavailable — it can never let a change through. The API refuses the change in any case.
 */
const ReadOnlyCtx = createContext(false);
export const ReadOnlyProvider = ReadOnlyCtx.Provider;
export const useReadOnly = () => useContext(ReadOnlyCtx);
export const VIEW_ONLY_HINT = 'View only — your role can look at this module but not add or change records';
export function Button({ variant = 'primary', size = 'md', className, loading, safe, novalidate, validate, children, ...p }) {
  const ro = useContext(ReadOnlyCtx) && !safe;
  return (
    <button {...p} data-safe={safe || novalidate ? '' : undefined} data-validate={validate ? '' : undefined} data-kind={variant} title={ro ? VIEW_ONLY_HINT : p.title} disabled={p.disabled || loading || ro}
      className={cx('inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl font-semibold transition disabled:cursor-not-allowed disabled:opacity-50', size === 'sm' ? 'px-3 py-1.5 text-sm' : size === 'lg' ? 'px-5 py-3 text-base' : 'px-4 py-2.5 text-[15px]', BTN[variant], className)}>
      {loading && <Spinner className="h-4 w-4" />}{children}
    </button>
  );
}
const TONE = { gray: 'bg-surface-2 text-ink-2 ring-line', teal: 'bg-primary-l text-primary-d ring-primary/20', green: 'bg-ok-l text-ok ring-ok/20', amber: 'bg-warn-l text-warn ring-warn/20', red: 'bg-bad-l text-bad ring-bad/20', blue: 'bg-info-l text-info ring-info/20', gold: 'bg-gold-l text-gold ring-gold/30' };
export const Badge = ({ tone = 'gray', children, className }) => <span className={cx('inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset', TONE[tone] || TONE.gray, className)}>{children}</span>;
export const Spinner = ({ className = 'h-5 w-5' }) => <svg className={cx('animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden><circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity=".25" strokeWidth="4" /><path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" /></svg>;

// ───────── layout pieces ─────────
export const Card = ({ className, children, ...p }) => <div {...p} className={cx('rounded-[var(--radius-card)] border border-line bg-surface shadow-[0_1px_2px_rgba(16,39,42,.04),0_12px_32px_rgba(16,39,42,.05)]', className)}>{children}</div>;
export const CardBody = ({ className, children, ...p }) => <div {...p} className={cx('p-4 sm:p-5', className)}>{children}</div>;
export function PageHeader({ title, subtitle, actions, back }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0 flex-1">
        {back}
        <h1 className="break-words text-2xl font-bold tracking-tight text-ink sm:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap gap-2 sm:justify-end">{actions}</div>}
    </div>
  );
}
export function Stat({ label, value, hint, tone = 'teal', onClick }) {
  const bar = { teal: 'bg-primary', green: 'bg-ok', amber: 'bg-warn', red: 'bg-bad', blue: 'bg-info', gold: 'bg-gold' }[tone];
  return (
    <Card className={cx('relative overflow-hidden', onClick && 'cursor-pointer transition hover:-translate-y-0.5')} onClick={onClick}>
      <span className={cx('absolute inset-y-0 left-0 w-1', bar)} />
      <CardBody className="py-4">
        <div className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</div>
        <div className="mt-1 text-2xl font-bold text-ink sm:text-3xl">{value}</div>
        {hint && <div className="mt-1 text-xs text-muted">{hint}</div>}
      </CardBody>
    </Card>
  );
}
export const Empty = ({ title = 'Nothing here yet', children }) => (
  <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
    <div className="grid h-12 w-12 place-items-center rounded-full bg-primary-xl text-primary">◎</div>
    <div className="font-semibold text-ink">{title}</div>
    {children && <div className="max-w-sm text-sm text-muted">{children}</div>}
  </div>
);
export const Loading = () => <div className="flex justify-center py-16 text-primary"><Spinner className="h-7 w-7" /></div>;
export const ErrorBox = ({ error }) => (error ? <div role="alert" className="rounded-xl border border-bad/20 bg-bad-l px-4 py-3 text-sm text-bad">{error.message || String(error)}</div> : null);

// ───────── form fields ─────────
/*
 * Required-field validation, one system for every form of both websites.
 * Every Field marked `required` registers itself. Pressing a form's action (a Modal footer button that is not `safe`, a
 * Button with `validate`, or submitting a <form>) checks the required fields inside that form first: each empty one
 * shows "<Label> is required." with a red border, the first is scrolled into view and focused, and nothing is saved.
 * An error clears as soon as the field is filled. `missing` overrides the empty-check (search pickers, choice groups).
 */
const REQUIRED = new Set();
const isEmptyControl = (el) => {
  if (!el) return false;
  if (el.type === 'file') return !el.files?.length;
  if (el.type === 'checkbox' || el.type === 'radio') return !el.checked;
  return String(el.value ?? '').trim() === '';
};
const fieldName = (label) => (typeof label === 'string' && label.trim() ? label.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s*[:*?]+\s*$/, '').trim() : 'This field');
/** Shows every missing required field inside `scope`; scrolls to and focuses the first. Returns true when nothing is missing. */
export function checkRequired(scope) {
  if (!scope) return true;
  const inScope = [...REQUIRED].filter((f) => f.node() && scope.contains(f.node()) && f.node().offsetParent !== null);
  inScope.forEach((f) => f.show());
  const missing = inScope.filter((f) => f.isMissing())
    .sort((a, b) => (a.node().compareDocumentPosition(b.node()) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  if (!missing.length) return true;
  missing[0].node().scrollIntoView({ block: 'center' }); // instant: always lands, even on long forms
  missing[0].focus();
  return false;
}
const actionScope = (el) => el.closest('[data-form-scope]') || el.closest('[role="dialog"]') || el.closest('form');
if (typeof document !== 'undefined' && !window.__lgmRequiredCheck) {
  window.__lgmRequiredCheck = true;
  // capture phase on document: runs before React's handlers, so a blocked click never reaches the form's save function
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button');
    if (!b || b.disabled || b.hasAttribute('data-safe')) return;
    const mainAction = b.closest('[data-modal-footer]') && !['secondary', 'ghost'].includes(b.getAttribute('data-kind')); // Cancel / Back / Open never validate
    if (!(b.hasAttribute('data-validate') || mainAction || (b.type === 'submit' && b.form))) return;
    if (!checkRequired(b.type === 'submit' && b.form ? b.form : actionScope(b))) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  document.addEventListener('submit', (e) => { if (!checkRequired(e.target)) { e.preventDefault(); e.stopPropagation(); } }, true);
}
export function Field({ label, error, hint, required, children, className, missing, name, missingText }) {
  const id = useId();
  const box = useRef(null);
  const [shown, setShown] = useState(false);
  const [empty, setEmpty] = useState(false);
  const live = useRef({});
  live.current.isMissing = () => !!required && (missing !== undefined ? !!missing : isEmptyControl(box.current?.querySelector(`[id="${id}"]`) || box.current?.querySelector('input,select,textarea')));
  useEffect(() => { const m = live.current.isMissing(); if (m !== empty) setEmpty(m); }); // follows controlled values after every render
  useEffect(() => {
    if (!required) { setShown(false); return undefined; }
    const el = box.current;
    // after the keystroke: a state change inside the browser's input event, before React's own onChange has stored the value,
    // re-renders the controlled input with its old value and the typed character is lost (the first key into an empty field)
    const sync = () => setTimeout(() => setEmpty(live.current.isMissing()), 0);
    el?.addEventListener('input', sync); el?.addEventListener('change', sync);
    const reg = { node: () => box.current, isMissing: () => live.current.isMissing(), show: () => { setShown(true); sync(); },
      // a "tick at least one" message has no control of its own: focus the first one of the list it belongs to
      focus: () => (box.current?.querySelector(`[id="${id}"]`) || box.current?.querySelector('input,select,textarea,button') || box.current?.parentElement?.querySelector('input,select,textarea'))?.focus({ preventScroll: true }) };
    REQUIRED.add(reg);
    return () => { REQUIRED.delete(reg); el?.removeEventListener('input', sync); el?.removeEventListener('change', sync); };
  }, [required, id]);
  // a server message for this field ends when the user changes the field (it no longer describes the value),
  // and the first field the server rejected is focused, like the first empty required field
  const [stale, setStale] = useState(null);
  const errRef = useRef(error); errRef.current = error;
  useEffect(() => {
    const el = box.current; const edit = () => { const e = errRef.current; if (e) setTimeout(() => { setStale(e); setShown(true); }, 0); }; // after the keystroke, see above
    el?.addEventListener('input', edit); el?.addEventListener('change', edit);
    return () => { el?.removeEventListener('input', edit); el?.removeEventListener('change', edit); };
  }, []);
  useEffect(() => {
    if (!error) { setStale(null); return; }
    const el = box.current; const scope = el && (actionScope(el) || el.closest('main'));
    if (!scope || scope.querySelector('[data-invalid]') !== el) return;
    const ctl = el.querySelector(`[id="${id}"]`) || el.querySelector('input,select,textarea');
    if (ctl && document.activeElement !== ctl) { ctl.scrollIntoView({ block: 'center' }); ctl.focus({ preventScroll: true }); }
  }, [error, id]);
  const serverErr = error && error !== stale ? error : null;
  const err = serverErr || (required && shown && empty ? missingText || `${fieldName(name ?? label)} is required.` : null);
  const child = typeof children === 'function' ? children(id, err) : children;
  return (
    <div ref={box} data-invalid={err ? '' : undefined} className={cx('flex flex-col gap-1.5', className)}>
      {label && <label htmlFor={id} className="text-sm font-semibold text-ink-2">{label}{required && <span className="text-bad"> *</span>}</label>}
      {child}
      {err ? <span role="alert" className="text-xs font-medium text-bad">{err}</span> : hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </div>
  );
}
const nameOf = (label, p) => (typeof label === 'string' && label ? label : p['aria-label'] || p.placeholder);
export const Input = ({ label, error, hint, required, className, missing, missingText, ...p }) => <Field label={label} name={nameOf(label, p)} error={error} hint={hint} required={required} missing={missing} missingText={missingText} className={className}>{(id, err) => <input id={id} {...p} aria-required={required || undefined} aria-invalid={err ? true : undefined} className={cx('field-input', err && 'border-bad ring-2 ring-bad/15')} />}</Field>;
export const Textarea = ({ label, error, hint, required, className, rows = 3, missing, missingText, ...p }) => <Field label={label} name={nameOf(label, p)} error={error} hint={hint} required={required} missing={missing} missingText={missingText} className={className}>{(id, err) => <textarea id={id} rows={rows} {...p} aria-required={required || undefined} aria-invalid={err ? true : undefined} className={cx('field-input', err && 'border-bad ring-2 ring-bad/15')} />}</Field>;
export function Select({ label, error, hint, required, className, options = [], placeholder, missing, missingText, ...p }) {
  return (
    <Field label={label} name={nameOf(label, p)} error={error} hint={hint} required={required} missing={missing} missingText={missingText} className={className}>
      {(id, err) => (
        <select id={id} {...p} aria-required={required || undefined} aria-invalid={err ? true : undefined} className={cx('field-input truncate', err && 'border-bad ring-2 ring-bad/15')}>
          {placeholder !== undefined && <option value="">{placeholder}</option>}
          {options.map((o) => { const [v, l] = Array.isArray(o) ? o : typeof o === 'object' ? [o.value, o.label] : [o, o]; return <option key={v} value={v}>{l}</option>; })}
        </select>
      )}
    </Field>
  );
}
export const Checkbox = ({ label, ...p }) => <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink-2"><input type="checkbox" className="h-4 w-4 rounded border-line accent-[var(--color-primary)]" {...p} />{label}</label>;
/** Small hook for controlled forms: values, set(name)(event|value), field errors from the API. */
export function useForm(initial) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const set = useCallback((name) => (e) => { const v = e && e.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e; setValues((s) => ({ ...s, [name]: v })); setErrors((x) => ({ ...x, [name]: undefined })); }, []);
  return { values, setValues, errors, setErrors, set, bind: (name) => ({ name, value: values[name] ?? '', onChange: set(name), error: errors[name] }) };
}

// ───────── modal / drawer ─────────
export function Modal({ open, onClose, title, children, footer, wide }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // runs only when the dialog opens: a refresh of the page behind it must not pull focus away from the field in use
  useEffect(() => {
    if (!open) return undefined;
    const k = (e) => e.key === 'Escape' && closeRef.current?.();
    document.addEventListener('keydown', k);
    document.body.style.overflow = 'hidden';
    ref.current?.querySelector('input,select,textarea,button')?.focus();
    return () => { document.removeEventListener('keydown', k); document.body.style.overflow = ''; };
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={cx('flex max-h-[92vh] w-full flex-col rounded-t-3xl bg-surface shadow-2xl sm:rounded-3xl', wide ? 'sm:max-w-4xl' : 'sm:max-w-lg')}>
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-black/5" aria-label="Close">✕</button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div data-modal-footer className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}
export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="no-print -mx-1 mb-4 flex gap-1 overflow-x-auto px-1 pb-1">
      {tabs.map((t) => { const [k, l, n] = Array.isArray(t) ? t : [t, t]; return (
        <button key={k} onClick={() => onChange(k)} className={cx('whitespace-nowrap rounded-full px-4 py-2 text-sm font-semibold transition', value === k ? 'bg-ink text-white' : 'bg-white text-ink-2 ring-1 ring-line hover:bg-surface-2')}>
          {l}{n !== undefined && <span className={cx('ml-2 rounded-full px-1.5 text-xs', value === k ? 'bg-white/20' : 'bg-surface-2')}>{n}</span>}
        </button>); })}
    </div>
  );
}

// ───────── responsive data table (table on md+, cards on phones) ─────────
/**
 * Table with optional column sorting: give a column `sort: 'field'` and pass `sort` ('field' or '-field') and `onSort`.
 * Clicking a header sorts ascending, clicking it again sorts descending. On phones a "Sort by" select is shown instead.
 */
export function DataTable({ columns, rows, onRowClick, empty = 'No records', keyField = 'id', footer, sort, onSort }) {
  const sortable = onSort ? columns.filter((c) => c.sort) : [];
  const sortBar = sortable.length > 0 && (
    <div className="no-print mb-2 flex items-center justify-end gap-2 text-sm md:hidden">
      <label className="text-muted" htmlFor="dt-sort">Sort by</label>
      <select id="dt-sort" className="rounded-lg border border-line bg-surface px-2 py-1" value={sort || ''} onChange={(e) => onSort(e.target.value)}>
        <option value="">Default</option>
        {sortable.flatMap((c) => [<option key={c.sort} value={c.sort}>{c.label} ↑</option>, <option key={'-' + c.sort} value={'-' + c.sort}>{c.label} ↓</option>])}
      </select>
    </div>
  );
  if (!rows?.length) return <>{sortBar}<Card><Empty title={empty} /></Card></>;
  const head = (c) => {
    if (!onSort || !c.sort) return c.label;
    const active = sort === c.sort ? 'asc' : sort === '-' + c.sort ? 'desc' : null;
    return (
      <button type="button" className={cx('inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink', active && 'text-ink')} aria-label={`Sort by ${c.label}`}
        onClick={() => onSort(active === 'asc' ? '-' + c.sort : c.sort)}>
        {c.label}<span aria-hidden className="text-[10px]">{active === 'asc' ? '▲' : active === 'desc' ? '▼' : '↕'}</span>
      </button>
    );
  };
  return (
    <>{sortBar}
    <Card className="overflow-hidden">
      <div className="table-scroll hidden overflow-x-auto md:block">
        <table className="w-full min-w-full text-left text-sm">
          <thead className="bg-surface-2 text-xs uppercase tracking-wide text-muted">
            <tr>{columns.map((c) => <th key={c.key} aria-sort={sort === c.sort ? 'ascending' : sort === '-' + c.sort ? 'descending' : undefined} className={cx('whitespace-nowrap px-4 py-3 font-semibold', c.align === 'right' && 'text-right', c.className)}>{head(c)}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r[keyField]} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx(onRowClick && 'cursor-pointer hover:bg-primary-xl/60')}>
                {columns.map((c, i) => <td key={c.key} className={cx('px-4 py-3 align-top', c.align === 'right' ? 'whitespace-nowrap text-right tabular-nums' : i === 0 ? 'min-w-[11rem]' : 'min-w-[7.5rem]', c.className)}>{c.render ? c.render(r) : r[c.key] ?? '—'}</td>)}
              </tr>
            ))}
          </tbody>
          {footer && <tfoot className="bg-surface-2 font-semibold">{footer}</tfoot>}
        </table>
      </div>
      <ul className="divide-y divide-line md:hidden">
        {rows.map((r) => (
          <li key={r[keyField]} onClick={onRowClick ? () => onRowClick(r) : undefined} className={cx('px-4 py-3', onRowClick && 'active:bg-primary-xl')}>
            {columns.filter((c) => !c.hideMobile).map((c, i) => (
              <div key={c.key} className={cx('flex justify-between gap-3 py-0.5', i === 0 ? 'text-[15px] font-semibold text-ink' : 'text-sm')}>
                {i > 0 && <span className="shrink-0 text-muted">{c.label}</span>}
                <span className={cx('min-w-0', i > 0 && 'text-right')}>{c.render ? c.render(r) : r[c.key] ?? '—'}</span>
              </div>
            ))}
          </li>
        ))}
      </ul>
    </Card>
    </>
  );
}
export function Pager({ page, pages, total, onPage }) {
  if (!pages || pages <= 1) return total ? <div className="mt-3 text-xs text-muted">{total} record(s)</div> : null;
  return (
    <div className="no-print mt-3 flex items-center justify-between text-sm">
      <span className="text-muted">{total} records · page {page} of {pages}</span>
      <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button><Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button></div>
    </div>
  );
}
export const DL = ({ items }) => (
  <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
    {items.filter(Boolean).map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-xs font-semibold uppercase tracking-wide text-muted">{k}</dt><dd className="mt-0.5 break-words text-[15px] text-ink">{v === '' || v === null || v === undefined ? '—' : v}</dd></div>)}
  </dl>
);

// ───────── toasts & confirm ─────────
const ToastCtx = createContext(null);
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((msg, tone = 'ok') => { const id = Math.random(); setItems((s) => [...s, { id, msg, tone }]); setTimeout(() => setItems((s) => s.filter((x) => x.id !== id)), tone === 'bad' ? 6000 : 3500); }, []);
  const api = useMemo(() => Object.assign((m) => push(m, 'ok'), { error: (e) => push(e?.message || String(e), 'bad'), info: (m) => push(m, 'info') }), [push]);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 lg:bottom-6" aria-live="polite">
        {items.map((t) => <div key={t.id} className={cx('pointer-events-auto max-w-md rounded-2xl px-4 py-3 text-sm font-medium text-white shadow-lg', t.tone === 'bad' ? 'bg-bad' : t.tone === 'info' ? 'bg-ink' : 'bg-primary-d')}>{t.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
/** Generic async loader: { data, error, loading, reload }. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try { const data = await fn(); if (n === seq.current) setState({ data, error: null, loading: false }); }
    catch (error) { if (n === seq.current) setState((s) => ({ ...s, error, loading: false })); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload, setData: (d) => setState((s) => ({ ...s, data: typeof d === 'function' ? d(s.data) : d })) };
}
/** Browser geolocation (optional; never blocks the action). */
export function getPosition(timeout = 6000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({});
    navigator.geolocation.getCurrentPosition((p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6) }), () => resolve({}), { timeout, maximumAge: 60000, enableHighAccuracy: true });
  });
}
