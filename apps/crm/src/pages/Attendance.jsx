import { useState } from 'react';
import { Badge, Button, Card, CardBody, DataTable, Input, Modal, PageHeader, Select, ErrorBox, fmtDate, fmtTime, getPosition, todayQatar, useAuth, useForm, useLoad, useRealtime, useToast } from '@lgm/shared';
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
  const [edit, setEdit] = useState(null);
  return (
    <>
      <PageHeader title="Office attendance" subtitle="Start and end of the working day. Company visits are tracked separately." actions={<Button variant="secondary" onClick={() => api.download(`/attendance?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button>} />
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
      {edit && <CorrectAttendance row={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); rows.reload(); toast('Attendance corrected'); }} />}
    </>
  );
}
function CorrectAttendance({ row, onClose, onSaved }) {
  const f = useForm({ checkInTime: row.checkInAt ? fmtTime(row.checkInAt) : '', checkOutTime: row.checkOutAt ? fmtTime(row.checkOutAt) : '', status: row.status, notes: row.notes || '' });
  const [err, setErr] = useState(null);
  const save = async () => { try { const b = { ...f.values }; if (!b.checkInTime) delete b.checkInTime; if (!b.checkOutTime) delete b.checkOutTime; await api.put(`/attendance/${row.id}`, b); onSaved(); } catch (e) { setErr(e); f.setErrors(e.fields || {}); } };
  return (
    <Modal open onClose={onClose} title={`Correct attendance · ${row.user.name} · ${fmtDate(row.workDate)}`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Check-in (Qatar time)" type="time" {...f.bind('checkInTime')} />
        <Input label="Check-out (Qatar time)" type="time" {...f.bind('checkOutTime')} />
        <Select label="Status" options={['PRESENT', 'LEAVE', 'ABSENT']} {...f.bind('status')} />
        <Input label="Notes" {...f.bind('notes')} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
