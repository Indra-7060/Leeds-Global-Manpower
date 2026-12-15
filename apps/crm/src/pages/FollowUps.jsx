import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge, Button, Card, CardBody, Empty, ErrorBox, Loading, Modal, PageHeader, Select, Tabs, Textarea, cx, fmtDateTime, since, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CompanyPicker, FollowUpPicker } from '../components/common';

export default function FollowUps() {
  const { can } = useAuth(); const toast = useToast(); const admin = can('crm.admin');
  const [sp, setSp] = useSearchParams();
  const bucket = sp.get('bucket') || 'today';
  const [userId, setUserId] = useState('');
  const qs = new URLSearchParams({ bucket, ...(userId ? { userId } : {}) }).toString();
  const list = useLoad(() => api.get(`/follow-ups?${qs}`), [qs]);
  const counts = useLoad(() => api.get('/follow-ups/counts'), []);
  const users = useLoad(() => (admin ? api.get('/users') : Promise.resolve([])), [admin]);
  const reload = () => { list.reload(); counts.reload(); };
  useRealtime(['followup:changed'], reload);
  const [act, setAct] = useState(null);
  const [adding, setAdding] = useState(false);
  const c = counts.data || {};
  return (
    <>
      <PageHeader title="Follow-ups" subtitle="Reminders are stored on the server and raised in the app when due." actions={<>
        <Button onClick={() => setAdding(true)}>+ New follow-up</Button>
        
      </>} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <Tabs value={bucket} onChange={(b) => setSp({ bucket: b })} tabs={[['overdue', 'Overdue', c.overdue], ['today', 'Today', c.today], ['upcoming', 'Upcoming', c.upcoming], ['done', 'Completed']]} />
        {admin && <div className="w-full sm:w-56"><Select aria-label="Executive" placeholder="Everyone" value={userId} onChange={(e) => setUserId(e.target.value)} options={(users.data || []).filter((u) => !u.placeholder).map((u) => [u.id, u.name])} /></div>}
      </div>
      <ErrorBox error={list.error} />
      {!list.data ? <Loading /> : list.data.length === 0 ? <Card><Empty title={bucket === 'overdue' ? 'Nothing overdue 🎉' : 'No follow-ups here'} /></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {list.data.map((f) => {
            const over = ['PENDING', 'SNOOZED'].includes(f.status) && new Date(f.dueAt) < new Date();
            return (
              <Card key={f.id} className={cx(over && 'border-bad/30')}><CardBody>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to={`/companies/${f.client.id}`} className="font-bold text-ink hover:text-primary">{f.client.name}</Link>
                    <div className={cx('text-sm', over ? 'font-semibold text-bad' : 'text-muted')}>{fmtDateTime(f.dueAt)}{over && ` · overdue ${since(f.dueAt)}`}</div>
                  </div>
                  <Badge tone={f.status === 'COMPLETED' ? 'green' : f.status === 'CANCELLED' ? 'gray' : over ? 'red' : f.status === 'SNOOZED' ? 'blue' : 'amber'}>{f.status === 'SNOOZED' ? 'Rescheduled' : f.status.toLowerCase()}</Badge>
                </div>
                {f.note && <p className="mt-2 text-[15px]">{f.note}</p>}
                {f.outcome && <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2 text-sm"><b>Result:</b> {f.outcome}</p>}
                <div className="mt-2 flex flex-wrap gap-x-4 text-xs text-muted">
                  {admin && <span>{f.assignedTo?.name}</span>}{f.client.phone && <a className="font-semibold text-primary" href={`tel:${f.client.phone}`}>📞 {f.client.phone}</a>}{f.visit && <Link className="text-primary" to={`/visits/${f.visit.id}`}>From visit · {f.visit.outcome}</Link>}
                </div>
                {['PENDING', 'SNOOZED'].includes(f.status) && <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setAct({ kind: 'complete', f })}>Mark done</Button>
                  <Button size="sm" variant="secondary" onClick={() => setAct({ kind: 'reschedule', f })}>Reschedule</Button>
                  <Button size="sm" variant="ghost" onClick={async () => {
                    // The reason is stored as the follow-up's outcome and shown in its history, so ask for it.
                    const reason = prompt('Cancel this follow-up? Give the reason (e.g. company closed, duplicate):');
                    if (reason === null) return;
                    if (!reason.trim()) { toast.error('Please give a reason for cancelling'); return; }
                    try { await api.post(`/follow-ups/${f.id}/cancel`, { reason: reason.trim() }); toast('Follow-up cancelled'); reload(); } catch (e) { toast.error(e); } }}>Cancel</Button>
                </div>}
              </CardBody></Card>
            );
          })}
        </div>
      )}
      {act && <FollowUpAction act={act} onClose={() => setAct(null)} onDone={() => { setAct(null); reload(); toast('Saved'); }} />}
      {adding && <NewFollowUp onClose={() => setAdding(false)} onDone={() => { setAdding(false); reload(); toast('Follow-up scheduled'); }} />}
    </>
  );
}
function FollowUpAction({ act, onClose, onDone }) {
  const [outcome, setOutcome] = useState('');
  const [next, setNext] = useState({ type: act.kind === 'complete' ? 'NONE' : '', dueAt: '', note: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return; setBusy(true);
    try {
      if (act.kind === 'complete') await api.post(`/follow-ups/${act.f.id}/complete`, { outcome, next: next.type && next.type !== 'NONE' ? next : undefined });
      else await api.post(`/follow-ups/${act.f.id}/reschedule`, next);
      onDone();
    } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={act.kind === 'complete' ? `Follow-up done · ${act.f.client.name}` : `Reschedule · ${act.f.client.name}`} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        {act.kind === 'complete' && <Textarea label="What happened?" required value={outcome} onChange={(e) => setOutcome(e.target.value)} />}
        <div><div className="mb-2 text-sm font-semibold text-ink-2">{act.kind === 'complete' ? 'Next follow-up' : 'New time'}</div><FollowUpPicker value={next} onChange={setNext} allowNone={act.kind === 'complete'} required={act.kind !== 'complete'} /></div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
function NewFollowUp({ onClose, onDone }) {
  const [company, setCompany] = useState({ clientId: null, name: '' });
  const [f, setF] = useState({ type: '', dueAt: '', note: '' });
  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const save = async () => { if (busy) return; setBusy(true); try { await api.post('/follow-ups', { clientId: company.clientId, ...f }); onDone(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  return (
    <Modal open onClose={onClose} title="New follow-up" footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        <CompanyPicker value={company} onChange={setCompany} label="Existing company" mustExist />
        {company.name && !company.clientId && <p className="text-xs text-warn">Pick a company from the list. New companies are added through a visit or the Companies page.</p>}
        <FollowUpPicker value={f} onChange={setF} allowNone={false} required />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
