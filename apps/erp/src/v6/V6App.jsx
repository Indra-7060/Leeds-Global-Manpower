import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAuth } from '@lgm/shared';
import './v6.css';
import { DOMESTIC_MAIN, DOMESTIC_TABS, FINANCE_TABS, GROUPS, ROLES, SCHEMAS, allowedPages, domesticLabel, groupOf } from './schema';
import { V6Provider, useV6 } from './store';
import { warrantySyncOps } from './logic';
import { Register } from './Register';
import { Dashboard, WeeklyReport } from './Dashboard';
import { DomesticOverview, WarrantyPanel, WorkerQuickView } from './Domestic';
import { FinancePage } from './Finance';
import { SalesTeam } from './SalesPages';
import { pendingCount } from './sales';
import { EmployeesAdmin, PaymentTracker } from './Professional';
import { Dialog } from './Register';
import { VisaCandidatesPage } from './VisaCandidates';
import { VC, VCM } from './vcRules';
import { REMINDERS_PAGE, VisaRemindersPage } from './VisaProcessing';
/** Production build (scripts/build-websites.mjs): live data, so the prototype's demonstration notes are not shown. */
const PRODUCTION = import.meta.env.VITE_PRODUCTION === '1';

/**
 * The client's V6.14 prototype (Leads_ERP_V6_14.html) on the ERP's sign-in, API and database: same sidebar groups, tab bars,
 * registers, forms, workflows and calculations. "Preview role" is kept from the prototype: it changes the menus only — the API
 * still applies the signed-in user's permissions. Mapping real users to Sales / Corporate / Domestic / Finance / Management is
 * pending the client's confirmation.
 */
export default function V6App() {
  return <V6Provider><Shell /></V6Provider>;
}

const SYNC_PAGES = ['Domestic Warranty', 'Domestic Dashboard', 'Domestic Reports', 'Domestic Recruitment', 'Domestic Flights'];

function Shell() {
  const { db, error, commit, api } = useV6();
  const { user } = useAuth();
  // After Sign Out, Back must not show a cached signed-in page: a page restored from the browser's back/forward cache reloads
  // (and goes to the login page when the session has ended).
  useEffect(() => { const f = (e) => { if (e.persisted) window.location.reload(); }; window.addEventListener('pageshow', f); return () => window.removeEventListener('pageshow', f); }, []);
  const [params, setParams] = useSearchParams();
  // The signed-in user's V6.14 role comes from the server (approved role mapping). Management may preview the other roles' menus.
  const { role: myRole } = useV6();
  const management = myRole === 'Management';
  const role = management && ROLES.includes(params.get('role')) ? params.get('role') : (myRole || 'Management');
  const allowed = allowedPages(role);
  const asked = params.get('p') || (role === 'Domestic' ? 'Domestic Dashboard' : 'Dashboard');
  const page = allowed.includes(asked) ? asked : 'Dashboard';
  const [scope, setScope] = useState('');
  const addRef = useRef(null);
  const show = (p, extra = {}) => setParams(management ? { p, role, ...extra } : { p, ...extra });
  const changeRole = (r) => { setParams({ p: r === 'Domestic' ? 'Domestic Dashboard' : 'Dashboard', role: r }); };

  // Domestic warranty sync (prototype wSync) when warranty-related pages are open for Management / Domestic.
  const syncing = useRef(false);
  useEffect(() => {
    if (!db || syncing.current || !SYNC_PAGES.includes(page) || !['Management', 'Domestic'].includes(role)) return;
    const ops = warrantySyncOps(db);
    if (!ops.length) return;
    syncing.current = true;
    commit(ops).finally(() => { syncing.current = false; });
  }, [db, page, role]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !db) return <div className="v6"><main style={{ marginLeft: 0 }}><div className="panel"><h2>Could not load the registers</h2><p>{error.message}</p></div></main></div>;
  if (!db) return <div className="v6"><main style={{ marginLeft: 0 }}><p>Loading…</p></main></div>;

  const group = groupOf(page);
  const groupTabs = (g) => g[1].filter((k) => allowed.includes(k));
  const visible = GROUPS.filter((g) => groupTabs(g).length);
  const activeGroup = group && allowed.includes(page) ? group[0] : 'Dashboard';
  const openGroup = (g) => { const t = groupTabs(g); if (t.length) show(t[0]); };
  const domestic = DOMESTIC_TABS.includes(page), finance = FINANCE_TABS.includes(page) && ['Management', 'Finance'].includes(role);
  const scoped = ['Overseas Recruitment', 'Visa Processing'].includes(activeGroup) && !!SCHEMAS[page];
  const title = page === 'Dashboard' ? 'Dashboard' : domestic ? 'Domestic Recruitment / ' + domesticLabel(page) : group ? (group[1].length === 1 ? group[0] : group[0] + ' / ' + page) : page;

  return (
    <div className="v6">
      <aside>
        <h2>LEADS GLOBAL</h2><small>RECRUITMENT ERP / V6.14</small><hr />
        <nav>{visible.map((g) => <button key={g[0]} className={activeGroup === g[0] ? 'active' : ''} onClick={() => openGroup(g)}>{g[0]}</button>)}</nav>
      </aside>
      <main>
        <header>
          <div><small>{PRODUCTION ? 'WORKSPACE' : 'WORKSPACE / PROTOTYPE'}</small><h1>{title}</h1></div>
          <div className="v6-hdr-actions">
          {import.meta.env.DEV && user?.canSwitchWorkspace && ( // development/testing only: not shown in production builds
            <label>Data <select value={api.workspace || 'live'} onChange={(e) => { api.setWorkspace(e.target.value); window.location.reload(); }}><option value="live">Live</option><option value="demo">Demo (sample records)</option></select></label>
          )}
          {management && <label>Preview role <select value={role} onChange={(e) => changeRole(e.target.value)}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></label>}
          <SignOut />
          </div>
        </header>
        <div id="content">
          {scoped && (
            <div className="panel toolbar"><b>Company workspace</b>
              <select value={scope} onChange={(e) => setScope(e.target.value)}><option value="">All companies</option>{[...new Set(db.Clients.map((r) => r.Company).filter(Boolean))].map((n) => <option key={n}>{n}</option>)}</select>
            </div>
          )}
          {domestic ? <DomesticNav page={page} allowed={allowed} show={show} />
            : group && group[0] !== 'Dashboard' && group[1].length > 1 && <GroupNav group={group} page={page} tabs={finance ? FINANCE_TABS : groupTabs(group)} show={show} />}
          <Page page={page} role={role} show={show} scope={scope} scoped={scoped} addRef={addRef} finance={finance} quick={params.get('f') || ''} />
        </div>
        {PRODUCTION
          ? management && role !== 'Management' && <small className="note">Previewing the {role} role — you are signed in as Management; every change is recorded under your account.</small>
          : <small className="note">Expanded registers and filters • Local demonstration only • fictional candidate and transaction records • role preview is not security • do not enter real personal information.</small>}
      </main>
    </div>
  );
}

function GroupNav({ group, page, tabs, show }) {
  const overseas = group[0] === 'Overseas Recruitment';
  const list = overseas ? tabs.filter((k) => !['Interview Register', 'Agency Allocations'].includes(k)) : tabs;
  const { db, sales } = useV6();
  const pending = sales?.canApprove ? pendingCount(db) : 0; // Change #4: Management's pending conversion requests
  const label = (k) => (k === 'Sales CRM' ? 'Daily visits' : overseas && k === 'Candidate Sourcing' ? 'Candidates' : k === 'Converted Clients' && pending ? <>{k} <span className="nbadge" title="Pending approvals">{pending}</span></> : k);
  const active = (k) => page === k || (overseas && k === 'Job Orders' && ['Interview Register', 'Agency Allocations'].includes(page));
  return (
    <div className="domnav"><strong>{group[0].toUpperCase()}</strong>
      <div>{list.map((k) => <button key={k} className={active(k) ? 'primary' : ''} onClick={() => show(k)}>{label(k)}</button>)}</div>
    </div>
  );
}

function DomesticNav({ page, allowed, show }) {
  const tabs = DOMESTIC_TABS.filter((k) => allowed.includes(k));
  return (
    <div className="domnav"><strong>DOMESTIC RECRUITMENT</strong>
      <div>
        {DOMESTIC_MAIN.map(([k, l]) => <button key={k} className={page === k ? 'primary' : ''} onClick={() => show(k)}>{l}</button>)}
        <select aria-label="More domestic tools" value="" onChange={(e) => e.target.value && show(e.target.value)}>
          <option value="">More tools…</option>
          {tabs.filter((k) => !DOMESTIC_MAIN.some((x) => x[0] === k)).map((k) => <option key={k} value={k}>{domesticLabel(k)}</option>)}
        </select>
      </div>
    </div>
  );
}

function Page({ page, role, show, scope, scoped, addRef, finance, quick }) {
  const { db, canRestore, api, restore } = useV6();
  if (page === 'Dashboard') return <Dashboard role={role} onShow={show} />;
  if (page === 'Weekly Report') return <WeeklyReport role={role} />;
  if (page === 'Audit History' || page === 'Recycle Bin') return <AuditOrTrash key={page + JSON.stringify(Object.keys(db))} page={page} api={api} canRestore={canRestore} restore={restore} />;
  if (page === 'Domestic Dashboard' || page === 'Domestic Reports') return <DomesticOverview page={page} role={role} onShow={show} />;
  if (finance) return <FinancePage key={page} page={page} role={role} onShow={show} />;
  if (page === 'Sales Team') return <SalesTeam />;
  if (page === 'Payment Tracker') return <PaymentTracker quick={quick} onShow={show} />;
  if (page === VCM) return <VisaCandidatesPage section={quick} onShow={show} />;
  if (page === REMINDERS_PAGE) return <VisaRemindersPage key={quick} quick={quick} onShow={show} />;
  if (page === 'Employees') return <EmployeesAdmin />;
  if (!SCHEMAS[page]) return null;
  return (
    <>
      {page === 'Domestic Recruitment' && ['Management', 'Domestic'].includes(role) && <WorkerQuickView onAdd={() => addRef.current?.()} />}
      {page === 'Domestic Warranty' && <WarrantyPanel onShow={show} />}
      <Register key={page} page={page} role={role} scopeCompany={scope} scoped={scoped} onShow={show} addRef={addRef} />
    </>
  );
}

function AuditOrTrash({ page, api, canRestore, restore }) {
  const [items, setItems] = useState(null);
  const load = () => api.get(page === 'Audit History' ? '/v6/audit' : '/v6/trash').then((b) => setItems(b.items)).catch((e) => setItems([{ error: e.message }]));
  useEffect(() => { load(); }, [page]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="panel">
      {items === null ? <p>Loading…</p> : items[0]?.error ? <p>{items[0].error}</p>
        : page === 'Audit History' ? items.map((a, i) => <p key={i}>{a.date} · {a.page} · {a.action} · {a.record}</p>)
          : items.map((a) => { const first = String(a.data?.[SCHEMAS[a.page]?.[0] ?? (a.page === VC ? 'Candidate name' : '')] ?? ''); return <p key={a.id}>{a.page} · {first} {canRestore && <button onClick={async () => { if (await restore(a.id, first)) load(); }}>Restore</button>}</p>; })}
    </div>
  );
}

/** Login page of this website (the ERP is served under /erp/ on the site). */
const LOGIN_URL = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/login`;

/**
 * Sign Out (every role view): asks first, then ends the session on the server (the ERP refresh session is revoked and its
 * cookie cleared; the Marketing CRM session opened by the common sign-in too), forgets the in-memory access token and
 * replaces this page with the login page, so Back does not return to the signed-in screens.
 */
function SignOut() {
  const { api, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const signOut = async () => {
    setBusy(true);
    try {
      await fetch(`${api.base || ''}/api/crm/auth/logout`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' } }).catch(() => {});
      await logout();
    } catch { /* the page is replaced below; the server session is revoked or expires */ }
    window.location.replace(LOGIN_URL);
  };
  return (
    <>
      <button type="button" className="v6-signout" onClick={() => setOpen(true)} aria-label="Sign out">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>
        <span>Sign Out</span>
      </button>
      <Dialog open={open} onClose={() => !busy && setOpen(false)}>
        <div className="v6-signout-dlg" role="alertdialog" aria-labelledby="v6-signout-q">
          <h2 id="v6-signout-q">Are you sure you want to sign out?</h2>
          <div className="toolbar">
            <button type="button" onClick={() => setOpen(false)} disabled={busy} autoFocus>Cancel</button>
            <button type="button" className="primary" onClick={signOut} disabled={busy}>{busy ? 'Signing out…' : 'Sign Out'}</button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
