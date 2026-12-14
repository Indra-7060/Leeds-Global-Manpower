import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Select, Tabs, Textarea, fmtDate, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, clean, orderLabel, searchOrders } from '../components/common';

/** Step 5 — online or direct (overseas) interviews per order. */
export default function Interviews() {
  const nav = useNavigate(); const toast = useToast();
  const [q, setQ] = useState({ type: '', from: '', to: '', q: '', status: '', sort: '', page: 1 });
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/interviews?${qs}`), [qs]);
  useRealtime(['interview:changed'], rows.reload);
  const [adding, setAdding] = useState(false);
  return (
    <>
      <PageHeader title="Interviews" subtitle="Step 5 · Online interviews (Zoom, Teams, WhatsApp…) and direct interviews in the source country." actions={<><Button onClick={() => setAdding(true)}>+ Schedule interview</Button><Button safe variant="secondary" onClick={() => api.download(`/interviews?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <Tabs value={q.type} onChange={(type) => setQ({ ...q, type, page: 1 })} tabs={[['', 'All'], ['ONLINE', 'Online'], ['DIRECT', 'Direct']]} />
      <Card className="mb-4"><CardBody className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Input label="Search" className="col-span-2" placeholder="Company, order, trade, interviewer or candidate" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Select label="Status" placeholder="Any" options={['Scheduled', 'Pending', 'Selected', 'Completed', 'Cancelled']} value={q.status} onChange={(e) => setQ({ ...q, status: e.target.value, page: 1 })} />
        <div className="col-span-2 grid grid-cols-2 gap-3 md:col-span-1">
          <Input label="From" type="date" value={q.from} onChange={(e) => setQ({ ...q, from: e.target.value, page: 1 })} />
          <Input label="To" type="date" value={q.to} onChange={(e) => setQ({ ...q, to: e.target.value, page: 1 })} />
        </div>
      </CardBody></Card>
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={(i) => nav(`/interviews/${i.id}`)} empty="No interviews" sort={q.sort} onSort={(sort) => setQ({ ...q, sort, page: 1 })} columns={[
        { key: 'date', label: 'Date', sort: 'date', render: (i) => <b>{fmtDate(i.date) || 'TBC'}{i.time && ` ${i.time}`}</b> },
        { key: 'type', label: 'Type', sort: 'type', render: (i) => i.type === 'ONLINE' ? <Badge tone="blue">Online · {i.platform}</Badge> : i.type === 'DIRECT' ? <Badge tone="gold">Direct · {i.city}</Badge> : <Badge>{i.method}</Badge> },
        { key: 'company', label: 'Company / order', sort: 'company', render: (i) => <span>{i.client.name}<div className="text-xs text-muted">{i.order ? `${i.order.code} · ${i.order.qty} × ${i.order.trade}` : ''}</div></span> },
        { key: 'interviewer', label: 'Interviewer', hideMobile: true },
        { key: 'c', label: 'Candidates', sort: 'candidates', align: 'right', render: (i) => `${i.entries.filter((e) => e.decision === 'Selected').length} / ${i.entries.length} selected` },
        { key: 'status', label: 'Status', sort: 'status', render: (i) => <Badge tone={i.status === 'Completed' ? 'green' : i.status === 'Cancelled' ? 'gray' : 'teal'}>{i.status}</Badge> },
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {adding && <InterviewForm onClose={() => setAdding(false)} onSaved={(i) => { setAdding(false); nav(`/interviews/${i.id}`); }} />}
    </>
  );
}

export function InterviewForm({ interview, order: fixedOrder, onClose, onSaved }) {
  const { can } = useAuth(); const fin = can('erp.finance');
  const iso = (d) => (d ? String(d).slice(0, 10) : '');
  const i = interview || {};
  const [order, setOrder] = useState(fixedOrder || (i.order ? { id: i.order.id, label: `${i.order.code} · ${i.order.trade}` } : null));
  const [v, setV] = useState({ type: i.type || (fixedOrder?.raw?.interviewMode === 'DIRECT' ? 'DIRECT' : 'ONLINE'), date: iso(i.date), time: i.time || '', status: i.status || 'Scheduled', platform: i.platform || '', meetingLink: i.meetingLink || '', interviewer: i.interviewer || '', city: i.city || '', venue: i.venue || '', assignedPerson: i.assignedPerson || '', travelFrom: iso(i.travelFrom), travelTo: iso(i.travelTo), travelCost: i.travelCost ?? '', otherExpenses: i.otherExpenses ?? '', feedback: i.feedback || '', notes: i.notes || '' });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const f = err?.fields || {}; const online = v.type === 'ONLINE';
  const save = async () => {
    setBusy(true); setErr(null);
    const body = clean({ ...v, orderId: order?.id });
    for (const k of online ? ['city', 'venue', 'travelFrom', 'travelTo', 'travelCost', 'otherExpenses'] : ['platform', 'meetingLink']) delete body[k];
    if (!fin) { delete body.travelCost; delete body.otherExpenses; }
    try { onSaved(interview ? await api.put(`/interviews/${interview.id}`, body) : await api.post('/interviews', body)); } catch (e) { setErr(e); } finally { setBusy(false); }
  };
  return (
    <Modal wide open onClose={onClose} title={interview ? 'Edit interview' : 'Schedule interview'} footer={<><Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!order} onClick={save}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        {fixedOrder || interview ? <div className="text-sm"><span className="text-muted">Order:</span> <b>{order?.label}</b></div> : <Lookup label="Order" required value={order} onChange={setOrder} search={searchOrders} render={orderLabel} error={f.orderId} />}
        <Tabs value={v.type} onChange={(type) => setV({ ...v, type })} tabs={[['ONLINE', 'Online interview'], ['DIRECT', 'Direct interview (overseas)']]} />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Input label="Date" type="date" value={v.date} onChange={set('date')} />
          <Input label="Time" type="time" value={v.time} onChange={set('time')} error={f.time} />
          <Input label="Interviewer (client)" value={v.interviewer} onChange={set('interviewer')} />
          {interview && <Select label="Status" options={['Scheduled', 'Pending', 'Selected', 'Completed', 'Cancelled']} value={v.status} onChange={set('status')} />}
          {online ? <>
            <Select label="Platform" required placeholder="Choose…" options={['Zoom', 'Microsoft Teams', 'Google Meet', 'WhatsApp video', 'Skype', 'Other']} value={v.platform} onChange={set('platform')} error={f.platform} />
            <Input label="Meeting link" className="col-span-2 md:col-span-3" value={v.meetingLink} onChange={set('meetingLink')} />
          </> : <>
            <Input label="City" required value={v.city} onChange={set('city')} error={f.city} />
            <Input label="Venue" value={v.venue} onChange={set('venue')} />
            <Input label="Our person travelling" value={v.assignedPerson} onChange={set('assignedPerson')} />
            <Input label="Travel from" type="date" value={v.travelFrom} onChange={set('travelFrom')} />
            <Input label="Travel to" type="date" value={v.travelTo} onChange={set('travelTo')} />
            {fin && <><Input label="Travel cost (QAR)" type="number" min="0" value={v.travelCost} onChange={set('travelCost')} /><Input label="Other expenses" type="number" min="0" value={v.otherExpenses} onChange={set('otherExpenses')} /></>}
          </>}
          <Textarea label="Notes" className="col-span-2 md:col-span-4" value={v.notes} onChange={set('notes')} />
          {interview && <Textarea label="Client feedback" className="col-span-2 md:col-span-4" value={v.feedback} onChange={set('feedback')} />}
        </div>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}
