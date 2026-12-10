import { useState } from 'react';
import { Badge, Button, Card, CardBody, DataTable, Input, Modal, PageHeader, Select, Textarea, ErrorBox, fmtDate, fmtDateTime, fmtTime, getPosition, todayQatar, useAuth, useForm, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';

/** Office check-in / check-out (start and end of the working day) — separate from company-visit check-in. */
export function OfficeCard({ compact }) {
  const toast = useToast();
  const t = useLoad(() => api.get('/attendance/today'), []);
  useRealtime(['attendance:changed'], t.reload);
  const [busy, setBusy] = useState(false);
  const act = async (kind) => {
    setBusy(true);
    try { const r = await api.post(`/attendance/${kind}`, await getPosition()); toast(kind === 'check-in' ? 'Checked in at the office' : 'Checked out of the office'); if (r?.warning) toast.info(r.warning); t.reload(); }
    catch (e) { toast.error(e); } finally { setBusy(false); }
  };
  const a = t.data;
  return (
    <Card><CardBody className={compact ? '' : 'p-6'}>
      <div className="text-xs font-semibold uppercase tracking-wide text-muted">Office attendance · today</div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <div>
          {a?.checkInAt ? <div className="text-lg font-bold">In {fmtTime(a.checkInAt)}{a.checkOutAt && <> · Out {fmtTime(a.checkOutAt)}</>}</div> : <div className="text-lg font-bold text-muted">Not checked in</div>}
          {a?.status && a.status !== 'PRESENT' && <Badge tone="amber">{a.status}</Badge>}
        </div>
        {!a?.checkInAt ? <Button loading={busy} onClick={() => act('check-in')}>Check in</Button> : !a.checkOutAt ? <Button variant="secondary" loading={busy} onClick={() => act('check-out')}>Check out</Button> : <Badge tone="green">Day complete</Badge>}
      </div>
    </CardBody></Card>
  );
}

export default function Attendance() {
  const { can } = useAuth();
  const admin = can('crm.admin');
  const toast = useToast();
  const month = todayQatar().slice(0, 8) + '01';
  const [q, setQ] = useState({ from: month, to: todayQatar(), userId: '' });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/attendance?${qs}`), [qs]);
  const users = useLoad(() => (admin ? api.get('/users') : Promise.resolve([])), [admin]);
  useRealtime(['attendance:changed'], rows.reload);
  const [edit, setEdit] = useState(null); const [adding, setAdding] = useState(false); const [removing, setRemoving] = useState(null); const [showHistory, setShowHistory] = useState(false);
  const executives = (users.data || []).filter((u) => !u.placeholder && u.active !== false);
  const changed = (msg) => { setEdit(null); setAdding(false); setRemoving(null); rows.reload(); toast(msg); };
  return (
    <>
      <PageHeader title="Office attendance" subtitle="Start and end of the working day. Company visits are tracked separately." actions={<>{admin && <Button onClick={() => setAdding(true)}>+ Add attendance</Button>}<Button variant="secondary" onClick={() => api.download(`/attendance?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button>{admin && <Button variant="ghost" onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'Hide' : 'Change'} history</Button>}</>} />
      <div className="mb-5 max-w-md"><OfficeCard /></div>
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-4">
        <Input label="From" type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value })} />
        <Input label="To" type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value })} />
        {admin && <Select label="Executive" placeholder="Everyone" value={q.userId} onChange={(e) => setQ({ ...q, userId: e.target.value })} options={(users.data || []).filter((u) => !u.placeholder).map((u) => [u.id, u.name])} />}
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data || []} empty="No attendance in this period" onRowClick={admin ? setEdit : undefined} columns={[
        { key: 'workDate', label: 'Date', render: (a) => fmtDate(a.workDate) },
        ...(admin ? [{ key: 'user', label: 'Executive', render: (a) => a.user.name }] : []),
        { key: 'in', label: 'Check-in', render: (a) => fmtTime(a.checkInAt) },
        { key: 'out', label: 'Check-out', render: (a) => fmtTime(a.checkOutAt) },
        { key: 'hours', label: 'Hours', align: 'right', render: (a) => a.hours ?? '—' },
        { key: 'status', label: 'Status', render: (a) => <Badge tone={a.status === 'PRESENT' ? 'green' : 'amber'}>{a.status}</Badge> },
        { key: 'notes', label: 'Notes', hideMobile: true },
      ]} />
      {admin && showHistory && <AttendanceHistory from={q.from} to={q.to} />}
      {edit && <CorrectAttendance row={edit} onClose={() => setEdit(null)} onSaved={() => changed('Attendance corrected')} onDelete={() => { setRemoving(edit); setEdit(null); }} />}
      {adding && <AddAttendance executives={executives} onClose={() => setAdding(false)} onSaved={() => changed('Attendance added')} />}
      {removing && <DeleteAttendance row={removing} onClose={() => setRemoving(null)} onSaved={() => changed('Attendance deleted')} />}
    </>
  );
}
function CorrectAttendance({ row, onClose, onSaved, onDelete }) {
  const f = useForm({ checkInTime: row.checkInAt ? fmtTime(row.checkInAt) : '', checkOutTime: row.checkOutAt ? fmtTime(row.checkOutAt) : '', status: row.status, notes: row.notes || '', reason: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const b = { ...f.values }; if (!b.checkInTime) delete b.checkInTime; if (!b.checkOutTime) delete b.checkOutTime; await api.put(`/attendance/${row.id}`, b); onSaved(); }
    catch (e) { setErr(e); f.setErrors(e.fields || {}); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title={`Correct attendance · ${row.user.name} · ${fmtDate(row.workDate)}`} footer={<><Button variant="ghost" className="mr-auto text-bad" onClick={onDelete}>Delete…</Button><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.values.reason.trim()} onClick={save}>Save correction</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Check-in (Qatar time)" type="time" {...f.bind('checkInTime')} />
        <Input label="Check-out (Qatar time)" type="time" {...f.bind('checkOutTime')} />
        <Select label="Status" options={['PRESENT', 'LEAVE', 'ABSENT']} {...f.bind('status')} />
        <Input label="Notes" {...f.bind('notes')} />
        <Input label="Reason for the correction" required className="sm:col-span-2" maxLength={190} {...f.bind('reason')} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
      <AttendanceHistory id={row.id} compact />
    </Modal>
  );
}
function AddAttendance({ executives, onClose, onSaved }) {
  const f = useForm({ userId: '', workDate: todayQatar(), status: 'PRESENT', checkInTime: '', checkOutTime: '', notes: '', reason: '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const b = Object.fromEntries(Object.entries(f.values).filter(([, v]) => v !== '')); await api.post('/attendance', b); onSaved(); }
    catch (e) { setErr(e); f.setErrors(e.fields || {}); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Add attendance" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.values.userId || !f.values.workDate} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Executive" required placeholder="Choose…" options={executives.map((u) => [u.id, u.name])} {...f.bind('userId')} />
        <Input label="Date" type="date" required max={todayQatar()} {...f.bind('workDate')} />
        <Select label="Status" options={['PRESENT', 'LEAVE', 'ABSENT']} {...f.bind('status')} />
        <Input label="Notes" {...f.bind('notes')} />
        <Input label="Check-in (Qatar time)" type="time" {...f.bind('checkInTime')} />
        <Input label="Check-out (Qatar time)" type="time" {...f.bind('checkOutTime')} />
        <Input label="Reason (e.g. forgot to check in)" className="sm:col-span-2" maxLength={190} {...f.bind('reason')} />
      </div>
      <p className="mt-2 text-xs text-muted">One row per person per day. If the day already exists, open it from the list and correct it instead.</p>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
function DeleteAttendance({ row, onClose, onSaved }) {
  const [reason, setReason] = useState(''); const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const go = async () => {
    if (!confirm(`Delete the attendance of ${row.user.name} on ${fmtDate(row.workDate)}? The row is removed from reports; a copy stays in the change history.`)) return;
    setBusy(true); try { await api.del(`/attendance/${row.id}`, { reason }); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="Delete attendance" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={!reason.trim()} onClick={go}>Delete</Button></>}>
      <p className="mb-3 text-sm"><b>{row.user.name}</b> · {fmtDate(row.workDate)} · {row.status} · in {fmtTime(row.checkInAt) || '—'} · out {fmtTime(row.checkOutAt) || '—'}</p>
      <Textarea label="Reason" required maxLength={190} value={reason} onChange={(e) => setReason(e.target.value)} error={err?.fields?.reason} />
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
/** Who added, corrected or deleted attendance, and what changed (from the activity log). */
function AttendanceHistory({ id, from, to, compact }) {
  const qs = new URLSearchParams(Object.entries({ id, from, to }).filter(([, v]) => v)).toString();
  const h = useLoad(() => api.get(`/attendance/history?${qs}`), [qs]);
  useRealtime(['attendance:changed'], h.reload);
  const ACT = { ATTENDANCE_ADDED: ['Added', 'green'], ATTENDANCE_CORRECTED: ['Corrected', 'amber'], ATTENDANCE_DELETED: ['Deleted', 'red'] };
  const list = (h.data || []).map((a) => ({ ...a, text: a.text.replace(/ Deleted row: .*$/, '') }));
  if (compact) return list.length ? <div className="mt-4 border-t border-line pt-3"><div className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted">History</div><ul className="space-y-1 text-xs text-ink-2">{list.map((a) => <li key={a.id}><b>{fmtDateTime(a.at)}</b>{a.user && ` · ${a.user.name}`} — {a.text}</li>)}</ul></div> : null;
  return (
    <Card className="mt-4"><CardBody>
      <h2 className="mb-2 font-bold">Change history <span className="text-sm font-normal text-muted">· manual additions, corrections and deletions in this period</span></h2>
      <ErrorBox error={h.error} />
      {list.length === 0 ? <p className="text-sm text-muted">No manual changes in this period.</p> : <ul className="divide-y divide-line text-sm">{list.map((a) => { const [l, t] = ACT[a.action] || [a.action, 'gray']; return (
        <li key={a.id} className="flex gap-3 py-2"><Badge tone={t}>{l}</Badge><span className="min-w-0"><span>{a.text}</span><div className="text-xs text-muted">{fmtDateTime(a.at)}{a.user && ` · ${a.user.name}`}</div></span></li>); })}</ul>}
    </CardBody></Card>
  );
}
