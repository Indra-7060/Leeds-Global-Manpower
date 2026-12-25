import { useEffect, useMemo, useRef, useState } from 'react';
import { useToast } from '@lgm/shared';
import { fields, useV6 } from './store';
import { downloadBlob, today } from './util';
import { Dialog, fieldOptions } from './Register';
import { fmtDate } from './Professional';
import {
  BLANK_FILTERS, F, FLIGHT, IDS, MOI, NOT_BOOKED, PENDING, QVC_DATED, QVC_NONE, QVC_UPDATES, REMARKS, VC, VCM, YES_NO,
  checkForm, isPending, matchVc, resolveVc, sortVc, ynLabel,
} from './vcRules';

/**
 * Candidate Visa Data Management (Corporate, and Management): the client's visa update workbook (JAK.xlsx) in the ERP.
 *
 *   • One register ("Visa Candidates", table v6_records) holds every candidate. Its company and agency are linked by the id of
 *     their Overseas master record (Clients / Agencies entry) — names repeat (production has two Clients entries with one name;
 *     agencies are unique only by name + country) — and shown with the master's current name.
 *   • "Master File" shows every candidate; each agency has its own sheet tab (the agencies that have candidates, or one opened
 *     from Add Candidate Details) showing only that agency's candidates. All tabs read the same records: an edit anywhere shows
 *     everywhere; nothing is copied per sheet.
 *   • An agency sheet has an entry row in the Master File columns: "Add to Master File" saves the candidate on the server
 *     (checked there: company / agency records, passport not saved before) and it appears in that sheet and the Master File.
 *   • Create Excel builds the .xlsx from the saved records matching the open sheet and filters (server/src/services/visaCandidates.ts).
 *
 * Subsections (URL ?f=): add · manage · filter · excel. Phase 2 (uploading the Excel file to the CRM) is not part of this screen.
 */
export const SECTIONS = [['add', 'Add Candidate Details'], ['manage', 'Manage Candidate Records'], ['filter', 'Search & Filter Records'], ['excel', 'Generate Excel']];
export const PER = 25;
const s = (v) => String(v ?? '').trim();
/** Master File columns (JAK.xlsx, row 3), MER from the JAK-BANGLADESH sheet; Company added on screen (the workbook has it in the title). */
const GRID = [
  [F.name, 'NAME', 'text'], [F.passport, 'PP NO', 'text'], [F.iol, 'I.O.L', 'yn'], [F.sol, 'S.O.L', 'yn'], [F.apply, 'APPLY VISA', 'yn'], [F.dob, 'DOB', 'date'],
  [F.visa, 'visa num', 'text'], [F.nationality, 'NATIONALITY', 'nat'], [F.category, 'CATEGORY', 'trade'], [F.qvcDate, 'QVC DATE', 'date'], [F.qvcUpdate, 'QVC UPDATE', 'qvc'],
  [F.mer, 'MER', 'yn'], [F.moi, 'MOI DETAILS', 'moi'], [F.flightDate, 'FLIGHT DATE', 'date'], [F.remarks, 'REMARKS', 'remarks'], [F.flight, 'FLIGHT', 'flight'],
  [F.agency, 'AGENCY', 'fixed'], [F.email, 'UPDATE OF EMAIL', 'date'], [F.company, 'COMPANY', 'fixed'],
];
const FILTER_LABELS = { q: 'Search', company: 'Company', agency: 'Agency', nationality: 'Nationality', category: 'Category / Trade', name: 'Candidate name', passport: 'Passport', iol: 'I.O.L', sol: 'S.O.L', apply: 'Apply visa', qvc: 'QVC', flight: 'Flight', flightFrom: 'Flight date from', flightTo: 'Flight date to' };
const ynText = (v) => (v === PENDING ? 'Pending' : v === 'YES' ? 'Yes' : v === 'NO' ? 'No' : v);
const tag = (v) => <span className={'pr-tag ' + (s(v).toUpperCase() === 'YES' ? 'pr-tag-paid' : s(v).toUpperCase() === 'NO' ? 'pr-tag-overdue' : 'pr-tag-pending')}>{ynLabel(v)}</span>;
const flightTag = (v) => <span className={'pr-tag ' + (v === 'ARRIVED' ? 'pr-tag-paid' : v ? 'pr-tag-partial' : 'pr-tag-pending')}>{v || 'Not booked'}</span>;
const cell = (r, k, kind) => (kind === 'yn' ? tag(r[k]) : kind === 'date' ? (r[k] ? fmtDate(r[k]) : '') : k === F.flight ? flightTag(r[k]) : r[k]);

/** Overview numbers (dashboard card and page). Companies counted by name (as elsewhere in the ERP), agencies by record. */
export function vcStats(list) {
  return { total: list.length, companies: new Set(list.map((r) => s(r[F.company]).toLowerCase()).filter(Boolean)).size, agencies: new Set(list.map((r) => s(r[IDS.agency]) || s(r[F.agency])).filter(Boolean)).size, pending: list.filter(isPending).length, arrived: list.filter((r) => !isPending(r)).length };
}

/**
 * Company and agency masters (Overseas Clients / Agencies entries; nothing is created here). Each choice is one record, by id;
 * records that share a name are told apart in the label (company: division / contact; agency: country).
 */
function useMasters() {
  const { db } = useV6();
  return useMemo(() => {
    const clients = db.Clients.filter((r) => s(r.Company)), agencyRows = db.Agencies.filter((a) => a.Division !== 'Domestic' && s(a.Agency));
    const dupC = (r) => clients.filter((x) => s(x.Company).toLowerCase() === s(r.Company).toLowerCase()).length > 1;
    const dupA = (r) => agencyRows.filter((x) => s(x.Agency).toLowerCase() === s(r.Agency).toLowerCase()).length > 1;
    const companies = clients.map((r) => ({ id: String(r.id), name: s(r.Company), label: s(r.Company) + (dupC(r) ? ` · ${[s(r.Division), s(r.Contact)].filter(Boolean).join(' · ') || 'record ' + r.id}` : '') })).sort((a, b) => a.label.localeCompare(b.label));
    const agencies = agencyRows.map((r) => ({ id: String(r.id), name: s(r.Agency), country: s(r.Country), label: s(r.Agency) + (dupA(r) ? ` · ${s(r.Country) || 'record ' + r.id}` : '') })).sort((a, b) => a.label.localeCompare(b.label));
    const clientsById = new Map(clients.map((r) => [r.id, r])), agenciesById = new Map(agencyRows.map((r) => [r.id, r]));
    const company = (id) => companies.find((x) => x.id === String(id)), agency = (id) => agencies.find((x) => x.id === String(id));
    return { companies, agencies, clientsById, agenciesById, company, agency };
  }, [db.Clients, db.Agencies]);
}
const useCandidates = (M) => { const { db } = useV6(); return useMemo(() => db[VC].map((r) => resolveVc(r, M.clientsById, M.agenciesById)), [db, M]); };

/** Dashboard card for Corporate / Management: overview and the four subsections. */
export function VisaDataCard({ onShow }) {
  const M = useMasters();
  const st = vcStats(useCandidates(M));
  return (
    <div className="panel vc-dash">
      <h2>Candidate Visa Data Management</h2>
      <div className="cards">
        <div className="card">Total candidates<b>{st.total}</b></div><div className="card">Companies<b>{st.companies}</b></div>
        <div className="card">Agencies<b>{st.agencies}</b></div><div className="card card-amber">Pending candidates<b>{st.pending}</b></div>
      </div>
      <div className="toolbar vc-actions">{SECTIONS.map(([k, l]) => <button key={k} type="button" className={k === 'add' ? 'primary' : ''} onClick={() => onShow(VCM, { f: k })}>{l}</button>)}</div>
    </div>
  );
}

const stored = (k, fallback) => { try { const v = JSON.parse(sessionStorage.getItem(k) || 'null'); return v ?? fallback; } catch { return fallback; } };

/** The page. */
export function VisaCandidatesPage({ section: section0, onShow }) {
  const { api, remove, canRemove } = useV6();
  const toast = useToast();
  const M = useMasters();
  const all = useCandidates(M);
  const section = SECTIONS.some(([k]) => k === section0) ? section0 : 'manage';
  const [f, setF] = useState(() => ({ ...BLANK_FILTERS, ...stored('vc-filters2', {}) }));
  /** Open sheet: agencyId '' = Master File, otherwise an agency record id. companyId = the company new entries of that sheet go to. */
  const [sheet, setSheet] = useState(() => stored('vc-sheet2', { agencyId: '', companyId: '' }));
  useEffect(() => { sessionStorage.setItem('vc-filters2', JSON.stringify(f)); }, [f]);
  useEffect(() => { sessionStorage.setItem('vc-sheet2', JSON.stringify(sheet)); }, [sheet]);
  const [sort, setSort] = useState({ k: '', dir: 1 });
  const [pageNo, setPageNo] = useState(0);
  const [editing, setEditing] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [fullForm, setFullForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setPageNo(0); };
  const eff = sheet.agencyId ? { ...f, agency: String(sheet.agencyId) } : f; // an agency sheet shows only that agency
  const rows = useMemo(() => { const m = all.filter((r) => matchVc(r, eff)); return sort.k ? sortVc(m, sort.k, sort.dir) : m; }, [all, JSON.stringify(eff), sort]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = Object.entries(eff).filter(([, v]) => s(v));
  const pages = Math.max(1, Math.ceil(rows.length / PER)), at = Math.min(pageNo, pages - 1), shown = rows.slice(at * PER, at * PER + PER);
  const opts = (k) => [...new Set(all.map((r) => s(r[k])).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  /** Agencies that have candidates (by record id), labelled from the master. */
  const agencyLabel = (id) => M.agency(id)?.label || s(all.find((r) => s(r[IDS.agency]) === String(id))?.[F.agency]) || 'Agency ' + id;
  const agencyIds = [...new Set(all.map((r) => s(r[IDS.agency])).filter(Boolean))].sort((a, b) => agencyLabel(a).localeCompare(agencyLabel(b)));
  const st = vcStats(all);
  const go = (k) => onShow(VCM, { f: k });
  // new entries of an agency sheet go to the company chosen with it; opened from its tab: the only company of its candidates
  const onlyCompany = (agencyId) => { const c = [...new Set(all.filter((r) => s(r[IDS.agency]) === String(agencyId)).map((r) => s(r[IDS.company])))]; return c.length === 1 ? c[0] : ''; };
  const openSheet = (agencyId, companyId) => { setSheet({ agencyId: String(agencyId || ''), companyId: String(companyId ?? (!agencyId ? '' : String(sheet.agencyId) === String(agencyId) ? sheet.companyId : onlyCompany(agencyId))) }); setPageNo(0); };
  const sortBy = (k) => { setSort((x) => (x.k === k ? { k, dir: -x.dir } : { k, dir: 1 })); setPageNo(0); };
  const groups = new Set(rows.map((r) => s(r[F.company]).toLowerCase() + '|' + s(r[IDS.agency]))).size;
  const tabs = [...new Set([...agencyIds, ...(sheet.agencyId ? [String(sheet.agencyId)] : [])])];
  const sheetAgency = sheet.agencyId ? agencyLabel(sheet.agencyId) : '';
  const titleCompany = f.company || (new Set(rows.map((r) => r[F.company])).size === 1 ? rows[0][F.company] : '') || M.company(sheet.companyId)?.name || 'ALL COMPANIES';
  const titleAgency = sheet.agencyId ? (M.agency(sheet.agencyId)?.name || sheetAgency) : f.agency ? agencyLabel(f.agency) : 'ALL AGENCIES';
  const filterText = (k, v) => (k === 'agency' ? agencyLabel(v) : ['iol', 'sol', 'apply'].includes(k) ? ynText(v) : ['flightFrom', 'flightTo'].includes(k) ? fmtDate(v) : v === NOT_BOOKED ? 'Not booked' : v === QVC_DATED ? 'QVC date set' : v === QVC_NONE ? 'No QVC date yet' : v);

  const createExcel = async () => {
    if (!rows.length) { window.alert('No candidate records match the current sheet and filters, so there is nothing to put in the Excel file.'); return; }
    setBusy(true);
    try {
      const filters = Object.fromEntries(active.map(([k, v]) => [k, s(v)]));
      const r = await api.request('POST', '/v6/visa-candidates/excel', { filters, ...(sort.k ? { sort } : {}) }, { raw: true });
      const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'Visa-Update.xlsx';
      downloadBlob(name, await r.blob());
      toast(`Excel created: ${r.headers.get('X-Record-Count') || rows.length} candidate(s)`);
    } catch (e) { window.alert(e.message); } finally { setBusy(false); }
  };
  // Remove: one in-app dialog (confirmation + required reason) instead of window.confirm + window.prompt — a blocked, dismissed
  // or empty prompt used to end the removal silently (nothing removed, no message)
  const [removing, setRemoving] = useState(null);
  const drop = (r) => setRemoving(r);
  const clearAll = () => { setF(BLANK_FILTERS); setPageNo(0); };
  const filtering = Object.values(f).some((v) => s(v));

  const YN = ({ k, label }) => <label>{label}<select value={f[k]} onChange={(e) => set({ [k]: e.target.value })}><option value="">All</option><option value="YES">Yes</option><option value="NO">No</option><option value={PENDING}>Pending</option></select></label>;
  const filterPanel = (
    <div className="panel vc-filters">
      <h2>Search &amp; filter</h2>
      <div className="vc-grid">
        <label>Search<input placeholder="Name, passport, visa no., company…" value={f.q} onChange={(e) => set({ q: e.target.value })} /></label>
        <label>Company<select value={f.company} onChange={(e) => set({ company: e.target.value })}><option value="">All companies</option>{[...new Set([...opts(F.company), ...(f.company ? [f.company] : [])])].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Agency{sheet.agencyId
          ? <select value={sheet.agencyId} disabled title="Set by the open agency sheet"><option value={sheet.agencyId}>{sheetAgency}</option></select>
          : <select value={f.agency} onChange={(e) => set({ agency: e.target.value })}><option value="">All agencies</option>{[...new Set([...agencyIds, ...(f.agency ? [f.agency] : [])])].map((id) => <option key={id} value={id}>{agencyLabel(id)}</option>)}</select>}
          {sheet.agencyId && <small className="lr-hint">Set by the {sheetAgency} sheet — open Master File for all agencies.</small>}</label>
        <label>Nationality<select value={f.nationality} onChange={(e) => set({ nationality: e.target.value })}><option value="">All nationalities</option>{[...new Set([...opts(F.nationality), ...(f.nationality ? [f.nationality] : [])])].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Category / Trade<select value={f.category} onChange={(e) => set({ category: e.target.value })}><option value="">All categories</option>{[...new Set([...opts(F.category).map((x) => x.toUpperCase()), ...(f.category ? [f.category.toUpperCase()] : [])])].map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Candidate name<input value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Passport number<input value={f.passport} onChange={(e) => set({ passport: e.target.value })} /></label>
        <YN k="iol" label="I.O.L status" /><YN k="sol" label="S.O.L status" /><YN k="apply" label="Apply visa status" />
        <label>QVC status<select value={f.qvc} onChange={(e) => set({ qvc: e.target.value })}><option value="">All</option><option value={QVC_DATED}>QVC date set</option><option value={QVC_NONE}>No QVC date yet</option>{[...new Set([...QVC_UPDATES, ...opts(F.qvcUpdate)])].map((x) => <option key={x} value={x}>QVC update: {x}</option>)}</select></label>
        <label>Flight status<select value={f.flight} onChange={(e) => set({ flight: e.target.value })}><option value="">All</option><option value={NOT_BOOKED}>Not booked</option>{FLIGHT.map((x) => <option key={x}>{x}</option>)}</select></label>
        <label>Flight date from<input type="date" value={f.flightFrom} onChange={(e) => set({ flightFrom: e.target.value })} /></label>
        <label>Flight date to<input type="date" value={f.flightTo} onChange={(e) => set({ flightTo: e.target.value })} /></label>
      </div>
      <div className="toolbar"><b className="vc-count">{rows.length} candidate(s) match</b>{filtering && <button type="button" onClick={clearAll}>Clear all filters</button>}</div>
    </div>
  );
  const chips = active.length ? <p className="vc-chips">{active.map(([k, v]) => <span key={k} className="pr-tag pr-tag-partial">{FILTER_LABELS[k]}: {filterText(k, v)}</span>)}</p> : null;
  const sheetTabs = (
    <div className="vc-tabs" role="tablist" aria-label="Sheets">
      <button type="button" role="tab" aria-selected={!sheet.agencyId} className={!sheet.agencyId ? 'active' : ''} onClick={() => openSheet('')}>Master File <small>{all.length}</small></button>
      {tabs.map((id) => <button key={id} type="button" role="tab" data-agency-id={id} aria-selected={String(sheet.agencyId) === id} className={String(sheet.agencyId) === id ? 'active' : ''} onClick={() => openSheet(id)}>{agencyLabel(id)} <small>{all.filter((r) => s(r[IDS.agency]) === id).length}</small></button>)}
    </div>
  );
  const pager = rows.length > PER && (
    <div className="toolbar vc-pager" style={{ justifyContent: 'flex-end', alignItems: 'center', marginTop: 10 }}>
      <span className="vc-range">{at * PER + 1}–{Math.min(rows.length, at * PER + PER)} of {rows.length}</span>
      <button type="button" disabled={at === 0} onClick={() => setPageNo(at - 1)}>‹ Previous</button>
      <span className="vc-pageno">Page {at + 1} of {pages}</span>
      <button type="button" disabled={at >= pages - 1} onClick={() => setPageNo(at + 1)}>Next ›</button>
    </div>
  );
  const sheetView = (withEntry) => (
    <div className="panel vc-sheet">
      {sheetTabs}
      <div className="vc-sheet-title">VISA UPDATE OF {s(titleCompany).toUpperCase()} ,&nbsp; AGENCY - {s(titleAgency).toUpperCase()}</div>
      <div className="toolbar">
        <input placeholder="Search name, passport, visa no., company…" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        <b className="vc-count">Total candidate: {rows.length}{active.length ? ' (filtered)' : ''}</b>
        {filtering && <button type="button" onClick={clearAll}>Clear all filters</button>}
        <span style={{ flex: 1 }} />
        {!sheet.agencyId && <button type="button" onClick={() => go('add')}>+ Add candidates (choose company &amp; agency)</button>}
        <button type="button" className="primary" disabled={busy} onClick={createExcel}>{busy ? 'Creating…' : 'Create Excel'}</button>
      </div>
      {chips}
      {withEntry && sheet.agencyId && <EntryBar sheet={sheet} setSheet={setSheet} M={M} label={sheetAgency} />}
      <div className="table-wrap vc-xl">
        <table className="pr-table vc-table">
          <thead><tr><th>SN</th>{GRID.map(([k, l]) => <th key={k} onClick={() => sortBy(k)} title="Sort">{l}{sort.k === k ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</th>)}<th>Actions</th></tr></thead>
          <tbody>
            {withEntry && sheet.agencyId && <EntryRow key={sheet.agencyId + '|' + sheet.companyId} sheet={sheet} M={M} all={all} label={sheetAgency} />}
            {shown.map((r, i) => (
              <tr key={r.id} data-id={r.id}>
                <td>{at * PER + i + 1}</td>{GRID.map(([k, , kind]) => <td key={k} className={k === F.name || k === F.remarks ? 'vc-left' : ''}>{cell(r, k, kind)}</td>)}
                <td className="vc-act"><button type="button" onClick={() => setViewing(r)}>View</button> <button type="button" onClick={() => setEditing({ row: r })}>Edit</button> {canRemove && <button type="button" className="danger" onClick={() => drop(r)}>Remove</button>}</td>
              </tr>))}
          </tbody>
        </table>
        {!shown.length && <p className="note" style={{ textAlign: 'center' }}>{all.length ? (sheet.agencyId && !all.some((r) => s(r[IDS.agency]) === String(sheet.agencyId)) ? `No candidates in the ${sheetAgency} sheet yet.` : 'No candidate records match the current filters.') : 'No candidate records yet. Use “Add Candidate Details” to choose a company and agency.'}</p>}
        {pager}
      </div>
    </div>
  );

  return (
    <>
      <div className="domnav"><strong>CANDIDATE VISA DATA MANAGEMENT</strong>
        <div>{SECTIONS.map(([k, l]) => <button key={k} type="button" className={section === k ? 'primary' : ''} onClick={() => go(k)}>{l}</button>)}</div>
      </div>
      <div className="cards">
        <div className="card">Total candidates<b>{st.total}</b></div><div className="card">Companies<b>{st.companies}</b></div><div className="card">Agencies<b>{st.agencies}</b></div>
        <div className="card card-amber">Pending candidates<b>{st.pending}</b></div><div className="card">Arrived<b>{st.arrived}</b></div>
      </div>
      {section === 'add' && <ChooseSheet M={M} sheet={sheet} onOpen={(companyId, agencyId) => { openSheet(agencyId, companyId); go('manage'); }} onFullForm={() => setFullForm(true)} />}
      {section === 'manage' && sheetView(true)}
      {section === 'filter' && <>{filterPanel}{sheetView(false)}</>}
      {section === 'excel' && (
        <>
          {filterPanel}
          <div className="panel vc-excel">
            <h2>Generate Excel</h2>
            {sheetTabs}
            <p>{active.length ? `The Excel file will contain only the candidates of ${sheet.agencyId ? 'the ' + sheetAgency + ' sheet' : 'the Master File'} that match:` : `No filters are selected, so the Excel file will contain all ${all.length} candidate record(s) of the Master File you can access.`}</p>
            {chips}
            <div className="cards"><div className="card">Candidates in the file<b>{rows.length}</b></div><div className="card">Worksheets (one per company + agency)<b>{groups}</b></div></div>
            <p className="note">Every matching candidate goes in the file (not only the page shown on screen). Layout of the client’s Master file: title “VISA UPDATE OF &lt;COMPANY&gt; , AGENCY - &lt;AGENCY&gt;”, columns SN · NAME · PP NO · I.O.L · S.O.L · APPLY VISA · DOB · visa num · NATIONALITY · CATEGORY · QVC DATE · QVC UPDATE · (MER, when filled) · MOI DETAILS · FLIGHT DATE · REMARKS · FLIGHT · AGENCY · UPDATE OF EMAIL, and the REPORT counts. Passport and visa numbers are saved as text.</p>
            <button type="button" className="primary vc-big" disabled={busy || !rows.length} onClick={createExcel}>{busy ? 'Creating…' : 'Create Excel'}</button>
          </div>
        </>
      )}
      <Dialog open={!!editing} onClose={() => setEditing(null)}>{editing && <CandidateForm row={editing.row} onDone={() => setEditing(null)} />}</Dialog>
      <Dialog open={fullForm} onClose={() => setFullForm(false)}>{fullForm && <CandidateForm row={null} preset={sheet} onDone={(again) => { if (!again) setFullForm(false); }} />}</Dialog>
      <Dialog open={!!removing} onClose={() => setRemoving(null)}>{removing && <RemoveCandidate r={removing} onDone={() => setRemoving(null)} remove={remove} toast={toast} />}</Dialog>
      <Dialog open={!!viewing} onClose={() => setViewing(null)}>{viewing && <CandidateView r={viewing} onEdit={() => { setEditing({ row: viewing }); setViewing(null); }} onClose={() => setViewing(null)} />}</Dialog>
    </>
  );
}

/** Add Candidate Details: searchable company and agency (existing master records), then open that agency's sheet. */
function ChooseSheet({ M, sheet, onOpen, onFullForm }) {
  const [company, setCompany] = useState(M.company(sheet.companyId)?.label || '');
  const [agency, setAgency] = useState(M.agency(sheet.agencyId)?.label || '');
  const [err, setErr] = useState('');
  const open = (e) => {
    e.preventDefault();
    const find = (list, v) => list.find((x) => x.label.toLowerCase() === s(v).toLowerCase()) || (list.filter((x) => x.name.toLowerCase() === s(v).toLowerCase()).length === 1 ? list.find((x) => x.name.toLowerCase() === s(v).toLowerCase()) : null);
    const c = find(M.companies, company), a = find(M.agencies, agency);
    const many = (list, v) => list.filter((x) => x.name.toLowerCase() === s(v).toLowerCase()).length > 1;
    if (!c) { setErr(many(M.companies, company) ? `More than one company is named “${s(company)}”. Choose the right one from the list (it shows the division and contact).` : 'Choose a company from the list (Overseas Recruitment → Clients).'); return; }
    if (!a) { setErr(many(M.agencies, agency) ? `More than one agency is named “${s(agency)}”. Choose the right one from the list (it shows the country).` : 'Choose an agency from the list (Overseas Recruitment → Agencies).'); return; }
    onOpen(c.id, a.id);
  };
  return (
    <form className="panel vc-choose" onSubmit={open}>
      <h2>Add Candidate Details</h2>
      <p>Choose the company and the agency. Their sheet opens with an entry row in the Master File columns; each candidate you add goes to that agency’s sheet and to the Master File.</p>
      <div className="fields">
        <label>Company *<input list="vc-companies" placeholder="Type to search companies" value={company} onChange={(e) => { setCompany(e.target.value); setErr(''); }} autoComplete="off" /><datalist id="vc-companies">{M.companies.map((x) => <option key={x.id} value={x.label} />)}</datalist></label>
        <label>Agency *<input list="vc-agencies" placeholder="Type to search agencies" value={agency} onChange={(e) => { setAgency(e.target.value); setErr(''); }} autoComplete="off" /><datalist id="vc-agencies">{M.agencies.map((x) => <option key={x.id} value={x.label}>{x.country}</option>)}</datalist></label>
      </div>
      {err && <p className="vc-err-box" role="alert">{err}</p>}
      <div className="toolbar" style={{ marginTop: 14 }}>
        <button className="primary" type="submit">Open agency sheet</button>
        <button type="button" onClick={onFullForm}>Use the full form instead</button>
      </div>
      <p className="note">Companies and agencies come from Overseas Recruitment (Clients and Agencies); add a new one there first. Nothing is created here.</p>
    </form>
  );
}

/** Above an agency sheet: which company and agency new rows are saved under. */
function EntryBar({ sheet, setSheet, M, label }) {
  const country = M.agency(sheet.agencyId)?.country;
  return (
    <div className="vc-entrybar">
      <span>New candidates are added to <b>{label}</b>{country ? ` (${country})` : ''} for</span>
      <select aria-label="Company for new candidates" value={sheet.companyId} onChange={(e) => setSheet((x) => ({ ...x, companyId: e.target.value }))}><option value="">Select company…</option>{M.companies.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      <span className="note">Fill the first row and press <b>Add to Master File</b>.</span>
    </div>
  );
}

/** The entry row of an agency sheet (same columns as the Master File). */
function EntryRow({ sheet, M, all, label }) {
  const { db, commit } = useV6();
  const toast = useToast();
  const ag = M.agency(sheet.agencyId), co = M.company(sheet.companyId);
  const blank = () => ({ ...Object.fromEntries(Object.values(F).map((k) => [k, ''])), [F.nationality]: ag?.country || '' });
  const [v, setV] = useState(blank);
  const [err, setErr] = useState({});
  const [saving, setSaving] = useState(false);
  const first = useRef(null);
  const nations = [...new Set([...fieldOptions(db, 'Job Orders', 'Nationality'), ...all.map((r) => s(r[F.nationality])).filter(Boolean)])];
  const trades = [...new Set(fieldOptions(db, 'Job Orders', 'Trade'))];
  const put = (k, x) => { setV((o) => ({ ...o, [k]: x })); setErr((o) => { const { [k]: _gone, ...rest } = o; return rest; }); };
  const add = async () => {
    if (saving) return; // no double submission
    const data = { ...v, [IDS.company]: Number(sheet.companyId) || '', [F.company]: co?.name || '', [IDS.agency]: Number(sheet.agencyId) || '', [F.agency]: ag?.name || '' };
    const e = checkForm(data, db[VC], today());
    setErr(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    const ok = await commit([{ op: 'create', register: VC, data }], { register: VC, action: 'Added candidate visa record', record: `${s(v[F.name]).toUpperCase()} (${s(v[F.passport]).toUpperCase()}) · ${label}` });
    setSaving(false);
    if (!ok) return;
    toast(`${s(v[F.name]).toUpperCase()} added to the Master File and the ${label} sheet`);
    setV((o) => ({ ...blank(), [F.nationality]: o[F.nationality], [F.category]: o[F.category] }));
    first.current?.focus();
  };
  const key = (e) => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); add(); } };
  const input = (k, kind) => {
    const bad = !!err[k], common = { 'aria-invalid': bad, 'aria-label': k, title: err[k] || k, onKeyDown: key };
    if (kind === 'fixed') return <span className="vc-fixed">{k === F.agency ? label : co?.label || <i>choose company</i>}</span>;
    if (kind === 'yn') return <select value={v[k]} onChange={(e) => put(k, e.target.value)} {...common}><option value="">Pending</option>{YES_NO.map((x) => <option key={x} value={x}>{x === 'YES' ? 'Yes' : 'No'}</option>)}</select>;
    if (kind === 'date') return <input type="date" value={v[k]} max={k === F.dob ? today() : undefined} onChange={(e) => put(k, e.target.value)} {...common} />;
    if (kind === 'moi') return <select value={v[k]} onChange={(e) => put(k, e.target.value)} {...common}><option value="">—</option>{MOI.map((x) => <option key={x}>{x}</option>)}</select>;
    if (kind === 'flight') return <select value={v[k]} onChange={(e) => put(k, e.target.value)} {...common}><option value="">Not booked</option>{FLIGHT.map((x) => <option key={x}>{x}</option>)}</select>;
    const list = kind === 'nat' ? 'vc-nations' : kind === 'trade' ? 'vc-trades' : kind === 'qvc' ? 'vc-qvc' : kind === 'remarks' ? 'vc-remarks' : undefined;
    return <input ref={k === F.name ? first : undefined} list={list} value={v[k]} onChange={(e) => put(k, e.target.value)} className={k === F.remarks ? 'vc-in-wide' : k === F.name ? 'vc-in-name' : ''} {...(k === F.passport ? { maxLength: 12 } : k === F.nationality ? { maxLength: 60 } : {})} {...common} />;
  };
  const errs = Object.entries(err).map(([k, m]) => [k === IDS.company ? 'Company' : k === IDS.agency ? 'Agency' : k, m]);
  return (
    <>
      <tr className="vc-entry">
        <td>New</td>
        {GRID.map(([k, , kind]) => <td key={k}>{input(k, kind)}</td>)}
        <td><button type="button" className="primary" disabled={saving || !sheet.companyId} title={!sheet.companyId ? 'Choose the company above first' : ''} onClick={add}>{saving ? 'Saving…' : 'Add to Master File'}</button></td>
      </tr>
      {errs.length > 0 && <tr className="vc-entry-err"><td colSpan={GRID.length + 2}><span className="vc-err">Please correct: {errs.map(([k, m]) => `${k} — ${m}`).join(' · ')}</span></td></tr>}
      <tr hidden><td>
        <datalist id="vc-nations">{nations.map((x) => <option key={x} value={x} />)}</datalist>
        <datalist id="vc-trades">{trades.map((x) => <option key={x} value={x} />)}</datalist>
        <datalist id="vc-qvc">{QVC_UPDATES.map((x) => <option key={x} value={x} />)}</datalist>
        <datalist id="vc-remarks">{REMARKS.map((x) => <option key={x} value={x} />)}</datalist>
      </td></tr>
    </>
  );
}

/** Remove confirmation with the reason the Recycle Bin and Audit History keep (soft delete: Management can restore it). */
function RemoveCandidate({ r, onDone, remove, toast }) {
  const [reason, setReason] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!s(reason)) { setErr('Enter the reason for removing this candidate record.'); return; }
    setBusy(true);
    const ok = await remove(r.id, s(reason), `${r[F.name]} (${r[F.passport]})`);
    setBusy(false);
    if (!ok) { setErr('The candidate record was not removed. Please try again.'); return; }
    toast(`${r[F.name]} removed — it is in the Recycle Bin`);
    onDone();
  };
  return (
    <form className="vc-form vc-remove" onSubmit={go} noValidate>
      <h2>Remove {r[F.name]} ({r[F.passport]})?</h2>
      <p>It is removed from the Master File and the {r[F.agency]} sheet, and goes to the Recycle Bin (Management can restore it).</p>
      <label>Reason for removing this candidate record *<input autoFocus value={reason} maxLength={190} onChange={(e) => { setReason(e.target.value); setErr(''); }} aria-invalid={!!err} /></label>
      {err && <p className="vc-err-box" role="alert">{err}</p>}
      <div className="toolbar" style={{ marginTop: 16 }}>
        <button type="submit" className="danger" disabled={busy}>{busy ? 'Removing…' : 'Remove'}</button>
        <button type="button" onClick={onDone} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function CandidateView({ r, onEdit, onClose }) {
  const Item = ({ h, children }) => <div style={{ display: 'grid', gap: 4 }}><small style={{ color: '#65778b' }}>{h}</small><b style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{children || '—'}</b></div>;
  const d = (k) => (r[k] ? fmtDate(r[k]) : '—');
  return (
    <div>
      <h2>{r[F.name]} — {r[F.passport]}</h2>
      <div className="fields">
        <Item h="Company">{r[F.company]}</Item><Item h="Agency">{r[F.agency]}</Item><Item h="Nationality">{r[F.nationality]}</Item><Item h="Category / Trade">{r[F.category]}</Item>
        <Item h="Date of birth">{d(F.dob)}</Item><Item h="Visa number">{r[F.visa]}</Item><Item h="I.O.L">{ynLabel(r[F.iol])}</Item><Item h="S.O.L">{ynLabel(r[F.sol])}</Item>
        <Item h="Apply visa">{ynLabel(r[F.apply])}</Item><Item h="MER">{ynLabel(r[F.mer])}</Item><Item h="QVC date">{d(F.qvcDate)}</Item><Item h="QVC update">{r[F.qvcUpdate]}</Item>
        <Item h="MOI details">{r[F.moi]}</Item><Item h="Flight date">{d(F.flightDate)}</Item><Item h="Flight status">{r[F.flight] || 'Not booked'}</Item><Item h="Update of email">{d(F.email)}</Item>
        <Item h="Remarks">{r[F.remarks]}</Item>
      </div>
      <div className="toolbar" style={{ marginTop: 16 }}><button className="primary" onClick={onEdit}>Edit</button><button onClick={onClose}>Close</button></div>
    </div>
  );
}

const EMPTY = { ...Object.fromEntries(Object.values(F).map((k) => [k, ''])), [IDS.company]: '', [IDS.agency]: '' };
const DRAFT = 'vc-draft2';

/** Full add / edit form (edit from any sheet changes the same record). A new entry not yet saved is kept as a draft in this browser. */
function CandidateForm({ row, preset, onDone }) {
  const { db, commit } = useV6();
  const toast = useToast();
  const M = useMasters();
  const [v, setV] = useState(() => {
    if (row) return { ...EMPTY, ...fields(row), [IDS.company]: s(row[IDS.company]), [IDS.agency]: s(row[IDS.agency]) };
    try { const d = JSON.parse(localStorage.getItem(DRAFT) || 'null'); if (d) return { ...EMPTY, ...d }; } catch { /* no draft */ }
    return { ...EMPTY, [IDS.company]: s(preset?.companyId), [IDS.agency]: s(preset?.agencyId) };
  });
  const [draft] = useState(() => !row && !!localStorage.getItem(DRAFT));
  const [err, setErr] = useState({});
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (!row) { if ([F.name, F.passport, F.visa, F.category, F.remarks].some((k) => s(v[k]))) localStorage.setItem(DRAFT, JSON.stringify(v)); else localStorage.removeItem(DRAFT); } }, [v, row]);
  const put = (k, x) => { setV((o) => ({ ...o, [k]: x })); setErr((o) => { const { [k]: _gone, ...rest } = o; return rest; }); };

  const forNat = M.agencies.filter((a) => v[F.nationality] && a.country.toLowerCase() === s(v[F.nationality]).toLowerCase());
  const otherAg = M.agencies.filter((a) => !forNat.includes(a));
  const nations = [...new Set([...fieldOptions(db, 'Job Orders', 'Nationality'), ...db[VC].map((r) => s(r[F.nationality])).filter(Boolean)])];
  const trades = [...new Set(fieldOptions(db, 'Job Orders', 'Trade'))];
  // a company / agency record removed since this entry was saved: kept as it was (shown by its stored name) until another is chosen
  const goneCompany = row && v[IDS.company] && !M.company(v[IDS.company]) ? { id: v[IDS.company], label: `${row[F.company]} (no longer in Clients)` } : null;
  const goneAgency = row && v[IDS.agency] && !M.agency(v[IDS.agency]) ? { id: v[IDS.agency], label: `${row[F.agency]} (no longer in Agencies)` } : null;

  const save = async (again) => {
    if (saving) return;
    const others = db[VC].filter((r) => !row || r.id !== row.id);
    const e = checkForm(v, others, today());
    setErr(e);
    if (Object.keys(e).length) return;
    setSaving(true);
    const c = M.company(v[IDS.company]), a = M.agency(v[IDS.agency]);
    const data = { ...v, [IDS.company]: Number(v[IDS.company]), [IDS.agency]: Number(v[IDS.agency]), [F.company]: c?.name ?? s(row?.[F.company]), [F.agency]: a?.name ?? s(row?.[F.agency]) };
    const ok = await commit([row ? { op: 'update', id: row.id, data } : { op: 'create', register: VC, data }], { register: VC, action: row ? 'Edited candidate visa record' : 'Added candidate visa record', record: `${s(v[F.name]).toUpperCase()} (${s(v[F.passport]).toUpperCase()}) · ${data[F.agency]}` });
    setSaving(false);
    if (!ok) return;
    toast(row ? 'Candidate record updated in the Master File and its agency sheet' : `${s(v[F.name]).toUpperCase()} added to the Master File and the ${data[F.agency]} sheet`);
    if (!row) { localStorage.removeItem(DRAFT); if (again) { setV({ ...EMPTY, [IDS.company]: v[IDS.company], [IDS.agency]: v[IDS.agency], [F.nationality]: v[F.nationality] }); setErr({}); } }
    onDone(again);
  };

  const Err = ({ k }) => (err[k] ? <small className="vc-err">{err[k]}</small> : null);
  const text = (k, label, extra = {}) => <label>{label}<input value={v[k] ?? ''} onChange={(e) => put(k, e.target.value)} aria-invalid={!!err[k]} {...extra} /><Err k={k} /></label>;
  const date = (k, label, extra = {}) => <label>{label}<input type="date" value={v[k] ?? ''} onChange={(e) => put(k, e.target.value)} aria-invalid={!!err[k]} {...extra} /><Err k={k} /></label>;
  const yn = (k, label) => <label>{label}<select value={v[k] ?? ''} onChange={(e) => put(k, e.target.value)}><option value="">Pending</option>{YES_NO.map((x) => <option key={x} value={x}>{x === 'YES' ? 'Yes' : 'No'}</option>)}</select></label>;

  return (
    <form className="vc-form" onSubmit={(e) => { e.preventDefault(); save(false); }} noValidate>
      <h2>{row ? `Edit candidate — ${row[F.name]}` : 'Add Candidate Details'}</h2>
      {draft && <p className="note">An unsaved entry from earlier was restored. <button type="button" onClick={() => { localStorage.removeItem(DRAFT); setV(EMPTY); setErr({}); }}>Discard it</button></p>}
      {Object.keys(err).length > 0 && <p className="vc-err-box" role="alert">Please correct the {Object.keys(err).length} highlighted field(s).</p>}

      <h3>Company and agency</h3>
      <div className="fields">
        <label>Company *<select value={v[IDS.company]} onChange={(e) => put(IDS.company, e.target.value)} aria-invalid={!!err[IDS.company]}><option value="">Select company</option>
          {M.companies.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}{goneCompany && <option value={goneCompany.id}>{goneCompany.label}</option>}
        </select><Err k={IDS.company} /></label>
        <label>Agency *<select value={v[IDS.agency]} onChange={(e) => put(IDS.agency, e.target.value)} aria-invalid={!!err[IDS.agency]}><option value="">Select agency</option>
          {forNat.length > 0 && <optgroup label={`Agencies in ${v[F.nationality]}`}>{forNat.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>}
          <optgroup label={forNat.length ? 'Other agencies' : 'Overseas agencies'}>{otherAg.map((x) => <option key={x.id} value={x.id}>{x.label}{x.country ? ` (${x.country})` : ''}</option>)}</optgroup>
          {goneAgency && <option value={goneAgency.id}>{goneAgency.label}</option>}
        </select><Err k={IDS.agency} /></label>
        {row && <small className="lr-hint vc-wide">Changing the agency moves this candidate to that agency’s sheet (the Master File keeps one record).</small>}
      </div>

      <h3>Candidate information</h3>
      <div className="fields">
        {row && <label>Serial number (SN)<input value="Generated in each sheet and Excel file" disabled /></label>}
        {text(F.name, 'Candidate name *', { autoComplete: 'off', style: { textTransform: 'uppercase' } })}
        {text(F.passport, 'Passport number (PP NO) *', { autoComplete: 'off', maxLength: 12, style: { textTransform: 'uppercase' } })}
        {date(F.dob, 'Date of birth (DOB)', { max: today() })}
        {text(F.visa, 'Visa number', { inputMode: 'numeric', maxLength: 20 })}
        <label>Nationality *<input list="vc-form-nations" value={v[F.nationality]} onChange={(e) => put(F.nationality, e.target.value)} maxLength={60} aria-invalid={!!err[F.nationality]} /><datalist id="vc-form-nations">{nations.map((x) => <option key={x} value={x} />)}</datalist><Err k={F.nationality} /></label>
        <label>Category / Trade *<input list="vc-form-trades" value={v[F.category]} onChange={(e) => put(F.category, e.target.value)} aria-invalid={!!err[F.category]} /><datalist id="vc-form-trades">{trades.map((x) => <option key={x} value={x} />)}</datalist><Err k={F.category} /></label>
      </div>

      <h3>Document and visa information</h3>
      <div className="fields">
        {yn(F.iol, 'I.O.L')}{yn(F.sol, 'S.O.L')}{yn(F.apply, 'Apply visa')}{yn(F.mer, 'MER')}
        {date(F.qvcDate, 'QVC date')}
        <label>QVC update<input list="vc-form-qvc" value={v[F.qvcUpdate]} onChange={(e) => put(F.qvcUpdate, e.target.value)} maxLength={60} /><datalist id="vc-form-qvc">{QVC_UPDATES.map((x) => <option key={x} value={x} />)}</datalist></label>
        <label>MOI details<select value={v[F.moi]} onChange={(e) => put(F.moi, e.target.value)}><option value="">Not yet</option>{MOI.map((x) => <option key={x}>{x}</option>)}</select></label>
      </div>

      <h3>Flight and other information</h3>
      <div className="fields">
        {date(F.flightDate, 'Flight date')}
        <label>Flight status<select value={v[F.flight]} onChange={(e) => put(F.flight, e.target.value)}><option value="">Not booked</option>{FLIGHT.map((x) => <option key={x}>{x}</option>)}</select></label>
        {date(F.email, 'Update of email')}
        <label className="vc-wide">Remarks<input list="vc-form-remarks" value={v[F.remarks]} onChange={(e) => put(F.remarks, e.target.value)} maxLength={300} /><datalist id="vc-form-remarks">{REMARKS.map((x) => <option key={x} value={x} />)}</datalist></label>
      </div>

      <div className="toolbar" style={{ marginTop: 16 }}>
        <button className="primary" type="submit" disabled={saving}>{saving ? 'Saving…' : row ? 'Save changes' : 'Add to Master File'}</button>
        {!row && <button type="button" disabled={saving} onClick={() => save(true)}>Add &amp; enter another</button>}
        <button type="button" onClick={() => onDone(false)}>Cancel</button>
      </div>
      <p className="note">* Required. Names and passport numbers are saved in capital letters. A passport number can be saved only once.</p>
    </form>
  );
}
