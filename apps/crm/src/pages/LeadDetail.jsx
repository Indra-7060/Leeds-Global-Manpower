import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Badge, Button, Card, CardBody, DL, ErrorBox, Loading, PageHeader, Textarea, fmtDate, fmtDateTime, fmtMoney, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { RequirementsEditor, TransferBadge, cleanReq } from '../components/common';

export default function LeadDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const l = useLoad(() => api.get(`/leads/${id}`), [id]);
  useRealtime(['lead:changed'], l.reload);
  const [editing, setEditing] = useState(false); const [reqs, setReqs] = useState([]); const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(null);
  if (l.error) return <ErrorBox error={l.error} />;
  if (!l.data) return <Loading />;
  const x = l.data;
  const editable = ['NOT_SENT', 'RETURNED'].includes(x.transferStatus);
  const send = async () => { setBusy(true); try { await api.post(`/leads/${id}/send`); toast(`Lead ${x.code} sent to recruitment`); l.reload(); } catch (e) { toast.error(e); } finally { setBusy(false); } };
  const save = async () => { setErr(null); try { await api.put(`/leads/${id}`, { notes, requirements: cleanReq(reqs) }); setEditing(false); l.reload(); toast('Lead saved'); } catch (e) { setErr(e); } };
  const remove = async () => { if (!confirm(`Delete lead ${x.code}? The visit and company are kept.`)) return; try { await api.del(`/leads/${id}`); toast('Lead deleted'); nav('/leads'); } catch (e) { toast.error(e); } };
  const returned = x.events.find((e) => e.action === 'RETURNED');
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader back={<Link to="/leads" className="mb-1 inline-block text-sm font-semibold text-primary">← Leads</Link>} title={`Lead ${x.code}`} subtitle={`${x.client.name} · ${fmtDate(x.createdAt)}`}
        actions={<>
          {editable && !editing && can('lead.send') && <Button loading={busy} onClick={send}>Send to recruitment ➜</Button>}
          {editable && !editing && <Button variant="secondary" onClick={() => { setReqs(x.requirements.filter((r) => !r.orderId).map((r) => ({ ...r, salary: r.salary ?? '', foodAllowance: r.foodAllowance ?? '', contractYears: r.contractYears ?? '' }))); setNotes(x.notes || ''); setEditing(true); }}>Edit</Button>}
          {editable && !editing && <Button variant="ghost" onClick={remove}>Delete</Button>}
        </>} />
      {x.transferStatus === 'RETURNED' && returned && <div className="mb-4 rounded-2xl border border-info/20 bg-info-l p-4 text-sm text-info"><b>Returned by recruitment:</b> {returned.message}. Update the lead and send it again.</div>}
      {x.transferStatus === 'FAILED' && <div className="mb-4 rounded-2xl border border-bad/20 bg-bad-l p-4 text-sm text-bad">Order creation failed in the recruitment system. The recruitment team can retry; nothing was half-created.</div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardBody>
          <div className="mb-4"><TransferBadge status={x.transferStatus} /></div>
          <DL items={[['Company', x.client.name], ['Executive', x.executive?.name], ['Sent', fmtDateTime(x.sentAt)], ['Converted', fmtDateTime(x.transferredAt)],
            ['Visit', x.visit ? <Link className="text-primary" to={`/visits/${x.visit.id}`}>{fmtDate(x.visit.date)} · {x.visit.outcome}</Link> : 'Created manually'], ['Person met', x.visit?.personMet]]} />
          {!editing && x.notes && <p className="mt-4 whitespace-pre-wrap text-sm">{x.notes}</p>}
        </CardBody></Card>
        <Card><CardBody>
          <h2 className="mb-2 font-bold">Recruitment orders</h2>
          {x.requirements.some((r) => r.order) ? <ul className="text-sm">{x.requirements.filter((r) => r.order).map((r) => <li key={r.id} className="flex justify-between py-1"><b>{r.order.code}</b><Badge tone="teal">{r.order.status}</Badge></li>)}</ul> : <p className="text-sm text-muted">No orders yet</p>}
          {x.conversion && <p className="mt-2 text-xs text-muted">Converted by {x.conversion.convertedBy?.name}</p>}
        </CardBody></Card>
      </div>
      <Card className="mt-4"><CardBody>
        <h2 className="mb-3 font-bold">Requirements</h2>
        {editing ? (
          <div className="flex flex-col gap-3">
            <RequirementsEditor rows={reqs} onChange={setReqs} errors={err?.fields || {}} />
            <Textarea label="Notes for recruitment" value={notes} onChange={(e) => setNotes(e.target.value)} />
            <ErrorBox error={err} />
            <div className="flex gap-2"><Button onClick={save}>Save</Button><Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
          </div>
        ) : (
          <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm"><thead className="text-left text-xs uppercase text-muted"><tr><th className="py-2">Trade</th><th>Qty</th><th>Nationality</th><th>Gender</th><th>Salary</th><th>Food</th><th>Contract</th><th>Order</th></tr></thead>
            <tbody className="divide-y divide-line">{x.requirements.map((r) => <tr key={r.id}><td className="py-2 font-medium">{r.trade}</td><td>{r.quantity}</td><td>{r.nationality || 'Any'}</td><td>{r.gender || 'Any'}</td><td>{fmtMoney(r.salary)}</td><td>{fmtMoney(r.foodAllowance)}</td><td>{r.contractYears ? `${r.contractYears} y` : '—'}</td><td>{r.order?.code || '—'}</td></tr>)}</tbody>
            <tfoot><tr className="font-semibold"><td className="py-2">Total</td><td>{x.requirements.reduce((s, r) => s + r.quantity, 0)}</td></tr></tfoot></table></div>
        )}
      </CardBody></Card>
      <Card className="mt-4"><CardBody>
        <h2 className="mb-3 font-bold">Transfer history</h2>
        <ol className="relative ml-2 border-l border-line">{x.events.map((e) => (
          <li key={e.id} className="mb-4 ml-4"><span className={`absolute -left-1.5 mt-1.5 h-3 w-3 rounded-full ${e.status === 'ERROR' ? 'bg-bad' : 'bg-primary'}`} />
            <div className="text-sm font-semibold">{e.action.replace(/_/g, ' ').toLowerCase()} {e.status === 'ERROR' && <Badge tone="red">error</Badge>}</div>
            <div className="text-sm text-ink-2">{e.message}</div><div className="text-xs text-muted">{fmtDateTime(e.createdAt)}{e.user && ` · ${e.user.name}`}</div></li>
        ))}</ol>
      </CardBody></Card>
    </div>
  );
}
