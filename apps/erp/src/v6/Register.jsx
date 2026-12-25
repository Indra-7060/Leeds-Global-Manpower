import { useEffect, useMemo, useRef, useState } from 'react';
import { DOMESTIC_TABS, FILTER_KEYS, JOB_EXPERIENCE, JOB_ORDER_HIDDEN, OPTIONS, SCHEMAS, STAGE_BUTTONS, STATUSES, isDateField } from './schema';
import { addMonths, downloadCsv, downloadText, norm, parseCsv, readWorkbook, today, val } from './util';
import { blankRow, linkedOps, roleRecords } from './logic';
import { fields, useV6 } from './store';
import { JobOrderForm } from './JobOrderForm';
import { CARDS, VisitingCards, agencyDocsOf, cardsOf, saveCards } from './VisitingCards';
import { NextAction } from './NextAction';
import { JO_DOCS, JobOrderDocs, docsOf } from './JobOrderDocs';
import { AGE_FIELD, AGE_LABEL, AGE_OPTIONS, ageError, ageShown } from './AgeRange';
import { AGENCY_DOCS, AGENCY_ID, TERMS_FLAG, TermsBox, agencyChoices, agencyFits, agencyIdFor, differing, termsFrom } from './OrderParts';
import { useAuth, useToast } from '@lgm/shared';
import { ApprovalBadge, SALES_OPTIONS, SALES_PAGES, dueOf, fmtWhen, knownCompanies, visitOf } from './sales';
import { PendingApprovals, useDecide } from './SalesPages';
import { LP, PR_COLUMNS, PR_PAGES, PlacementForm, ProfessionalExtras, RequirementForm, prCell } from './Professional';
import { LINK as VP_LINK, VP_BLANK, VisaAddForm, VpFilters, VpImport, VpLinked, vpMatch } from './VisaProcessing';

/** <dialog> opened as a modal, like the prototype's editor. */
export function Dialog({ open, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} onCancel={(e) => { e.preventDefault(); onClose(); }}>{open && children}</dialog>;
}

/** Choices of a field on a register (null = free text). */
export function fieldOptions(db, page, h) {
  if (h === 'Nationality' || h === 'Country') return db['Nationality Master'].filter((r) => r.Status === 'Active').map((r) => r.Nationality);
  if (h === 'Trade') return [...new Set(db['Trade Master'].filter((r) => r.Status === 'Active').map((r) => r.Trade))];
  // On the agency registers themselves "Agency" is the agency's own name (typed), not a choice of existing agencies.
  if (h === 'Agency' && (page === 'Agencies' || page === 'Domestic Agencies')) return null;
  if (h === 'Agency') return DOMESTIC_TABS.includes(page) ? db['Domestic Agencies'].map((x) => x.Agency) : db.Agencies.map((x) => x.Agency);
  if (h === 'Status') return STATUSES[page] ?? null;
  if (page === 'Job Orders' && h === 'Experience') return JOB_EXPERIENCE;
  if (page === 'Job Orders' && h === AGE_FIELD) return AGE_OPTIONS;
  return OPTIONS[h] ?? null;
}

/** One form control as the prototype renders it: a select with the current value first, a date picker, or a text box. */
export function Control({ db, page, h, value, onChange, isNew, readOnly, options, placeholder: ph, ...p }) {
  const o = options ?? fieldOptions(db, page, h);
  const placeholder = ph ?? (page === 'Job Orders' && h === 'Experience' ? 'Select Experience' : page === 'Job Orders' && h === AGE_FIELD ? 'Select Age' : '');
  if (o) return <select value={value} onChange={(e) => onChange(e.target.value)} {...p}>{[...new Set([...(placeholder ? [''] : []), value || '', ...o])].map((v) => <option key={v} value={v}>{v || placeholder}</option>)}</select>;
  const date = isDateField(h) && (!value || /^\d{4}-\d{2}-\d{2}$/.test(value));
  const max = page === 'Sales CRM' && h === 'Visit date' ? today() : undefined;
  return <input type={date ? 'date' : 'text'} value={value} max={max} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} {...p} data-new={isNew ? '1' : undefined} />;
}

/** Client change: not shown on the Daily Visits form; values already saved on a visit are kept as they are. */
const VISIT_HIDDEN = ['Conversion approval', 'Documents'];
/** Client change: "Documents" (names only) removed from these Sales forms, lists and views; saved text is kept on the server. */
const NO_DOCS = ['Sales Contacts', 'Follow-up Reminders', 'Converted Clients'];
/** Job Orders: the "Upload Documents" section (four document files) replaces the generic attachment on the form and view. */
const shownFields = (page) => SCHEMAS[page].filter((h) => !(page === 'Sales CRM' && VISIT_HIDDEN.includes(h)) && !([...NO_DOCS, 'Job Orders'].includes(page) && h === 'Documents'));
/** Edit form fields: Job Orders also leaves out the trade terms the client removed (their stored values are kept on save). */
const formFields = (page) => shownFields(page).filter((h) => !(page === 'Job Orders' && JOB_ORDER_HIDDEN.includes(h)));
const sameText = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

/** Visa Processing entries linked to a job order line: these follow the order (choose the order again to change them). */
const VP_LOCKED = ['Candidate ID', 'Company', 'Division', 'Order ID', 'Trade', 'Nationality', 'Agency'];
const WARRANTY_PAIR = { 'Domestic Warranty': ['Start date', 'Expiry date'], 'Domestic Recruitment': ['Warranty start', 'Warranty expiry'] };

export function EditDialog({ page, row, scopeCompany, onClose }) {
  const { db, commit, api, sales: S, salesCall, remove } = useV6();
  const { user } = useAuth();
  const toast = useToast();
  const isNew = !row;
  const sales = SALES_PAGES.includes(page);
  const isExec = user?.role === 'mkt_exec';
  // Change #4: the executive is chosen by account (user id); an executive's own entries stay assigned to them.
  const execField = sales && page !== 'Sales Team' && SCHEMAS[page].includes('Executive');
  const [execId, setExecId] = useState(() => Number(row?.['Executive ID']) || (isNew && isExec ? user.id : ''));
  const execChoices = [...(S?.users ?? []), ...(row?.['Executive ID'] && !(S?.users ?? []).some((u) => u.id === Number(row['Executive ID'])) ? [{ id: Number(row['Executive ID']), name: row.Executive }] : [])];
  // Change #5: a reminder made from a visit follows that visit (company, contact, executive, next action, date are changed there)
  const linked = page === 'Follow-up Reminders' && !!row?.['Visit ref'];
  const LOCKED = { 'Follow-up Reminders': linked ? ['Company', 'Executive', 'Contact', 'Next action', 'Reminder'] : [], 'Converted Clients': ['Approval', 'Conversion date'], 'Sales Contacts': ['Visiting card'] };
  const vpLinked = page === 'Visa Processing' && !!row?.[VP_LINK.line];
  const locked = (h) => (sales && (LOCKED[page] ?? []).includes(h)) || (vpLinked && VP_LOCKED.includes(h));
  const visits = page === 'Sales CRM'; // Change #1: visiting card upload replaces the card text and "Attach documents"
  const [cards, setCards] = useState(() => cardsOf(row));
  const jobOrder = page === 'Job Orders';
  const [docs, setDocs] = useState(() => docsOf(row));
  // client change #11: Terms & Conditions checkbox for the whole order; the agency is this trade's own dropdown (prototype V6.14)
  const orderLines = jobOrder && row ? db['Job Orders'].filter((x) => x.id !== row.id && sameText(x.Company, row.Company) && sameText(x['Order ID'], row['Order ID'])) : [];
  const [applyAll, setApplyAll] = useState(() => row?.[TERMS_FLAG] === 'Yes');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [v, setV] = useState(() => {
    const init = blankRow(page, row ?? {});
    if (isNew && page === 'Sales CRM') init['Visit date'] = today();
    if (isNew && page === 'Follow-up Reminders') init.Status = 'Open';
    if (isNew && scopeCompany && 'Company' in init) init.Company = scopeCompany;
    const pair = WARRANTY_PAIR[page];
    if (pair && init[pair[0]]) init[pair[1]] = addMonths(init[pair[0]], 9);
    return init;
  });
  const files = useRef(null);
  /** Job Orders: as in the prototype, a new nationality clears an agency that does not recruit from it. */
  const setField = (h, x) => {
    set(h, x);
    if (jobOrder && h === 'Nationality' && v.Agency && !agencyFits(db, v.Agency, x)) set('Agency', '');
  };
  const set = (h, x) => setV((s) => {
    const n = { ...s, [h]: x }, pair = WARRANTY_PAIR[page];
    if (pair && h === pair[0]) n[pair[1]] = addMonths(x, 9);
    return n;
  });
  const save = async (e) => {
    e.preventDefault();
    const r = { ...v };
    const names = [...(files.current?.files ?? [])].map((f) => f.name);
    if (names.length) r.Documents = [r.Documents, ...names].filter(Boolean).join('; ');
    if (uploading) { window.alert('Wait for the document upload to finish.'); return; }
    if (jobOrder) {
      const bad = ageError(r[AGE_FIELD], row?.[AGE_FIELD]);
      if (bad) { window.alert(bad); return; }
      delete r['Min age']; delete r['Max age'];
      const unchanged = row && r.Agency === row.Agency && r.Nationality === row.Nationality; // an older line is left as it was
      if (!unchanged && !agencyFits(db, r.Agency, r.Nationality)) { window.alert(`"${r.Agency}" does not recruit from ${r.Nationality}. Select another agency for this trade.`); return; }
      if (applyAll && differing(r, orderLines).length && !window.confirm(`Saving applies these terms to the other ${orderLines.length} trade(s) of this order, replacing their own terms. Continue?`)) return;
    }
    if (page === 'Domestic Warranty' && (!r['File ID'] || db[page].some((x) => x.id !== row?.id && x['File ID'] === r['File ID']))) { window.alert('Enter a unique worker file ID.'); return; }
    setSaving(true);
    if (visits) {
      try {
        const list = await saveCards(api, cards);
        setCards(list.map((c, i) => ({ ...cards[i], ...c, file: undefined }))); // a retry after a failed save does not upload again
        r[CARDS] = list;
        r['Visiting card'] = list.map((c) => c.name).join('; ');
      } catch (err) { window.alert(err.message); setSaving(false); return; }
    }
    if (sales) { // server rules: validation, duplicates, assignment, linked contact / reminder
      if (execField) r['Executive ID'] = Number(execId) || undefined;
      const ok = await salesCall('save', { page, id: row?.id, data: r });
      setSaving(false);
      if (ok) { toast(`${page === 'Sales CRM' ? 'Visit' : 'Record'} ${isNew ? 'added' : 'updated'}`); onClose(); }
      return;
    }
    const siblings = [];
    if (jobOrder) { // documents, agency and the terms checkbox belong to the order: every trade line of the same company + order ID gets them
      // the agency is this trade line's own; the four documents and the terms checkbox are the order's
      Object.assign(r, { [JO_DOCS]: docs, [TERMS_FLAG]: applyAll ? 'Yes' : '' });
      const agencyId = r.Agency === row?.Agency && r.Nationality === row?.Nationality && row?.[AGENCY_ID] ? row[AGENCY_ID] : agencyIdFor(db, r.Agency, r.Nationality);
      if (agencyId) r[AGENCY_ID] = agencyId; else delete r[AGENCY_ID];
      if (row?.[AGENCY_DOCS]?.length) r[AGENCY_DOCS] = row[AGENCY_DOCS]; // agency documents saved earlier are kept as they are
      for (const x of orderLines) {
        const d = { ...fields(x), ...(applyAll ? termsFrom(r, x) : {}), [JO_DOCS]: docs, [TERMS_FLAG]: applyAll ? 'Yes' : '' };
        if (JSON.stringify(d) !== JSON.stringify(fields(x))) siblings.push({ op: 'update', id: x.id, data: d });
      }
      // this line's automatic allocation follows its agency and quantity; split allocations made by the old form are left as they are
      if (row) {
        const mine = db['Agency Allocations'].filter((a) => sameText(a.Company, row.Company) && sameText(a['Order ID'], row['Order ID']) && a.Trade === row.Trade && a.Nationality === row.Nationality && sameText(a.Agency, row.Agency));
        const others = db['Agency Allocations'].filter((a) => sameText(a.Company, row.Company) && sameText(a['Order ID'], row['Order ID']) && a.Trade === row.Trade && a.Nationality === row.Nationality && !sameText(a.Agency, row.Agency));
        const single = mine.length === 1 && !others.length ? mine[0] : null;
        const moved = !sameText(row.Agency, r.Agency) || row.Trade !== r.Trade || row.Nationality !== r.Nationality || String(row.Quantity) !== String(r.Quantity);
        if (single && moved && r.Agency) siblings.push({ op: 'update', id: single.id, data: { ...fields(single), Agency: r.Agency, Trade: r.Trade, Nationality: r.Nationality, 'Allocated quantity': String(single['Allocated quantity']) === String(row.Quantity) ? String(r.Quantity) : single['Allocated quantity'] } });
        else if (single && !r.Agency) r.__dropAllocation = single.id;
        else if (!mine.length && !others.length && r.Agency && moved) siblings.push({ op: 'create', register: 'Agency Allocations', data: { Company: r.Company, Division: r.Division, 'Order ID': r['Order ID'], Nationality: r.Nationality, Trade: r.Trade, Agency: r.Agency, 'Allocated quantity': String(r.Quantity), Documents: '' } });
      }
    }
    const dropAllocation = r.__dropAllocation; delete r.__dropAllocation;
    const ops = [isNew ? { op: 'create', register: page, data: r } : { op: 'update', id: row.id, data: r }, ...siblings, ...linkedOps(db, page, r)];
    const ok = await commit(ops, { register: page, action: isNew ? 'Added' : 'Edited', record: val(r, SCHEMAS[page][0]) });
    if (ok && dropAllocation) await remove(dropAllocation, 'Agency removed from the job order line', `${r.Company} / ${r['Order ID']} / ${r.Trade}`); // goes to the Recycle Bin
    setSaving(false);
    if (ok) onClose();
  };
  const pair = WARRANTY_PAIR[page];
  const companyList = sales && ['Sales Contacts', 'Follow-up Reminders'].includes(page) && !locked('Company');
  const field = (h) => {
    if (visits && h === 'Visiting card') return <VisitingCards key={h} items={cards} onChange={setCards} />;
    if (sales && h === 'Next action' && !locked(h)) return <div key={h} className="na-field"><span>{h}</span><NextAction value={v[h]} onChange={(x) => set(h, x)} /></div>; // client change: suggestions or free text
    if (execField && h === 'Executive') {
      return (
        <label key={h}>{h}
          <select value={execId} disabled={isExec || locked(h)} onChange={(e) => setExecId(e.target.value)}>
            <option value="">{page === 'Sales CRM' ? 'Select executive' : '—'}</option>
            {execChoices.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      );
    }
    if (page === 'Job Orders' && h === AGE_FIELD) return <label key={h}>{AGE_LABEL}<Control db={db} page={page} h={h} value={v[h]} onChange={(x) => set(h, x)} /></label>;
    const ro = pair?.[1] === h || locked(h);
    return <label key={h}>{h}<Control db={db} page={page} h={h} value={v[h]} isNew={isNew} readOnly={ro} disabled={ro && !!(SALES_OPTIONS[page]?.[h] || fieldOptions(db, page, h))} list={companyList && h === 'Company' ? 'sales-companies' : undefined} options={sales ? SALES_OPTIONS[page]?.[h] : jobOrder && h === 'Agency' ? agencyChoices(db, v.Nationality, row && v.Nationality === row.Nationality ? row.Agency : '') : undefined} placeholder={jobOrder && h === 'Agency' ? 'Select agency' : undefined} onChange={(x) => setField(h, x)} /></label>;
  };
  return (
    <form onSubmit={save}>
      <h2>{(isNew ? 'Add ' : 'Edit ') + page}</h2>
      {vpLinked && <p className="note">Candidate ID, company, order, trade, nationality and agency come from the job order line chosen when the candidate was added.</p>}
      {linked && <p className="note">This reminder comes from a Daily Visit: change its date, next action or contact on the visit. Here you can mark it Done or Cancelled.</p>}
      <div className="fields">{formFields(page).map(field)}</div>
      {companyList && <datalist id="sales-companies">{knownCompanies(db).map((c) => <option key={c} value={c} />)}</datalist>}
      {jobOrder && <TermsBox checked={applyAll} onChange={setApplyAll} note={applyAll && orderLines.length ? `On save, this trade's terms are used for the other ${orderLines.length} trade(s) of this order.` : ''} />}
      {jobOrder && <JobOrderDocs value={docs} onChange={setDocs} onBusy={setUploading} />}
      {!visits && !jobOrder && !NO_DOCS.includes(page) && <p><label>Attach documents (names only) <input type="file" ref={files} multiple /></label></p>}
      <div className="toolbar"><button className="primary" type="submit" disabled={saving || uploading}>{saving ? 'Saving…' : uploading ? 'Uploading…' : 'Save record'}</button><button type="button" onClick={onClose}>Cancel</button></div>
    </form>
  );
}

/** Excel job order import (V6.7): header aliases, checked against the masters, then reviewed in the multi-trade form. */
async function parseOrderWorkbook(db, file) {
  const a = await readWorkbook(file);
  const aliases = { Trade: ['trade', 'category', 'profession', 'position', 'jobtitle'], Quantity: ['quantity', 'qty', 'visas', 'required'], Salary: ['salary', 'basic', 'basicsalary', 'basicqar'], Food: ['food', 'allowance', 'foodallowance'], Nationality: ['nationality', 'natilonality', 'country'], Agency: ['agency', 'recruitmentagency'], 'Selection method': ['interviewmode', 'selectionmethod', 'interview'] };
  const h = (a.shift() ?? []).map(norm), map = {};
  for (const [k, vs] of Object.entries(aliases)) map[k] = vs.map((x) => h.indexOf(x)).find((i) => i >= 0);
  if (h.includes('category')) map.Trade = h.indexOf('category');
  if (map.Trade === undefined || map.Quantity === undefined) throw Error('Trade/category and quantity headers required');
  const rows = a.filter((r) => r[map.Trade] && norm(r[map.Trade]) !== 'total').map((r) => Object.fromEntries(Object.entries(map).map(([k, i]) => [k, i === undefined ? '' : String(r[i] ?? '')])));
  if (!rows.length) throw Error('No trade rows');
  for (const r of rows) {
    let t = db['Trade Master'].find((x) => norm(x.Trade) === norm(r.Trade) || norm(x.Trade) + 's' === norm(r.Trade));
    if (!t && ['labor', 'labour'].includes(norm(r.Trade))) t = { Trade: 'Labour' };
    if (!t) throw Error('Unknown trade: ' + r.Trade);
    r.Trade = t.Trade;
    if (!Number.isInteger(+r.Quantity) || +r.Quantity <= 0) throw Error('Invalid quantity: ' + r.Trade);
    if (r.Nationality) { const n = db['Nationality Master'].find((x) => norm(x.Nationality) === norm(r.Nationality)); if (!n) throw Error('Unknown nationality: ' + r.Nationality); r.Nationality = n.Nationality; }
    if (r.Agency) { const ag = db.Agencies.find((x) => norm(x.Agency) === norm(r.Agency) && x.Country === r.Nationality && x.Division !== 'Domestic'); if (!ag) throw Error('Agency / nationality mismatch: ' + r.Agency); r.Agency = ag.Agency; }
    if (norm(r.Food) === 'provided') r.Food = 'Food provided';
  }
  return rows;
}

export function Register({ page, role, scopeCompany, scoped, onShow, addRef }) {
  const { db, commit, remove, canRemove, sales: S, salesCall } = useV6();
  const toast = useToast();
  const schema = SCHEMAS[page];
  const cols = schema.filter((h) => !(NO_DOCS.includes(page) && h === 'Documents')); // list columns (CSV template / import / export keep the full schema)
  const prCols = PR_COLUMNS[page]; // Professional Recruitment lists (client change): their own columns
  const sales = SALES_PAGES.includes(page); // Change #4: Sales CRM pages get View, sorting, pages and messages
  const converted = page === 'Converted Clients', reminders = page === 'Follow-up Reminders';
  const decideFor = useDecide();
  const noAdd = converted; // conversion requests come from Convert on a Green flag visit
  const vp = page === 'Visa Processing'; // client request: Order ID based Add Record, Excel import and its own filters
  const [filters, setFilters] = useState(() => (vp ? { ...VP_BLANK } : {}));
  const [importing, setImporting] = useState(false);
  // Change #5: Today / Upcoming / Overdue (reminders) and a date range (reminder date / conversion date)
  const dateKey = reminders ? 'Reminder' : converted ? 'Conversion date' : null;
  const [due, setDue] = useState('');
  const [range, setRange] = useState({ from: '', to: '' });
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(null); // { h, dir: 1 | -1 }
  const [pageNo, setPageNo] = useState(0);
  const [viewing, setViewing] = useState(null);
  const [busy, setBusy] = useState(null);
  const [editing, setEditing] = useState(null); // { row } | { row: null } | { multi: lines? }
  const importer = useRef(null), xfile = useRef(null);
  useEffect(() => { if (addRef) addRef.current = () => setEditing({ row: null }); });
  const keys = vp ? [] : [...FILTER_KEYS.filter((k) => schema.includes(k) && !(sales && k === 'Company' && page !== 'Sales Contacts')), ...(converted ? ['Approval'] : [])];
  const filtering = keys.some((k) => filters[k]) || due || range.from || range.to || q;
  const clearAll = () => { setFilters({}); setDue(''); setRange({ from: '', to: '' }); setQ(''); };
  const choices = (k) => [...new Set(db[page].map((r) => val(r, k)).filter(Boolean))];
  const records = useMemo(() => roleRecords(db, page, role)
    .filter((r) => keys.every((k) => !filters[k] || val(r, k) === filters[k]))
    .filter((r) => !vp || vpMatch(db, r, filters))
    .filter((r) => !scopeCompany || !scoped || !schema.includes('Company') || val(r, 'Company') === scopeCompany)
    .filter((r) => !due || dueOf(r) === due)
    .filter((r) => !dateKey || ((!range.from || val(r, dateKey) >= range.from) && (!range.to || (val(r, dateKey) && val(r, dateKey) <= range.to)))), [db, page, role, filters, scopeCompany, scoped, due, range]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = records.filter((r) => (prCols ? Object.values(r).filter((x) => typeof x !== 'object') : schema.map((h) => val(r, h))).join(' ').toLowerCase().includes(q.toLowerCase()));
  const sorted = sort ? [...found].sort((a, b) => sort.dir * String(val(a, sort.h)).localeCompare(String(val(b, sort.h)), undefined, { numeric: true, sensitivity: 'base' })) : found;
  const PER = 20, pages = Math.max(1, Math.ceil(sorted.length / PER)), at = Math.min(pageNo, pages - 1);
  const shown = sales ? sorted.slice(at * PER, at * PER + PER) : found;
  useEffect(() => { setPageNo(0); }, [q, filters, sort, due, range]);
  const sortBy = (h) => sales && setSort((s) => (s?.h === h ? (s.dir === 1 ? { h, dir: -1 } : null) : { h, dir: 1 }));
  const stageKey = schema.includes('Status') ? 'Status' : schema.includes('Outcome') ? 'Outcome' : null;
  const stageButtons = page === 'Visa Processing' || page === 'Domestic Visa';

  const download = (template) => downloadCsv(page + (template ? ' template' : '') + '.csv', [schema, ...(template ? [] : records.map((r) => schema.map((h) => val(r, h))))]);
  const importCsv = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    const rows = parseCsv(await f.text());
    e.target.value = '';
    if (rows[0]?.join('|') !== schema.join('|') || rows.slice(1).some((r) => r.length !== schema.length)) { window.alert('Use the matching template.'); return; }
    const data = rows.slice(1).map((r) => Object.fromEntries(schema.map((h, j) => [h, r[j]])));
    if (!window.confirm('Append ' + data.length + ' records?')) return;
    if (sales) { // Change #4: the server applies the form's rules to every row (and, for visits, the contact / reminder updates)
      const res = await salesCall('import', { page, rows: data });
      if (!res) return;
      const lines = res.rejected.slice(0, 15).map((x) => `Row ${x.row}: ${x.errors.join(' ')}`);
      window.alert(`Imported ${res.imported} of ${data.length} row(s).` + (res.rejected.length ? `\n${res.rejected.length} row(s) rejected:\n${lines.join('\n')}${res.rejected.length > 15 ? '\n…' : ''}` : ''));
      if (res.imported) toast(`${res.imported} record(s) imported`);
      return;
    }
    await commit(data.map((d) => ({ op: 'create', register: page, data: d })));
  };
  /** A visit with a Pending conversion request cannot be removed (also refused by the server). */
  const pendingFor = (r) => page === 'Sales CRM' && db['Converted Clients'].some((x) => (x.Approval || 'Pending') === 'Pending' && (Number(x['Visit ID']) === r.id || (r['Visit ref'] && x['Visit ref'] === r['Visit ref'])));
  const removeRow = async (r) => {
    if (pendingFor(r)) { window.alert('This visit cannot be removed while a conversion approval is pending.'); return; }
    const reason = window.prompt('Reason for removal');
    if (reason && await remove(r.id, reason, val(r, schema[0])) && sales) toast('Record removed — it can be restored from the Recycle Bin');
  };
  /** Convert (confirmed workflow): Green flag visit → Pending request for Management approval; no recruitment client yet. */
  const convert = async (r) => {
    if (busy || !window.confirm(`Submit ${r.Company} for conversion? Management will approve or reject the request; the recruitment client is created only after approval.`)) return;
    setBusy(r.id);
    const res = await salesCall(`convert/${r.id}`, {});
    setBusy(null);
    if (res) toast(`${r.Company} submitted for approval`);
  };
  const resubmitRow = async (r) => {
    if (busy || !window.confirm(`Resubmit ${r.Company} for approval?`)) return;
    setBusy(r.id);
    const res = await salesCall(`conversions/${r.id}/resubmit`, {});
    setBusy(null);
    if (res) toast(`${r.Company} resubmitted for approval`);
  };
  const requestOf = (r) => db['Converted Clients'].find((x) => String(x.Company).trim().toLowerCase() === String(r.Company).trim().toLowerCase());
  const canWriteSales = !!S;
  const importOrders = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const rows = await parseOrderWorkbook(db, f);
      setEditing({ multi: rows });
      window.alert('Imported ' + rows.length + ' trade rows. Review all fields, enter company and order ID, then save.');
    } catch (err) { window.alert(err.message); }
  };

  const statusOptions = stageButtons ? [...new Set([...choices('Status'), ...STAGE_BUTTONS])] : null;
  return (
    <>
      {converted && S?.canApprove && <PendingApprovals />}
      <div className="panel">
        {['Job Orders', 'Interview Register', 'Agency Allocations'].includes(page) && (
          <div className="toolbar"><b>Job order details:</b> <button onClick={() => onShow('Job Orders')}>Requirements</button> <button onClick={() => onShow('Interview Register')}>Interviews</button> <button onClick={() => onShow('Agency Allocations')}>Agency allocations</button></div>
        )}
        <div className="toolbar">
          {!noAdd && <><button className="primary" onClick={() => setEditing(page === 'Job Orders' ? { multi: null } : { row: null })}>+ Add record</button>
          {vp && <button className="primary" onClick={() => setImporting(true)}>Import Excel (.xlsx)</button>}
          <button onClick={() => importer.current.click()}>Import CSV</button></>}
          <button onClick={() => download(true)}>Template</button>
          <button onClick={() => download(false)}>Export CSV</button>
          <input placeholder="Search records" value={q} onChange={(e) => setQ(e.target.value)} />
          <input type="file" accept=".csv" hidden ref={importer} onChange={importCsv} />
        </div>
        {vp && <VpFilters db={db} rows={roleRecords(db, page, role)} f={filters} set={(k, x) => setFilters((s) => ({ ...s, [k]: x }))} clear={() => setFilters({ ...VP_BLANK })} />}
        <div className="toolbar" id="filters">
          {keys.map((k) => (
            <select key={k} value={filters[k] ?? ''} onChange={(e) => setFilters((s) => ({ ...s, [k]: e.target.value }))}>
              <option value="">All {k}</option>
              {(k === 'Status' && statusOptions ? statusOptions : (sales && (SALES_OPTIONS[page]?.[k] ?? (k === 'Approval' ? ['Pending', 'Approved', 'Rejected'] : null))) || choices(k)).map((x) => <option key={x}>{x}</option>)}
            </select>
          ))}
          {reminders && <select value={due} onChange={(e) => setDue(e.target.value)}><option value="">All due dates</option>{['Overdue', 'Today', 'Upcoming'].map((x) => <option key={x}>{x}</option>)}</select>}
          {dateKey && <label className="range">{dateKey} from <input type="date" value={range.from} onChange={(e) => setRange((x) => ({ ...x, from: e.target.value }))} /> to <input type="date" value={range.to} onChange={(e) => setRange((x) => ({ ...x, to: e.target.value }))} /></label>}
          {sales && filtering && <button onClick={clearAll}>Clear filters</button>}
        </div>
        {stageButtons && <div className="toolbar">{STAGE_BUTTONS.map((s) => <button key={s} onClick={() => setFilters((f) => ({ ...f, Status: s }))}>{s}</button>)}</div>}
        <div className="cards">
          <div className="card">Records<b>{records.length}</b></div>
          {stageKey && choices(stageKey).map((s) => (
            <div key={s} className="card" style={{ cursor: 'pointer' }} onClick={() => (vp || keys.includes(stageKey)) && setFilters((f) => ({ ...f, [stageKey]: s }))}>{s}<b>{records.filter((r) => val(r, stageKey) === s).length}</b></div>
          ))}
        </div>
        <div className={sales ? 'table-wrap' : undefined}>
          <table>
            <thead><tr>{prCols ? prCols.map(([h, l]) => <th key={h}>{l ?? h}</th>) : cols.map((h) => <th key={h} onClick={() => sortBy(h)} style={sales ? { cursor: 'pointer', userSelect: 'none' } : undefined} title={sales ? 'Sort' : undefined}>{h}{sort?.h === h ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</th>)}<th>Actions</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  {prCols ? prCols.map(([h]) => <td key={h}>{prCell(db, page, r, h)}</td>) : cols.map((h) => <td key={h}>{converted && h === 'Approval'
                    ? <><ApprovalBadge value={r.Approval} />{r.Approval === 'Rejected' && r['Rejection reason'] && <small className="appr-reason">{r['Rejection reason']}</small>}</>
                    : reminders && h === 'Reminder' && dueOf(r) && dueOf(r) !== 'Upcoming' ? <>{val(r, h)} <small className={'due due-' + dueOf(r).toLowerCase()}>{dueOf(r)}</small></>
                      : page === 'Job Orders' && h === AGE_FIELD ? ageShown(val(r, h)) : val(r, h)}</td>)}
                  <td>
                    {(sales || page === 'Job Orders' || prCols || vp) && <><button onClick={() => setViewing({ page, row: r })}>View</button>{' '}</>}
                    {!(converted && r.Approval === 'Approved') && <><button onClick={() => setEditing({ row: r })}>Edit</button>{' '}</>}
                    {canRemove && <button className="danger" onClick={() => removeRow(r)}>Remove</button>}
                    {page === 'Sales CRM' && r.Outcome === 'Green flag' && (requestOf(r) && requestOf(r).Approval !== 'Rejected'
                      ? <> <ApprovalBadge value={requestOf(r).Approval} /></>
                      : <> <button disabled={busy === r.id} onClick={() => convert(r)}>{busy === r.id ? 'Submitting…' : 'Convert'}</button></>)}
                    {converted && S?.canApprove && (r.Approval || 'Pending') === 'Pending' && <> <button className="primary" onClick={() => decideFor(r, 'Approved')}>Approve</button> <button className="danger" onClick={() => decideFor(r, 'Rejected')}>Reject</button></>}
                    {converted && canWriteSales && r.Approval === 'Rejected' && <> <button disabled={busy === r.id} onClick={() => resubmitRow(r)}>Resubmit</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {sales && !shown.length && <p className="note" style={{ textAlign: 'center' }}>No records found.</p>}
          {sales && sorted.length > PER && (
            <div className="toolbar" style={{ justifyContent: 'flex-end', alignItems: 'center', marginTop: 10 }}>
              <span>{at * PER + 1}–{Math.min(sorted.length, at * PER + PER)} of {sorted.length}</span>
              <button disabled={at === 0} onClick={() => setPageNo(at - 1)}>‹ Previous</button>
              <button disabled={at >= pages - 1} onClick={() => setPageNo(at + 1)}>Next ›</button>
            </div>
          )}
        </div>
      </div>

      {page === 'Job Orders' && (
        <div className="toolbar">
          <button className="primary" onClick={() => xfile.current.click()}>Import Excel (.xlsx)</button>
          <input type="file" accept=".xlsx" hidden ref={xfile} onChange={importOrders} />
          <button onClick={() => downloadText('Job_Order_Template.csv', 'Trade,Quantity,Basic Salary,Food,Nationality,Agency,Interview Mode\nMason,25,1200,Food provided,Nepal,Blue Link,Direct interview')}>Download template (CSV)</button>
        </div>
      )}
      {vp && <Dialog open={importing} onClose={() => setImporting(false)}>{importing && <VpImport onClose={() => setImporting(false)} />}</Dialog>}
      <Dialog open={!!viewing} onClose={() => setViewing(null)}>
        {viewing && <ViewRecord page={viewing.page} row={viewing.row} onClose={() => setViewing(null)} onOpen={(p, x) => setViewing({ page: p, row: x })}
          onEdit={viewing.page !== page || (converted && viewing.row.Approval === 'Approved') ? null : () => { setEditing({ row: viewing.row }); setViewing(null); }} />}
      </Dialog>
      <Dialog open={!!editing} onClose={() => setEditing(null)}>
        {editing && ('multi' in editing
          ? <JobOrderForm key={JSON.stringify(editing.multi)} imported={editing.multi} scopeCompany={scoped ? scopeCompany : ''} onClose={() => setEditing(null)} />
          : vp && !editing.row ? <VisaAddForm onClose={() => setEditing(null)} />
          : page === 'Local Requirements' ? <RequirementForm key={editing.row?.id ?? 'new'} row={editing.row} onClose={() => setEditing(null)} />
          : page === LP ? <PlacementForm key={editing.row?.id ?? 'new'} row={editing.row} onShow={(p) => { setEditing(null); onShow(p); }} onClose={() => setEditing(null)} />
          : <EditDialog key={editing.row?.id ?? 'new'} page={page} row={editing.row} scopeCompany={scoped ? scopeCompany : ''} onClose={() => setEditing(null)} />)}
      </Dialog>
    </>
  );
}

/** Domestic register export (Domestic Reports): every entry of a register. */
export const exportRegister = (db, page, role) => {
  const schema = SCHEMAS[page];
  downloadCsv(page + '.csv', [schema, ...roleRecords(db, page, role).map((r) => schema.map((h) => val(r, h)))]);
};

const HISTORY = ['Submitted by', 'Submitted at', 'Approved by', 'Approved at', 'Rejected by', 'Rejected at', 'Rejection reason'];
const Item = ({ h, children }) => <div style={{ display: 'grid', gap: 4 }}><small style={{ color: '#65778b' }}>{h}</small><b style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{children || '—'}</b></div>;

/**
 * Change #4 / #5 — read-only view of a Sales entry: Daily Visits show their visiting cards, Sales Contacts the cards of their
 * visits, reminders and conversion requests link to the visit they came from, conversion requests show their approval history.
 */
export function ViewRecord({ page, row, onClose, onEdit, onOpen, actions }) {
  const { db } = useV6();
  const schema = shownFields(page);
  const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
  const cards = page === 'Sales CRM' ? cardsOf(row)
    : page === 'Sales Contacts' ? db['Sales CRM'].filter((x) => same(x.Company, row.Company) && same(x.Contact, row.Contact)).flatMap(cardsOf).filter((c, i, l) => l.findIndex((y) => y.id === c.id) === i)
      : [];
  const visit = ['Follow-up Reminders', 'Converted Clients'].includes(page) ? visitOf(db, row) : null;
  const contactVisits = page === 'Sales Contacts' ? db['Sales CRM'].filter((x) => same(x.Company, row.Company) && same(x.Contact, row.Contact)) : [];
  return (
    <div>
      <h2>{page === 'Sales CRM' ? 'Daily Visit' : page} — {val(row, schema[0]) || 'Record'}</h2>
      <div className="fields">
        {schema.filter((h) => !(['Sales CRM', 'Sales Contacts'].includes(page) && h === 'Visiting card') && !(page === 'Job Orders' && JOB_ORDER_HIDDEN.includes(h) && !String(row[h] ?? '').trim())
          && !(PR_PAGES.includes(page) && ['Experience', 'Fee multiplier', 'Documents', 'Salary basis amount', 'Candidate ID', 'Payment days', 'Fee basis'].includes(h) && !String(row[h] ?? '').trim())
          && !(PR_PAGES.includes(page) && ['Payment days', 'Fee basis'].includes(h))).map((h) => (
          <Item key={h} h={page === 'Job Orders' && h === AGE_FIELD ? AGE_LABEL : page === LP && h === 'Joining date' ? 'Actual joining date' : page === LP && h === 'Order ID' ? 'Requirement reference' : h}>{page === 'Converted Clients' && h === 'Approval' ? <ApprovalBadge value={row.Approval} /> : page === 'Job Orders' && h === AGE_FIELD ? ageShown(val(row, h)) : val(row, h)}</Item>
        ))}
        {page === 'Converted Clients' && HISTORY.filter((h) => row[h]).map((h) => <Item key={h} h={h}>{h.endsWith(' at') ? fmtWhen(row[h]) : row[h]}</Item>)}
        {page === 'Follow-up Reminders' && dueOf(row) && <Item h="Due">{dueOf(row)}</Item>}
        {page === 'Job Orders' && <Item h="Terms & Conditions">{row[TERMS_FLAG] === 'Yes' ? 'The first trade\'s terms apply to all trades of this order' : 'Terms set for each trade'}</Item>}
        {page === 'Job Orders' && agencyDocsOf(row).length > 0 && <div style={{ gridColumn: '1/-1' }}><b>Agency documents{row.Agency ? ` — ${row.Agency}` : ''}</b><VisitingCards kind="agency" items={agencyDocsOf(row)} readOnly /></div>}
        {page === 'Job Orders' && <div style={{ gridColumn: '1/-1' }}><JobOrderDocs value={docsOf(row)} readOnly /></div>}
        {PR_PAGES.includes(page) && <ProfessionalExtras page={page} row={row} onOpen={onOpen} />}
        {page === 'Visa Processing' && <VpLinked row={row} />}
        {['Sales CRM', 'Sales Contacts'].includes(page) && (cards.length ? <VisitingCards items={cards} readOnly /> : <div style={{ gridColumn: '1/-1' }}><small style={{ color: '#65778b' }}>Visiting cards</small><div>—</div></div>)}
      </div>
      {contactVisits.length > 0 && (
        <div style={{ marginTop: 14 }}><small style={{ color: '#65778b' }}>Visits with this contact</small>
          {contactVisits.map((x) => <p key={x.id} style={{ margin: '6px 0' }}>{x['Visit date']} · {x.Executive} · {x.Outcome || '—'} {onOpen && <button onClick={() => onOpen('Sales CRM', x)}>View visit</button>}</p>)}
        </div>
      )}
      <div className="toolbar" style={{ marginTop: 16 }}>
        {visit && onOpen && <button onClick={() => onOpen('Sales CRM', visit)}>View visit</button>}
        {actions}
        {onEdit && <button className="primary" onClick={onEdit}>Edit</button>}<button onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
