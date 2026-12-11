import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, ErrorBox, Input, Modal, Select, Textarea, useAuth, useLoad } from '@lgm/shared';
import { api } from '../api';

const metaCache = {};
/** Task lists, users the current user may assign to, linkable record types (GET /tasks/meta); cached per signed-in user. */
export function useTaskMeta() {
  const { user } = useAuth(); const k = `${user?.id}:${api.workspace}`;
  return useLoad(() => (metaCache[k] ??= api.get('/tasks/meta').catch((e) => { delete metaCache[k]; throw e; })), [k]);
}

const STATE_TONE = { Done: 'green', 'No due date': 'gray', Upcoming: 'blue', 'Due today': 'amber', Overdue: 'red', Escalate: 'red' };
/** Same wording as the Next.js tasks page: "Escalate" shows as "Overdue — escalate". */
export const TaskStateBadge = ({ state }) => <Badge tone={STATE_TONE[state] || 'gray'}>{state === 'Escalate' ? 'Overdue — escalate' : state || '—'}</Badge>;
export const PriorityBadge = ({ priority }) => <Badge tone={priority === 'High' ? 'amber' : 'gray'}>{priority}</Badge>;

/** Link to the related record (or its free-text code when the record type is unknown / not visible). */
export function TaskLink({ task, className }) {
  if (!task?.linkedCode) return null;
  const text = `${task.linkLabel ? task.linkLabel + ' ' : ''}${task.linkedCode}`;
  return task.linkRoute
    ? <Link to={task.linkRoute} onClick={(e) => e.stopPropagation()} className={className || 'text-xs font-semibold text-primary hover:underline'}>↗ {text}</Link>
    : <span className={className || 'text-xs text-muted'}>{text}</span>;
}

/**
 * Create / edit a task. `preset` pre-fills a new task (e.g. { linkedEntity: 'orders', linkedId: 5, linkedCode: 'ORD-1001', title }).
 * Users without erp.tasks.assign only see themselves in "Assigned to" (the API enforces the same rule).
 */
export function TaskForm({ task, preset, onClose, onSaved }) {
  const { user } = useAuth(); const meta = useTaskMeta();
  const [v, setV] = useState({
    title: task?.title ?? preset?.title ?? '', kind: task?.kind ?? preset?.kind ?? 'Manual', priority: task?.priority ?? 'Normal',
    assigneeId: String(task?.assigneeId ?? preset?.assigneeId ?? user?.id ?? ''), dueDate: task?.dueDate ?? preset?.dueDate ?? '',
    linkedEntity: task?.linkedEntity ?? preset?.linkedEntity ?? '', linkedCode: task?.linkedCode ?? preset?.linkedCode ?? '', detail: task?.detail ?? preset?.detail ?? '',
  });
  const [linkedId, setLinkedId] = useState(task?.linkedId ?? preset?.linkedId ?? null);
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => { setV({ ...v, [k]: e.target.value }); if (k === 'linkedEntity' || k === 'linkedCode') setLinkedId(null); };
  const f = err?.fields || {};
  const m = meta.data;
  const users = m?.users || [];
  // keep the current assignee selectable even if the list does not include them (e.g. a now-inactive user)
  const userOptions = users.map((u) => [String(u.id), u.name]);
  if (task?.assignee && !users.some((u) => u.id === task.assigneeId)) userOptions.unshift([String(task.assigneeId), `${task.assignee.name} (current)`]);
  const entity = (m?.entities || []).find((e) => e.key === v.linkedEntity);
  const save = async () => {
    setBusy(true); setErr(null);
    const body = { ...v, assigneeId: Number(v.assigneeId) || undefined, dueDate: v.dueDate || null, linkedId: v.linkedEntity && linkedId ? linkedId : undefined };
    try { onSaved(task ? await api.put(`/tasks/${task.id}`, body) : await api.post('/tasks', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={task ? `Edit ${task.code}` : 'New task'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!m} onClick={save}>Save</Button></>}>
      <div className="flex flex-col gap-3">
        <ErrorBox error={meta.error} />
        <Input label="Task" required maxLength={200} value={v.title} onChange={set('title')} error={f.title} />
        <div className="grid grid-cols-2 gap-3">
          <Select label="Type" required options={m?.kinds || [v.kind]} value={v.kind} onChange={set('kind')} error={f.kind} />
          <Select label="Priority" required options={m?.priorities || [v.priority]} value={v.priority} onChange={set('priority')} error={f.priority} />
          <Select label="Assigned to" required placeholder="Choose…" options={userOptions} value={v.assigneeId} onChange={set('assigneeId')} error={f.assigneeId}
            hint={m && !m.canAssign ? 'Only the Managing Director or Admin Manager can assign tasks to other people.' : undefined} />
          <Input label="Due date" type="date" value={v.dueDate || ''} onChange={set('dueDate')} error={f.dueDate} />
          <Select label="Related record type" placeholder="— free text —" options={(m?.entities || []).map((e) => [e.key, e.label])} value={v.linkedEntity} onChange={set('linkedEntity')} error={f.linkedEntity} />
          <Input label={entity ? `${entity.label} ${entity.key === 'companies' ? 'name' : 'code'}` : 'Related record (e.g. ORD-1001)'} maxLength={40} value={v.linkedCode} onChange={set('linkedCode')} error={f.linkedCode}
            hint={entity ? 'Must be an existing record — it becomes a link.' : undefined} />
        </div>
        <Textarea label="Details" rows={4} maxLength={2000} value={v.detail} onChange={set('detail')} error={f.detail} />
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
