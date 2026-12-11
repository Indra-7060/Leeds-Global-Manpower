import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

/**
 * "Something changed" signals for the websites.
 *  • Socket mode (default, local development with the standalone API server): one Socket.IO connection per tab.
 *  • Poll mode (VITE_REALTIME=poll, used on Vercel, where functions cannot hold WebSocket connections): every POLL_MS while
 *    the tab is visible (and at once when it becomes visible again) every subscribed screen re-reads its data over REST,
 *    which enforces permissions exactly as before. New notifications are detected by polling /notifications.
 */
export const POLL = import.meta.env?.VITE_REALTIME === 'poll';
export const POLL_MS = 30_000;

let socket = null;
let current = null;
let pollApi = null;
const ticks = new Set();
let timer = null;
const tick = () => { if (document.visibilityState === 'visible' && pollApi?.token) ticks.forEach((f) => f()); };
function startTicker() {
  if (timer) return;
  timer = setInterval(tick, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(); });
}

/** One Socket.IO connection per tab (socket mode), authenticated with the in-memory access token; poll mode just remembers the API. */
export function connectRealtime(api) {
  if (POLL) { pollApi = api; startTicker(); return () => {}; }
  const connect = (t) => {
    if (socket) { socket.disconnect(); socket = null; }
    if (!t) return;
    socket = io(api.base || undefined, { path: '/socket.io', auth: { token: t, app: api.app }, transports: ['websocket', 'polling'], withCredentials: true });
    current = socket;
  };
  connect(api.token);
  return api.onToken(connect);
}
/** Calls cb (debounced) whenever one of the server's "something changed" events arrives (socket mode) or on each poll (poll mode). */
export function useRealtime(events, cb, delay = 300) {
  const ref = useRef(cb); ref.current = cb;
  useEffect(() => {
    if (POLL) { const f = () => ref.current(); ticks.add(f); return () => { ticks.delete(f); }; }
    let t = null; let s = null;
    const handler = () => { clearTimeout(t); t = setTimeout(() => ref.current(), delay); };
    const attach = () => { if (s === current || !current) return; detach(); s = current; for (const e of events) s.on(e, handler); };
    const detach = () => { if (s) for (const e of events) s.off(e, handler); s = null; };
    attach();
    const poll = setInterval(attach, 1000); // picks up a reconnect with a new token
    return () => { clearInterval(poll); clearTimeout(t); detach(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events.join(','), delay]);
}
/** Calls cb with each NEW notification for the signed-in user. */
export const onNotification = (cb) => {
  if (!POLL) { const s = current; s?.on('notification', cb); return () => s?.off('notification', cb); }
  let seen = null; // highest id already known; the first poll only sets it, so old notifications do not pop up again
  const check = async () => {
    try {
      const { items = [] } = await pollApi.get('/notifications');
      const max = items.reduce((m, n) => Math.max(m, n.id), 0);
      if (seen !== null) items.filter((n) => n.id > seen && !n.readAt).reverse().forEach(cb);
      seen = Math.max(seen ?? 0, max);
    } catch { /* offline or signed out: try again on the next poll */ }
  };
  if (pollApi?.token) check();
  ticks.add(check);
  return () => { ticks.delete(check); };
};
