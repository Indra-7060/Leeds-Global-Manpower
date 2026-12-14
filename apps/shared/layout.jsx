import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useAuth } from './auth';
import { onNotification, useRealtime } from './realtime';
import { Logo } from './auth';
import { Badge, ReadOnlyProvider, cx, useToast } from './ui';
import { since } from './format';

/**
 * Responsive app shell: fixed sidebar on desktop, slide-in drawer + bottom bar (first 4 items) on phones and tablets.
 * nav: [{ to, label, icon, perm?, module?, mobile? }]  (module = id in src/lib/access-config.ts)
 */
export function AppShell({ nav, appName, accent }) {
  const { user, logout, api, can } = useAuth();
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => setOpen(false), [loc.pathname]);
  // perm = API permission; module = the Managing Director's Roles & Access matrix (md / nitija / staff only — other roles have none)
  const allowed = (n) => (!n.perm || can(n.perm)) && (!n.module || !user?.access || (user.access[n.module] ?? 'none') !== 'none');
  const items = nav.filter(allowed).filter((n, i, a) => !n.section || (a[i + 1] && !a[i + 1].section));
  // a typed URL of a closed module shows a notice instead of the page (the API refuses it anyway)
  const owner = nav.filter((n) => n.to && n.to !== '/' && (loc.pathname === n.to || loc.pathname.startsWith(n.to + '/'))).sort((a, b) => b.to.length - a.to.length)[0];
  const denied = owner && !allowed(owner) ? owner : null;
  const viewOnly = !denied && owner?.module && user?.access?.[owner.module] === 'view' ? owner : null;
  const mobile = items.filter((n) => n.mobile).slice(0, 4);
  const ws = api.workspace || (user?.canSwitchWorkspace ? '' : '');
  const Links = ({ onClick }) => (
    <nav className="flex flex-col gap-0.5">
      {items.map((n) => n.section ? <div key={n.section} className="mt-4 px-3 pb-1 text-[11px] font-bold uppercase tracking-wider text-white/40">{n.section}</div> : (
        <NavLink key={n.to} to={n.to} end={n.to === '/'} onClick={onClick} className={({ isActive }) => cx('flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition', isActive ? 'bg-white text-primary-d shadow-sm' : 'text-white/80 hover:bg-white/10 hover:text-white')}>
          <span className="w-5 shrink-0 text-center text-base" aria-hidden>{n.icon}</span><span className="min-w-0 leading-snug">{n.label}</span>
        </NavLink>
      ))}
    </nav>
  );
  return (
    <div className="min-h-screen lg:pl-72">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-72 flex-col bg-primary-d px-4 py-5 lg:flex">
        <Brand appName={appName} accent={accent} />
        <div className="menu-scroll mt-6 flex-1 overflow-y-auto pr-1 pb-4"><Links /></div>
        <UserBox user={user} logout={logout} />
      </aside>
      {open && (
        <div className="no-print fixed inset-0 z-40 lg:hidden" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-ink/50" />
          <aside className="absolute inset-y-0 left-0 flex w-[82%] max-w-xs flex-col bg-primary-d px-4 py-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <Brand appName={appName} accent={accent} />
            <div className="mt-6 flex-1 overflow-y-auto"><Links onClick={() => setOpen(false)} /></div>
            <UserBox user={user} logout={logout} />
          </aside>
        </div>
      )}
      <header className="no-print sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-line bg-bg/90 px-4 backdrop-blur sm:px-6">
        <button className="grid h-10 w-10 place-items-center rounded-xl hover:bg-black/5 lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">☰</button>
        {/* On phones the app name gives way to the workspace controls (the logo stays), so the header never runs off-screen. */}
        <div className="flex min-w-0 items-center gap-2 lg:hidden"><Logo /><span className={cx('truncate font-bold', user?.canSwitchWorkspace && 'hidden sm:inline')}>{appName}</span></div>
        <div className="ml-auto flex min-w-0 items-center gap-2">
          {user?.canSwitchWorkspace && <WorkspaceSwitch api={api} />}
          {/* The switch already says "Demo data"; the badge is the only hint for roles that cannot switch. */}
          {ws === 'demo' && <Badge tone="gold" className={user?.canSwitchWorkspace ? 'hidden sm:inline-flex' : ''}>Demo data</Badge>}
          <Bell />
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 pb-28 pt-5 sm:px-6 lg:pb-10">{denied ? (
        <div role="alert" className="rounded-2xl border border-line bg-surface p-6"><h1 className="text-lg font-bold">No access</h1>
          <p className="mt-1 text-sm text-muted">Your role ({user?.roleLabel ?? user?.role}) does not have access to “{denied.label}”. Ask the Managing Director if you need it.</p>
          <NavLink to="/" className="mt-3 inline-block text-sm font-semibold text-primary">Back to the dashboard</NavLink></div>
      ) : <ReadOnlyProvider value={!!viewOnly}>
        {viewOnly && <div role="status" className="mb-4 rounded-2xl border border-warn/30 bg-warn-l px-4 py-3 text-sm text-ink"><b>View only.</b> Your role can look at “{viewOnly.label}” but not add, change or delete records. Ask the Managing Director if you need more.</div>}
        <Outlet /></ReadOnlyProvider>}</main>
      {mobile.length > 0 && (
        <nav className="no-print fixed inset-x-0 bottom-0 z-20 grid border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" style={{ gridTemplateColumns: `repeat(${mobile.length + 1}, minmax(0,1fr))` }}>
          {mobile.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => cx('flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold', isActive ? 'text-primary' : 'text-muted')}><span className="text-lg leading-none">{n.icon}</span>{n.short || n.label}</NavLink>)}
          <button onClick={() => setOpen(true)} className="flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold text-muted"><span className="text-lg leading-none">☰</span>More</button>
        </nav>
      )}
    </div>
  );
}
const Brand = ({ appName, accent }) => <div className="flex items-center gap-3 px-2 text-white"><Logo light /><div><div className="font-bold leading-tight">Leads Global</div><div className="text-xs text-white/60">{accent || appName}</div></div></div>;
function UserBox({ user, logout }) {
  const nav = useNavigate();
  return (
    <div className="mt-4 rounded-2xl bg-white/10 p-3 text-white">
      <div className="truncate font-semibold">{user?.name}</div>
      <div className="truncate text-xs text-white/60">{user?.roleLabel}</div>
      <div className="mt-2 flex gap-2 text-xs"><button onClick={() => nav('/change-password')} className="rounded-lg bg-white/10 px-2 py-1 hover:bg-white/20">Password</button><button onClick={logout} className="rounded-lg bg-white/10 px-2 py-1 hover:bg-white/20">Sign out</button></div>
    </div>
  );
}
function WorkspaceSwitch({ api }) {
  const [ws, setWs] = useState(api.workspace || 'default');
  return (
    <select aria-label="Workspace" className="min-w-0 max-w-[8.5rem] rounded-lg border border-line bg-white px-2 py-1.5 text-sm sm:max-w-none" value={ws} onChange={(e) => { const v = e.target.value; api.setWorkspace(v === 'default' ? '' : v); setWs(v); window.location.reload(); }}>
      <option value="default">Default workspace</option><option value="live">Live data</option><option value="demo">Demo data</option>
    </select>
  );
}
function Bell() {
  const { api } = useAuth();
  const nav = useNavigate(); const toast = useToast();
  const [data, setData] = useState({ items: [], unread: 0 });
  const [open, setOpen] = useState(false);
  const load = () => api.get('/notifications').then(setData).catch(() => {});
  useEffect(() => { load(); const off = onNotification((n) => { toast.info(n.title); load(); }); const t = setInterval(load, 60000); return () => { off?.(); clearInterval(t); }; }, []); // eslint-disable-line
  useRealtime(['notification'], load);
  const markAll = async () => { await api.post('/notifications/read', {}); load(); };
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="relative grid h-10 w-10 place-items-center rounded-xl hover:bg-black/5" aria-label={`Notifications (${data.unread} unread)`}>
        🔔{data.unread > 0 && <span className="absolute right-1 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-bad px-1 text-[11px] font-bold text-white">{data.unread}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-12 z-40 w-[min(92vw,380px)] overflow-hidden rounded-2xl border border-line bg-white shadow-xl">
          <div className="flex items-center justify-between border-b border-line px-4 py-3"><b>Notifications</b>{data.unread > 0 && <button className="text-sm font-semibold text-primary" onClick={markAll}>Mark all read</button>}</div>
          <ul className="max-h-96 divide-y divide-line overflow-y-auto">
            {data.items.length === 0 && <li className="px-4 py-8 text-center text-sm text-muted">No notifications</li>}
            {data.items.map((n) => (
              <li key={n.id}><button className={cx('w-full px-4 py-3 text-left hover:bg-surface-2', !n.readAt && 'bg-primary-xl/60')} onClick={async () => { setOpen(false); await api.post('/notifications/read', { ids: [n.id] }); load(); if (n.link) nav(n.link); }}>
                <div className="text-sm font-semibold">{n.title}</div>{n.body && <div className="mt-0.5 line-clamp-2 text-sm text-ink-2">{n.body}</div>}<div className="mt-1 text-xs text-muted">{since(n.createdAt)}</div>
              </button></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
