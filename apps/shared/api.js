/**
 * API client for one website. The short-lived access token lives only in memory; the refresh token is an HttpOnly cookie
 * the browser sends to /api/<app>/auth/refresh. On a 401 the client refreshes once and retries.
 */
export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status; this.code = body?.error?.code; this.details = body?.error?.details; this.fields = body?.error?.details && typeof body.error.details === 'object' && !Array.isArray(body.error.details) ? body.error.details : {};
  }
}
/** Waits between refresh retries after a 429 / 5xx / network failure (about 7 s in all). */
export const REFRESH_RETRIES = [1000, 2000, 4000];
/** True only when the server refused the refresh cookie itself; any other failure is temporary. */
export const isSessionEnded = (e) => e?.status === 401 || e?.status === 403;
export function createApi(app, base = import.meta.env?.VITE_API_URL || '') {
  const prefix = `${base}/api/${app.toLowerCase()}`;
  let token = null;
  let refreshing = null;
  const listeners = new Set();
  const wsKey = `lgm-${app.toLowerCase()}-workspace`;
  const api = {
    app, prefix, base,
    get token() { return token; },
    setToken(t) { token = t; listeners.forEach((f) => f(t)); },
    onToken(f) { listeners.add(f); return () => listeners.delete(f); },
    get workspace() { return localStorage.getItem(wsKey) || ''; },
    setWorkspace(w) { if (w) localStorage.setItem(wsKey, w); else localStorage.removeItem(wsKey); },
    async refresh() {
      refreshing ??= (async () => {
        // A refused cookie (401/403) ends the session. A busy server (429), a server error or a dropped connection does not:
        // retry briefly, then report the error without signing the user out (the refresh cookie is still valid).
        for (let attempt = 0; ; attempt++) {
          let r;
          try { r = await fetch(`${prefix}/auth/refresh`, { method: 'POST', credentials: 'include' }); }
          catch { r = null; }
          const transient = !r || r.status === 429 || r.status >= 500;
          if (transient && attempt < REFRESH_RETRIES.length) { await new Promise((ok) => setTimeout(ok, REFRESH_RETRIES[attempt])); continue; }
          if (!r) throw new ApiError(0, { error: { code: 'NETWORK', message: 'The server cannot be reached. Check the connection and try again.' } });
          const b = await r.json().catch(() => ({}));
          if (!r.ok) throw new ApiError(r.status, b);
          api.setToken(b.accessToken); return b;
        }
      })().finally(() => { refreshing = null; });
      return refreshing;
    },
    async request(method, path, body, { raw = false, retry = true } = {}) {
      const headers = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (api.workspace) headers['X-Workspace'] = api.workspace;
      const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
      if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
      const r = await fetch(`${prefix}${path}`, { method, headers, credentials: 'include', body: body === undefined ? undefined : isForm ? body : JSON.stringify(body) });
      if (r.status === 401 && retry && !path.startsWith('/auth/login') && !path.startsWith('/auth/refresh')) {
        try { await api.refresh(); } catch (e) {
          if (!isSessionEnded(e)) throw e; // busy / offline: keep the user signed in (and their unsaved form); they can retry
          api.setToken(null); throw new ApiError(401, { error: { message: 'Your session has ended. Please sign in again.' } });
        }
        return api.request(method, path, body, { raw, retry: false });
      }
      if (raw) { if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => ({}))); return r; }
      const data = r.status === 204 ? null : await r.json().catch(() => ({}));
      if (!r.ok) throw new ApiError(r.status, data);
      return data;
    },
    get: (p) => api.request('GET', p),
    post: (p, b = {}) => api.request('POST', p, b),
    put: (p, b = {}) => api.request('PUT', p, b),
    del: (p, b) => api.request('DELETE', p, b), // optional body (e.g. a reason for an audited delete)
    upload: (p, form) => api.request('POST', p, form),
    /** Authenticated download (CSV exports, files) → saves via a temporary link. */
    async download(p, fallbackName = 'download') {
      const r = await api.request('GET', p, undefined, { raw: true });
      const name = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || fallbackName;
      const url = URL.createObjectURL(await r.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    },
    /** Opens a stored file in a new tab (blob URL, so the access token never appears in a URL). */
    async openFile(fileId) {
      const w = window.open('', '_blank');
      const r = await api.request('GET', `/files/${fileId}`, undefined, { raw: true });
      const url = URL.createObjectURL(await r.blob());
      if (w) w.location.href = url; else window.location.href = url;
    },
  };
  return api;
}
