import { useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Badge, Button, Card, CardBody, DL, ErrorBox, Loading, PageHeader, duration, fmtDate, fmtDateTime, fmtMoney, fmtTime, minutesBetween, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { OutcomeBadge, TransferBadge, VisitStatus } from '../components/common';

/** Visiting-card photo/PDF upload (camera on phones). */
export function CardsUploader({ visit, onDone }) {
  const toast = useToast(); const ref = useRef(); const [busy, setBusy] = useState(false);
  const upload = async (files) => {
    if (!files?.length) return;
    const fd = new FormData(); [...files].forEach((f) => fd.append('files', f));
    setBusy(true);
    try { await api.upload(`/visits/${visit.id}/cards`, fd); toast('Visiting card saved'); onDone?.(); } catch (e) { toast.error(e); } finally { setBusy(false); ref.current.value = ''; }
  };
  return (
    <Card><CardBody>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><h2 className="font-bold">Visiting cards</h2><p className="text-sm text-muted">Photo or PDF, up to 6 files, 10 MB each.</p></div>
        <div><input ref={ref} type="file" accept="image/*,application/pdf" capture="environment" multiple className="hidden" onChange={(e) => upload(e.target.files)} /><Button variant="secondary" loading={busy} onClick={() => ref.current.click()}>📷 Add card</Button></div>
      </div>
      {visit.documents?.length > 0 && <CardList docs={visit.documents} />}
    </CardBody></Card>
  );
}
export function CardList({ docs }) {
  const toast = useToast();
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {docs.map((d) => <li key={d.id}><button className="rounded-xl border border-line bg-surface-2 px-3 py-2 text-sm font-medium hover:bg-primary-xl" onClick={() => api.openFile(d.file.id).catch(toast.error)}>{d.file.mime?.startsWith('image/') ? '🖼' : '📄'} {d.file.originalName}</button></li>)}
    </ul>
  );
}

export default function VisitDetail() {
  const { id } = useParams(); const nav = useNavigate(); const { user, can } = useAuth();
  const v = useLoad(() => api.get(`/visits/${id}`), [id]);
  useRealtime(['visit:changed'], v.reload);
  if (v.error) return <ErrorBox error={v.error} />;
  if (!v.data) return <Loading />;
  const x = v.data;
  const mine = x.userId === user.id;
  const open = x.followUps.find((f) => ['PENDING', 'SNOOZED'].includes(f.status));
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader back={<Link to="/visits" className="no-print mb-1 inline-block text-sm font-semibold text-primary">← Visits</Link>} title={x.client.name} subtitle={`${fmtDate(x.date)} · ${x.user?.name || x.salesperson}`}
        actions={<>
          {x.status === 'IN_PROGRESS' && (mine || can('crm.admin')) && <Button onClick={() => nav(`/visits/${id}/check-out`)}>Check out</Button>}
          {x.status === 'COMPLETED' && (mine || can('crm.admin')) && <Button variant="secondary" onClick={() => nav(`/visits/${id}/edit`)}>Edit report</Button>}
          <Button safe variant="secondary" onClick={() => window.print()}>Print</Button>
        </>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2 print-full"><CardBody>
          <div className="mb-4 flex flex-wrap gap-2"><VisitStatus status={x.status} /><OutcomeBadge outcome={x.outcome} /></div>
          <DL items={[
            ['Company', <Link key="company" className="font-semibold text-primary" to={`/companies/${x.clientId}`}>{x.client.name}</Link>], ['City', x.client.city],
            ['Check-in', fmtTime(x.checkInAt)], ['Check-out', x.checkOutAt ? fmtTime(x.checkOutAt) : x.status === 'IN_PROGRESS' ? 'Still at the company' : '—'],
            ['Time spent', duration(minutesBetween(x.checkInAt, x.checkOutAt))], ['Purpose', x.purpose],
            ['Person met', x.personMet || x.contact], ['Designation', x.personMetDesignation], ['Mobile', x.personMetPhone], ['E-mail', x.personMetEmail],
            ['Location', x.location], ['GPS (check-in)', x.checkInLat ? `${x.checkInLat}, ${x.checkInLng}` : ''],
          ]} />
          {x.discussion && <><h3 className="mb-1 mt-5 text-xs font-semibold uppercase tracking-wide text-muted">Discussion</h3><p className="whitespace-pre-wrap text-[15px]">{x.discussion}</p></>}
          {x.followUpRemarks && <><h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted">Follow-up remarks</h3><p className="whitespace-pre-wrap text-[15px]">{x.followUpRemarks}</p></>}
        </CardBody></Card>
        <div className="flex flex-col gap-4">
          <Card><CardBody>
            <h2 className="mb-2 font-bold">Follow-up</h2>
            {open ? <><div className="text-lg font-semibold">{fmtDateTime(open.dueAt)}</div><div className="text-sm text-muted">{open.note}</div><Link to="/follow-ups" className="mt-2 inline-block text-sm font-semibold text-primary">Open follow-ups →</Link></>
              : <div className="text-sm text-muted">{x.followUps.length ? `Last: ${x.followUps[0].status.toLowerCase()}` : 'None scheduled'}</div>}
          </CardBody></Card>
          {x.leads.length > 0 && <Card><CardBody><h2 className="mb-2 font-bold">Lead</h2>{x.leads.map((l) => <Link key={l.id} to={`/leads/${l.id}`} className="flex items-center justify-between gap-2 py-1"><b className="text-primary">{l.code}</b><TransferBadge status={l.transferStatus} /></Link>)}</CardBody></Card>}
        </div>
      </div>
      {x.requirements.length > 0 && (
        <Card className="mt-4"><CardBody>
          <h2 className="mb-3 font-bold">Manpower requirements</h2>
          <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead className="text-left text-xs uppercase text-muted"><tr><th className="py-2">Trade</th><th>Qty</th><th>Nationality</th><th>Salary</th><th>Contract</th><th>Order</th></tr></thead>
            <tbody className="divide-y divide-line">{x.requirements.map((r) => <tr key={r.id}><td className="py-2 font-medium">{r.trade}</td><td>{r.quantity}</td><td>{r.nationality || 'Any'}</td><td>{fmtMoney(r.salary)}</td><td>{r.contractYears ? `${r.contractYears} y` : '—'}</td><td>{r.orderId ? <Badge tone="green">Order created</Badge> : '—'}</td></tr>)}</tbody></table></div>
        </CardBody></Card>
      )}
      <div className="mt-4"><CardsUploader visit={x} onDone={v.reload} /></div>
    </div>
  );
}
