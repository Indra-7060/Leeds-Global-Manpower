import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Modal, Select, Textarea, fmtDateTime, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { useMeta } from './common';

const KEY = 'lgm.followup.popup.closed';
const closedIds = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '[]'); } catch { return []; } };
/** Qatar is UTC+3 all year: "YYYY-MM-DDTHH:MM" one hour from now, for the custom follow-up time. */
const inOneHour = () => new Date(Date.now() + 4 * 3600e3).toISOString().slice(0, 16);

/**
 * Pop-up reminder for follow-ups that are due: shown after sign-in and whenever one falls due while the app is open.
 * Each reminder can be marked done, moved to later, or opened; "Close" hides it until the next sign-in.
 */
export function FollowUpPopup() {
  const nav = useNavigate(); const toast = useToast(); const meta = useMeta();
  const [items, setItems] = useState([]);
  const [done, setDone] = useState(null); const [later, setLater] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.get('/follow-ups?bucket=due&mine=1').then((rows) => {
    const hidden = closedIds();
    setItems(rows.filter((f) => !hidden.includes(`${f.id}@${f.dueAt}`)));
  }).catch(() => {}), []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  useRealtime(['followup:changed', 'notification'], load);
  // wait while another dialog (a form being filled in) is open, instead of opening on top of it
  const [otherOpen, setOtherOpen] = useState(false);
  useEffect(() => { const t = setInterval(() => setOtherOpen(!!document.querySelector('[role=dialog]:not([aria-label^="🔔"])')), 1000); return () => clearInterval(t); }, []);
  const f = items[0];
  if (!f || otherOpen) return null;
  const next = () => { setDone(null); setLater(''); setItems((x) => x.slice(1)); };
  const close = () => { sessionStorage.setItem(KEY, JSON.stringify([...closedIds(), `${f.id}@${f.dueAt}`])); next(); };
  const run = async (fn, msg) => { setBusy(true); try { await fn(); toast(msg); next(); load(); } catch (e) { toast.error(e); } finally { setBusy(false); } };
  const overdue = new Date(f.dueAt) < new Date(Date.now() - 3600e3);
  return (
    <Modal open onClose={close} title={`🔔 Follow-up ${overdue ? 'overdue' : 'due now'}${items.length > 1 ? ` (1 of ${items.length})` : ''}`} footer={
      done !== null ? <>
        <Button loading={busy} onClick={() => run(() => api.post(`/follow-ups/${f.id}/complete`, { outcome: done.trim() }), 'Follow-up marked done')}>Save as done</Button>
        <Button safe variant="ghost" onClick={() => setDone(null)}>Back</Button>
      </> : <>
        <Button novalidate onClick={() => setDone('')}>✓ Mark done</Button>
        <Button variant="secondary" onClick={() => { close(); nav(f.visit ? `/visits/${f.visit.id}` : '/follow-ups?bucket=overdue'); }}>Open</Button>
        <Button safe variant="ghost" onClick={close}>Close</Button>
      </>}>
      <div className="flex flex-col gap-3 text-[15px]">
        <div>
          <div className="text-lg font-bold">{f.client.name}</div>
          <div className="text-sm text-muted">{[f.client.city, f.client.phone].filter(Boolean).join(' · ')}</div>
        </div>
        <div className="rounded-xl bg-surface-2 p-3">
          <div><span className="text-muted">Due:</span> <b className={overdue ? 'text-bad' : ''}>{fmtDateTime(f.dueAt)}</b></div>
          {f.note && <div className="mt-1"><span className="text-muted">What to do:</span> {f.note}</div>}
          {f.visit?.personMet && <div className="mt-1"><span className="text-muted">Person met:</span> {f.visit.personMet}</div>}
          {f.visit?.outcome && <div className="mt-1"><span className="text-muted">Last result:</span> {f.visit.outcome}</div>}
        </div>
        {done !== null ? (
          <Textarea autoFocus required label="What happened?" rows={3} value={done} onChange={(e) => setDone(e.target.value)} placeholder="e.g. Called Mr Ahmed – he will send the requirement next week" />
        ) : (
          <div data-form-scope className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <Select className="flex-1" label="Remind me later" required placeholder="Choose when…" value={later} onChange={(e) => setLater(e.target.value)}
              options={[['HOUR', 'In 1 hour'], ...(meta.data?.followTypes || []).filter((t) => t.key !== 'CUSTOM').map((t) => [t.key, t.label])]} />
            <Button variant="secondary" validate loading={busy} onClick={() => run(() => api.post(`/follow-ups/${f.id}/reschedule`, later === 'HOUR' ? { type: 'CUSTOM', dueAt: inOneHour() } : { type: later }), 'Follow-up moved')}>Move</Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
