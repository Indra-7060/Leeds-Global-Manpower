import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useApi } from '@lgm/shared';

/**
 * The V6.14 registers of the signed-in workspace, loaded from /api/erp/v6 and saved there (the prototype used localStorage).
 * db[register] = entries with their field values and `id`; keyed[register][key] = settings such as rates per allocation line.
 */
const Ctx = createContext(null);
export const useV6 = () => useContext(Ctx);

export function V6Provider({ children }) {
  const api = useApi();
  const [state, setState] = useState({ db: null, keyed: {}, role: null, canRemove: false, canRestore: false, sales: null, recruiters: null, error: null });
  const reload = useCallback(async () => {
    try {
      const b = await api.get('/v6/data');
      setState({ db: b.records, keyed: b.keyed, role: b.role, canRemove: b.canRemove, canRestore: b.canRestore, sales: b.sales, recruiters: b.recruiters ?? null, error: null }); // role and rights decided by the server
      return b;
    } catch (e) { setState((s) => ({ ...s, error: e })); throw e; }
  }, [api]);
  useEffect(() => { reload().catch(() => {}); }, [reload]);
  // Change #4: Management sees new conversion requests (Pending Approvals) without signing in again — refresh while the tab is
  // open and whenever it comes back into view.
  const approver = !!state.sales?.canApprove;
  useEffect(() => {
    if (!approver) return undefined;
    const tick = () => { if (document.visibilityState === 'visible') reload().catch(() => {}); };
    const t = setInterval(tick, 30000);
    window.addEventListener('focus', tick);
    return () => { clearInterval(t); window.removeEventListener('focus', tick); };
  }, [approver, reload]);

  /** Saves operations in one transaction, then reloads. Shows the server's message and returns false if it fails. */
  const commit = useCallback(async (ops, log) => {
    if (!ops.length) return true;
    try { await api.post('/v6/commit', { ops, log }); await reload(); return true; }
    catch (e) { window.alert(e.message); return false; }
  }, [api, reload]);
  const remove = useCallback(async (id, reason, record) => {
    try { await api.post(`/v6/records/${id}/remove`, { reason, record }); await reload(); return true; } catch (e) { window.alert(e.message); return false; }
  }, [api, reload]);
  const restore = useCallback(async (id, record) => {
    try { await api.post(`/v6/records/${id}/restore`, { record }); await reload(); return true; } catch (e) { window.alert(e.message); return false; }
  }, [api, reload]);

  /** Change #4: Sales CRM writes go through /v6/sales (server rules). Returns the response, or null after showing the message. */
  const salesCall = useCallback(async (path, body) => {
    try { const b = await api.post('/v6/sales/' + path, body); await reload(); return b; }
    catch (e) { window.alert(e.message); return null; }
  }, [api, reload]);
  const db = state.db ? new Proxy(state.db, { get: (t, k) => t[k] ?? [] }) : null;
  return <Ctx.Provider value={{ ...state, db, api, reload, commit, remove, restore, salesCall }}>{children}</Ctx.Provider>;
}

/** Entry without its id, for saving. */
export const fields = (r) => { const { id: _id, ...rest } = r; return rest; };
