import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Badge, Button, Card, CardBody, DL, DataTable, Empty, ErrorBox, Input, Loading, Modal, PageHeader, Pager, Select, Stat, Tabs, fmtDate, fmtDateTime, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { PriorityBadge, TaskForm, TaskLink, TaskStateBadge, useTaskMeta } from '../components/TaskForm';

/**
 * Tasks & Alerts (Next.js src/app/(app)/tasks/page.tsx): staff tasks with owners and due dates, plus read-only
 * "Reminders from the records". Detail opens in a panel via ?id=…; ?new=1&entity=orders&linkedId=5&code=ORD-1001 pre-fills a new task.
 */
const STATE_LABEL = { Escalate: 'Overdue — escalate' };
const blankFilters = { q: '', state: '', priority: '', kind: '', assigneeId: '', sort: '', page: 1 };

export default function Tasks() {
  const toast = useToast(); const meta = useTaskMeta(); const m = meta.data;
  const [sp, setSp] = useSearchParams();
  const [tab, setTab] = useState('mine');
  const [f, setF] = useState(blankFilters);
  const setFilter = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e, page: 1 });
  const qs = new URLSearchParams(Object.entries({ ...f, scope: tab }).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/tasks?${qs}`), [qs]);
  const summary = useLoad(() => api.get('/tasks/summary'), []);
  const reload = () => { rows.reload(); summary.reload(); };
  useRealtime(['task:changed'], reload);
  const [editing, setEditing] = useState(null); // null | 'new' | task
  const openId = Number(sp.get('id')) || null;
  const preset = sp.get('new') ? { linkedEntity: sp.get('entity') || '', linkedId: Number(sp.get('linkedId')) || null, linkedCode: sp.get('code') || '', title: sp.get('title') || '' } : null;
  const clearParams = () => setSp({}, { replace: true });
  const showTask = (t) => setSp({ id: String(t.id) });

  const toggle = async (t) => {
    try { const x = await api.post(`/tasks/${t.id}/${t.status === 'Done' ? 'reopen' : 'done'}`); toast(`Task ${x.code} ${x.status === 'Done' ? 'marked done' : 'reopened'}`); reload(); }
    catch (e) { toast.error(e); }
  };
  const remove = async (t) => {
    if (!window.confirm(`Delete task ${t.code} “${t.title}”? This cannot be undone (it stays in the activity log).`)) return false;
    try { await api.del(`/tasks/${t.id}`); toast(`Task ${t.code} deleted`); reload(); return true; } catch (e) { toast.error(e); return false; }
  };
  const s = summary.data;
  const tabs = [['mine', 'My tasks', s?.mine?.open], ['created', 'Created by me'], ...(m?.canAssign ? [['all', 'All tasks', s?.open]] : [])];
  const statFilter = (state) => () => setF({ ...blankFilters, state });

  return (
    <>
      <PageHeader title="Tasks & Alerts" subtitle="Staff tasks with owners and due dates, and reminders computed from the records"
        actions={<><Button onClick={() => setEditing('new')}>+ New task</Button><Button safe variant="secondary" onClick={() => api.download(`/tasks?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open tasks" value={s ? s.open : '…'} hint={s?.scope === 'all' ? 'All staff' : 'Yours'} onClick={statFilter('Open')} />
        <Stat label="Overdue" tone="red" value={s ? s.overdue : '…'} hint="Past due date" onClick={statFilter('Late')} />
        <Stat label="Needs escalation" tone="amber" value={s ? s.escalate : '…'} hint={`${s?.escalateAfterDays ?? 3}+ days late`} onClick={statFilter('Escalate')} />
        <Stat label="Due today" tone="blue" value={s ? s.dueToday : '…'} hint="Today" onClick={statFilter('Due today')} />
      </div>
      <ErrorBox error={summary.error || meta.error} />

      <Tabs tabs={tabs} value={tab} onChange={(k) => { setTab(k); setF({ ...f, page: 1 }); }} />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-3 lg:grid-cols-7">
        <Input label="Search" className="sm:col-span-3 lg:col-span-2" placeholder="Code, title, details, record, person" value={f.q} onChange={setFilter('q')} />
        <Select label="State" placeholder="Any" value={f.state} onChange={setFilter('state')}
          options={[['Open', 'All open'], ['Late', 'Overdue (incl. escalate)'], ...(m?.states || []).map((x) => [x, STATE_LABEL[x] || x])]} />
        <Select label="Priority" placeholder="Any" options={m?.priorities || []} value={f.priority} onChange={setFilter('priority')} />
        <Select label="Type" placeholder="Any" options={m?.kinds || []} value={f.kind} onChange={setFilter('kind')} />
        {m?.canAssign && <Select label="Assigned to" placeholder="Anyone" options={(m.users || []).map((u) => [String(u.id), u.name])} value={f.assigneeId} onChange={setFilter('assigneeId')} />}
        <Select label="Sort" options={[['', 'Due date (earliest first)'], ['due_desc', 'Due date (latest first)'], ['created_desc', 'Newest first']]} value={f.sort} onChange={setFilter('sort')} />
      </CardBody></Card>

      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <Loading /> : (
        <DataTable rows={rows.data?.items || []} onRowClick={showTask} empty={f.q || f.state || f.priority || f.kind || f.assigneeId ? 'No tasks match these filters' : 'No tasks yet'} columns={[
          { key: 'code', label: 'Task', render: (t) => <b className="text-primary">{t.code}</b> },
          { key: 'title', label: 'Title', render: (t) => <div className="min-w-0"><div className={t.status === 'Done' ? 'text-muted line-through' : 'font-medium'}>{t.title}</div><TaskLink task={t} /></div> },
          { key: 'kind', label: 'Type', hideMobile: true },
          { key: 'assignee', label: 'Assigned to', render: (t) => t.assignee?.name ?? '—' },
          { key: 'due', label: 'Due', render: (t) => (t.dueDate ? <span>{fmtDate(t.dueDate)}{t.daysLate > 0 && <span className="ml-1 text-xs font-semibold text-bad">({t.daysLate} d late)</span>}</span> : '—') },
          { key: 'priority', label: 'Priority', hideMobile: true, render: (t) => <PriorityBadge priority={t.priority} /> },
          { key: 'state', label: 'State', render: (t) => <TaskStateBadge state={t.state} /> },
          { key: 'actions', label: '', className: 'whitespace-nowrap', render: (t) => (
            <div className="flex justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
              {t.can.toggle && <Button size="sm" variant={t.status === 'Done' ? 'secondary' : 'primary'} onClick={() => toggle(t)}>{t.status === 'Done' ? 'Reopen' : 'Done'}</Button>}
              {t.can.edit && <Button size="sm" variant="secondary" onClick={() => setEditing(t)}>Edit</Button>}
              {t.can.delete && <Button size="sm" variant="ghost" className="text-bad" onClick={() => remove(t)}>Delete</Button>}
            </div>) },
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setF({ ...f, page })} />

      <Reminders />

      <Card className="mt-4"><CardBody className="text-sm text-ink-2">
        Reminders are shown here and on the dashboard. <b>E-mail and WhatsApp sending is not connected</b> — that needs an approved provider, message templates and consent.
        People are notified inside the ERP when a task is assigned to them. Staff can only see and complete their own tasks; the Managing Director and Admin Managers can assign, see all and delete.
      </CardBody></Card>

      {(editing || preset) && <TaskForm task={editing && editing !== 'new' ? editing : null} preset={editing ? null : preset}
        onClose={() => { setEditing(null); if (preset) clearParams(); }}
        onSaved={(t) => { const isNew = editing === 'new' || !editing; setEditing(null); toast(`Task ${t.code} ${isNew ? 'created' : 'saved'}`); reload(); if (preset || openId) setSp({ id: String(t.id) }, { replace: true }); }} />}
      {openId && !editing && !preset && <TaskDetail id={openId} onClose={clearParams} onEdit={setEditing} onToggle={toggle} onDelete={async (t) => { if (await remove(t)) clearParams(); }} />}
    </>
  );
}

function TaskDetail({ id, onClose, onEdit, onToggle, onDelete }) {
  const t = useLoad(() => api.get(`/tasks/${id}`), [id]);
  const h = useLoad(() => api.get(`/tasks/${id}/history`), [id]);
  useRealtime(['task:changed'], () => { t.reload(); h.reload(); });
  const x = t.data;
  return (
    <Modal wide open onClose={onClose} title={x ? `${x.code} · ${x.title}` : 'Task'} footer={x && <>
      {x.can.delete && <Button variant="ghost" className="mr-auto text-bad" onClick={() => onDelete(x)}>Delete</Button>}
      {x.can.edit && <Button variant="secondary" onClick={() => onEdit(x)}>Edit</Button>}
      {x.can.toggle && <Button onClick={async () => { await onToggle(x); t.reload(); h.reload(); }}>{x.status === 'Done' ? 'Reopen' : 'Mark done'}</Button>}
    </>}>
      <ErrorBox error={t.error} />
      {!x && !t.error ? <Loading /> : x && (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2"><TaskStateBadge state={x.state} /><PriorityBadge priority={x.priority} /><Badge>{x.kind}</Badge>
            {x.daysLate > 0 && <span className="text-sm font-semibold text-bad">{x.daysLate} day(s) late</span>}</div>
          <DL items={[
            ['Assigned to', x.assignee?.name], ['Created by', x.createdBy?.name], ['Due date', x.dueDate ? fmtDate(x.dueDate) : 'No due date'], ['Status', x.status],
            ['Related record', x.linkedCode ? <TaskLink task={x} className={x.linkRoute ? 'font-semibold text-primary hover:underline' : ''} /> : ''],
            ['Completed', x.doneAt ? fmtDateTime(x.doneAt) : ''], ['Created', fmtDateTime(x.createdAt)], ['Assignee notified', x.notifiedAt ? fmtDateTime(x.notifiedAt) : ''],
          ]} />
          {x.detail && <div><div className="text-xs font-semibold uppercase tracking-wide text-muted">Details</div><p className="mt-1 whitespace-pre-wrap text-[15px]">{x.detail}</p></div>}
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">History</div>
            <ErrorBox error={h.error} />
            {h.loading && !h.data ? <Loading /> : !h.data?.length ? <p className="text-sm text-muted">No history yet.</p> : (
              <ul className="divide-y divide-line rounded-xl border border-line text-sm">
                {h.data.map((a) => <li key={a.id} className="flex flex-col gap-0.5 px-3 py-2 sm:flex-row sm:justify-between"><span>{a.text}</span><span className="shrink-0 text-xs text-muted">{a.user?.name ?? 'System'} · {fmtDateTime(a.at)}{a.app ? '' : ' · old app'}</span></li>)}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

const LEVEL_TONE = { Expired: 'red', Overdue: 'red', 'Within 7 days': 'red', 'Within 30 days': 'amber', 'Within 90 days': 'blue', Pending: 'gray' };
function Reminders() {
  const r = useLoad(() => api.get('/tasks/reminders'), []);
  const [open, setOpen] = useState(null);
  const items = (r.data?.items || []).map((x, i) => ({ ...x, id: i }));
  return (
    <section className="mt-6">
      <div className="mb-2 flex items-end justify-between gap-2">
        <div><h2 className="text-lg font-bold">Reminders from the records</h2><p className="text-sm text-muted">Computed live from orders, candidates, contracts, domestic cases and fees — read-only, nothing is sent.</p></div>
        <Button size="sm" variant="secondary" loading={r.loading} onClick={r.reload}>Refresh</Button>
      </div>
      <ErrorBox error={r.error} />
      {r.loading && !r.data ? <Loading /> : !items.length ? <Card><Empty title="Nothing needs attention." /></Card> : (
        <DataTable rows={items} onRowClick={(x) => setOpen(open === x.id ? null : x.id)} columns={[
          { key: 'when', label: 'Date', render: (x) => (x.when === 'Now' ? 'Now' : fmtDate(x.when)) },
          { key: 'what', label: 'Reminder', render: (x) => <div>{x.link ? <Link to={x.link} onClick={(e) => e.stopPropagation()} className="font-medium text-primary hover:underline">{x.what}</Link> : x.what}
            {open === x.id && x.items?.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs text-muted">{x.items.map((s, i) => <li key={i}>{s}</li>)}</ul>}
            {open !== x.id && x.items?.length > 0 && <div className="text-xs text-muted">Click to show {x.items.length === 8 ? 'the first 8' : 'them'}</div>}</div> },
          { key: 'owner', label: 'Owner role' },
          { key: 'level', label: 'Level', render: (x) => <Badge tone={LEVEL_TONE[x.level] || 'gray'}>{x.level}</Badge> },
        ]} />
      )}
    </section>
  );
}
