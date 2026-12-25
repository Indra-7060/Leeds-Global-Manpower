import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { connectRealtime } from './realtime';
import { isSessionEnded } from './api';
import { Button, Card, CardBody, ErrorBox, Input, Loading, useForm, useToast } from './ui';

const Ctx = createContext(null);
/** Per-sign-in choices kept in sessionStorage under 'lgm.' (e.g. reminders closed with "Close") end with the sign-in. */
const clearSignInState = () => { try { Object.keys(sessionStorage).filter((k) => k.startsWith('lgm.')).forEach((k) => sessionStorage.removeItem(k)); } catch { /* storage unavailable */ } };

export function AuthProvider({ api, children }) {
  const [state, setState] = useState({ user: null, ready: false, startError: null });
  useEffect(() => connectRealtime(api), [api]);
  const start = useCallback(() => {
    setState({ user: null, ready: false, startError: null });
    // Only a refused session sends the user to the sign-in page; a busy or unreachable server shows "try again" instead.
    api.refresh().then((b) => setState({ user: b.user, ready: true, startError: null }))
      .catch((e) => setState({ user: null, ready: true, startError: isSessionEnded(e) ? null : e }));
  }, [api]);
  useEffect(() => {
    start();
    return api.onToken((t) => { if (!t) setState((s) => ({ ...s, user: null })); });
  }, [api, start]);
  const login = useCallback(async (identifier, password) => {
    const b = await api.request('POST', '/auth/login', { identifier, password });
    clearSignInState(); api.setToken(b.accessToken); setState({ user: b.user, ready: true }); return b.user;
  }, [api]);
  const logout = useCallback(async () => { try { await api.post('/auth/logout'); } finally { clearSignInState(); api.setToken(null); setState({ user: null, ready: true }); } }, [api]);
  const reloadUser = useCallback(async () => { const b = await api.get('/auth/me'); setState({ user: b.user, ready: true }); }, [api]);
  return <Ctx.Provider value={{ api, ...state, retryStart: start, login, logout, reloadUser, can: (p) => !!state.user?.permissions?.includes(p),
    // money shown inside another module's screens: erp.finance AND (md / nitija / staff) its money module not closed by the MD.
    // Display only — the API applies the same rule and never sends the amounts.
    moneyOpen: (moduleId) => !!state.user?.permissions?.includes('erp.finance') && (state.user?.access?.[moduleId] ?? 'full') !== 'none' }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
export const useApi = () => useContext(Ctx).api;

/** Signed-in area: forces the first-login password change. */
export function RequireAuth({ children }) {
  const { user, ready, startError, retryStart } = useAuth();
  const loc = useLocation();
  if (!ready) return <div className="min-h-screen"><Loading /></div>;
  if (!user && startError) return (
    <div className="mx-auto max-w-md px-4 py-20"><Card><CardBody>
      <ErrorBox error={startError} />
      <p className="mt-3 text-sm text-muted">You are still signed in. Wait a moment and try again.</p>
      <Button className="mt-4" onClick={retryStart}>Try again</Button>
    </CardBody></Card></div>
  );
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />;
  if (user.mustChangePassword && loc.pathname !== '/change-password') return <Navigate to="/change-password" replace />;
  return children;
}

/** The V6.14 ERP (apps/erp/src/v6): where both sign-in pages lead after authentication. */
export const V6_URL = '/erp/v6';
const erpLogin = (api, identifier, password) => fetch(`${api.base || ''}/api/erp/auth/login`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) });

/**
 * home: where the section opens after sign-in when no specific page was asked for (the ERP passes "/v6").
 * openV6: CRM sign-in page — after a successful sign-in, also sign in to the ERP with the same credentials and open the V6.14 ERP;
 * accounts the ERP does not accept (CRM-only roles) stay in the Marketing CRM.
 */
/** common: the one sign-in page for everyone (no Marketing CRM / Recruitment ERP choice); also restores the CRM session where the role has one. */
export function LoginPage({ title, subtitle, accent = 'Marketing CRM', otherSite, home = '/', openV6 = false, common = false }) {
  const { api, login, user, ready } = useAuth();
  const nav = useNavigate(); const loc = useLocation();
  const f = useForm({ identifier: '', password: '' });
  const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  const from = loc.state?.from && loc.state.from !== '/' ? loc.state.from : null;
  if (ready && user) return <Navigate to={from || home} replace />;
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await login(f.values.identifier.trim(), f.values.password);
      if (common) { try { await fetch(`${api.base || ''}/api/crm/auth/login`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: f.values.identifier.trim(), password: f.values.password }) }); } catch { /* CRM session is optional */ } }
      if (openV6 && !from) {
        try { if ((await erpLogin(api, f.values.identifier.trim(), f.values.password)).ok) { window.location.assign(V6_URL); return; } } catch { /* stay in the CRM */ }
      }
      nav(from || home, { replace: true });
    }
    catch (err) {
      // One sign-in page for both sections: a correct login for an account of the other section opens that section.
      if (err.status === 403 && /cannot sign in to the/i.test(err.message)) {
        const other = accent === 'Marketing CRM' ? 'erp' : 'crm';
        try {
          const r = await fetch(`${api.base || ''}/api/${other}/auth/login`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: f.values.identifier.trim(), password: f.values.password }) });
          if (r.ok) { window.location.assign(other === 'erp' ? V6_URL : `/${other}/`); return; }
        } catch { /* fall through to the original message */ }
      }
      setError(err); f.setErrors(err.fields || {});
    } finally { setBusy(false); }
  };
  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden overflow-hidden bg-primary-d p-12 text-white lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 -top-24 h-96 w-96 rounded-full bg-white/5" /><div className="absolute -bottom-32 -left-16 h-[28rem] w-[28rem] rounded-full bg-gold/10" />
        <div className="relative flex items-center gap-3"><Logo light /><div><div className="font-bold">Leads Global Manpower</div><div className="text-sm text-white/70">Doha · Qatar</div></div></div>
        <div className="relative"><div className="mb-3 inline-block rounded-full bg-white/10 px-3 py-1 text-sm font-semibold text-gold-l">{accent}</div><h1 className="max-w-md text-4xl font-bold leading-tight">{title}</h1><p className="mt-4 max-w-md text-white/75">{subtitle}</p></div>
        <div className="relative text-sm text-white/60">Secure sign-in · sessions end automatically after inactivity</div>
      </div>
      <div className="flex items-center justify-center p-5">
        <Card className="w-full max-w-md">
          <CardBody className="p-6 sm:p-8">
            <div className="mb-6 flex items-center gap-3 lg:hidden"><Logo /><div><div className="font-bold">Leads Global</div><div className="text-sm text-muted">{accent}</div></div></div>
            {!common && <AppSwitch current={accent} />}
            <h2 className="text-2xl font-bold">Sign in</h2>
            <p className="mb-6 mt-1 text-sm text-muted">Use your username or e-mail address.</p>
            <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
              <Input label="Username or e-mail" autoComplete="username" required autoFocus {...f.bind('identifier')} />
              <Input label="Password" type="password" autoComplete="current-password" required {...f.bind('password')} />
              <ErrorBox error={error} />
              <Button type="submit" size="lg" loading={busy}>Sign in</Button>
            </form>
            <p className="mt-6 text-xs text-muted">Forgot your password? Ask your administrator for a reset link.{otherSite && <> · {otherSite}</>}</p>
            {import.meta.env.VITE_CLASSIC_ERP === '1' && (
              <p className="mt-2 text-xs text-muted">Looking for the earlier ERP? <a className="font-semibold text-primary-d hover:underline" href="/login?classic=1">Open Classic ERP</a></p>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
/** Marketing CRM ⇄ Recruitment ERP switch on the sign-in page (the two sections live under /crm and /erp of the same site). */
const APPS = [['Marketing CRM', '/crm/login', 'Marketing'], ['Recruitment ERP', '/erp/login', 'Recruitment']];
function AppSwitch({ current }) {
  return (
    <div role="tablist" aria-label="Choose the section" className="mb-6 grid grid-cols-2 gap-1 rounded-xl bg-surface-2 p-1">
      {APPS.map(([name, href, short]) => {
        const on = name === current;
        return (
          <a key={name} role="tab" aria-selected={on} href={on ? undefined : href} onClick={on ? (e) => e.preventDefault() : undefined}
            className={`rounded-lg px-3 py-2 text-center text-sm font-semibold transition ${on ? 'bg-white text-primary-d shadow-sm' : 'text-muted hover:bg-white/60 hover:text-ink'}`}>
            <span className="hidden sm:inline">{name}</span><span className="sm:hidden">{short}</span>
          </a>
        );
      })}
    </div>
  );
}
export const Logo = ({ light }) => <div className={`grid h-10 w-10 place-items-center rounded-xl font-black ${light ? 'bg-white text-primary-d' : 'bg-primary text-white'}`}>LG</div>;

export function ChangePasswordPage() {
  const { api, user, reloadUser, logout } = useAuth();
  const toast = useToast(); const nav = useNavigate();
  const f = useForm({ currentPassword: '', newPassword: '', confirm: '' });
  const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault(); setError(null);
    if (f.values.newPassword !== f.values.confirm) return f.setErrors({ confirm: 'Passwords do not match' });
    setBusy(true);
    try { await api.post('/auth/change-password', { currentPassword: f.values.currentPassword, newPassword: f.values.newPassword }); await reloadUser(); toast('Password changed'); nav('/'); }
    catch (err) { setError(err); f.setErrors(err.fields || {}); } finally { setBusy(false); }
  };
  return (
    <div className="mx-auto flex min-h-[70vh] max-w-md items-center p-4">
      <Card className="w-full"><CardBody className="p-6">
        <h1 className="text-xl font-bold">{user?.mustChangePassword ? 'Choose your own password' : 'Change password'}</h1>
        <p className="mb-5 mt-1 text-sm text-muted">At least 10 characters with upper-case and lower-case letters and a number.</p>
        <form onSubmit={submit} className="flex flex-col gap-4">
          <Input label="Current password" type="password" autoComplete="current-password" required {...f.bind('currentPassword')} />
          <Input label="New password" type="password" autoComplete="new-password" required {...f.bind('newPassword')} />
          <Input label="Repeat new password" type="password" autoComplete="new-password" required {...f.bind('confirm')} />
          <ErrorBox error={error} />
          <div className="flex gap-2"><Button type="submit" loading={busy}>Save password</Button>{user?.mustChangePassword ? <Button type="button" variant="ghost" onClick={logout}>Sign out</Button> : <Button type="button" variant="ghost" onClick={() => nav(-1)}>Cancel</Button>}</div>
        </form>
      </CardBody></Card>
    </div>
  );
}
/** /reset-password?token=… — one-time link created by an administrator. */
export function ResetPasswordPage() {
  const { api } = useAuth();
  const [sp] = useSearchParams(); const nav = useNavigate(); const toast = useToast();
  const f = useForm({ newPassword: '', confirm: '' });
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (f.values.newPassword !== f.values.confirm) return f.setErrors({ confirm: 'Passwords do not match' });
    try { await api.post('/auth/reset-password', { token: sp.get('token') || '', newPassword: f.values.newPassword }); toast('Password set – please sign in'); nav('/login'); }
    catch (err) { setError(err); f.setErrors(err.fields || {}); }
  };
  return (
    <div className="mx-auto flex min-h-screen max-w-md items-center p-4"><Card className="w-full"><CardBody className="p-6">
      <h1 className="mb-4 text-xl font-bold">Set a new password</h1>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Input label="New password" type="password" autoComplete="new-password" required {...f.bind('newPassword')} />
        <Input label="Repeat new password" type="password" autoComplete="new-password" required {...f.bind('confirm')} />
        <ErrorBox error={error} /><Button type="submit">Save</Button>
      </form>
    </CardBody></Card></div>
  );
}
