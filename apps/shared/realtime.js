import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';

let socket = null;
let current = null;
/** One Socket.IO connection per tab, authenticated with the in-memory access token. */
export function connectRealtime(api) {
  const connect = (t) => {
    if (socket) { socket.disconnect(); socket = null; }
    if (!t) return;
    socket = io(api.base || undefined, { path: '/socket.io', auth: { token: t, app: api.app }, transports: ['websocket', 'polling'], withCredentials: true });
    current = socket;
  };
  connect(api.token);
  return api.onToken(connect);
}
/** Calls cb (debounced) whenever one of the server's "something changed" events arrives. */
export function useRealtime(events, cb, delay = 300) {
  const ref = useRef(cb); ref.current = cb;
  useEffect(() => {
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
export const onNotification = (cb) => { const s = current; s?.on('notification', cb); return () => s?.off('notification', cb); };
