import { Link, useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, ErrorBox, Loading, PageHeader, Stat, fmtDate, fmtDateTime, since, useAuth, useLoad, useRealtime } from '@lgm/shared';
import { api } from '../api';
import { money } from '../components/common';
import { ModulesOverview } from '../components/ModulesOverview';

export default function Dashboard() {
  const { user } = useAuth(); const nav = useNavigate();
  const d = useLoad(() => api.get('/dashboard'), []);
  useRealtime(['lead:changed', 'order:changed', 'candidate:changed', 'cv:changed', 'interview:changed', 'finance:changed'], d.reload);
  const x = d.data;
  return (
    <>
      <PageHeader title={`Hello, ${user.name.split(' ')[0]}`} subtitle="Recruitment overview — updates live" />
      <ErrorBox error={d.error} />
      {!x ? <Loading /> : (
        <div className="flex flex-col gap-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Leads waiting" value={x.leads.waiting} hint={x.leads.failed ? `${x.leads.failed} failed – retry` : 'from marketing'} tone={x.leads.waiting ? 'gold' : 'green'} onClick={() => nav('/leads')} />
            <Stat label="Open orders" value={x.openOrders} hint={`${x.withCandidates} candidates for ${x.required} required`} tone="teal" onClick={() => nav('/orders')} />
            <Stat label="CVs to review" value={x.cvToReview} tone={x.cvToReview ? 'amber' : 'green'} onClick={() => nav('/cv')} />
            <Stat label="Documents expiring (30 d)" value={x.expiringDocuments} tone={x.expiringDocuments ? 'red' : 'green'} onClick={() => nav('/expiring')} />
          </div>
          <Card className={x.leads.items?.length ? 'border-gold/40' : ''}><CardBody>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div><h2 className="font-bold">New requirements from marketing</h2><p className="text-sm text-muted">A company asked for manpower. Open the lead and press “Create orders” to turn it into an order.</p></div>
              <Link to="/leads" className="text-sm font-semibold text-primary">All leads →</Link>
            </div>
            {!x.leads.items?.length ? <p className="text-sm text-muted">Nothing waiting – every lead from marketing has been handled.</p> : (
              <ul className="divide-y divide-line">{x.leads.items.map((l) => (
                <li key={l.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div><b className="text-primary">{l.code}</b> · <b>{l.client.name}</b> {l.transferStatus === 'FAILED' && <Badge tone="red">Conversion failed – retry</Badge>}</div>
                    <div className="text-sm text-ink-2">{l.requirements.map((q) => `${q.quantity} × ${q.trade}`).join(', ')} · <b>{l.requirements.reduce((t, q) => t + q.quantity, 0)} manpower</b></div>
                    <div className="text-xs text-muted">Sent by {l.executive?.name || 'marketing'} · {fmtDateTime(l.sentAt)}</div>
                  </div>
                  <Button size="sm" onClick={() => nav(`/leads/${l.id}`)}>Create orders →</Button>
                </li>))}</ul>
            )}
          </CardBody></Card>
          <Card><CardBody>
            <h2 className="mb-3 font-bold">Candidate pipeline</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {x.groups.map((g) => <Link key={g.label} to="/candidates" className="rounded-2xl bg-surface-2 p-3 text-center hover:bg-primary-xl"><div className="text-2xl font-bold">{g.count}</div><div className="text-xs text-muted">{g.label}</div></Link>)}
            </div>
          </CardBody></Card>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card><CardBody>
              <h2 className="mb-2 font-bold">Open orders</h2>
              {x.orders.length === 0 ? <p className="text-sm text-muted">No open orders</p> : <ul className="divide-y divide-line">{x.orders.map((o) => (
                <li key={o.id}><Link to={`/orders/${o.id}`} className="flex items-center justify-between gap-3 py-2"><span className="min-w-0"><b className="text-primary">{o.code}</b> <span className="text-sm">{o.qty} × {o.trade}</span><div className="truncate text-xs text-muted">{o.client.name} · {o.status}</div></span>
                  <span className="shrink-0 text-sm font-semibold">{o._count.candidates}/{o.qty}</span></Link></li>))}</ul>}
            </CardBody></Card>
            <Card><CardBody>
              <h2 className="mb-2 font-bold">Interviews – next 14 days</h2>
              {x.upcomingInterviews.length === 0 ? <p className="text-sm text-muted">None scheduled</p> : <ul className="divide-y divide-line">{x.upcomingInterviews.map((i) => (
                <li key={i.id}><Link to={`/interviews/${i.id}`} className="flex justify-between gap-3 py-2 text-sm"><span><b>{fmtDate(i.date)}</b> · {i.type === 'ONLINE' ? `Online (${i.platform || i.method})` : `Direct${i.city ? ` – ${i.city}` : ''}`}<div className="text-xs text-muted">{i.client.name}{i.order && ` · ${i.order.code}`}</div></span></Link></li>))}</ul>}
            </CardBody></Card>
          </div>
          {x.finance && <Card><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div><h2 className="font-bold">Money this month</h2><p className="text-sm text-muted">{new Date(`${x.finance.month}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })} · recruitment</p></div>
            <div className="flex flex-wrap gap-6 text-sm"><div><div className="text-muted">Paid out</div><div className="text-lg font-bold">{money(x.finance.outgoing)}</div></div><div><div className="text-muted">Received</div><div className="text-lg font-bold">{money(x.finance.incoming)}</div></div></div>
            <Link to="/monthly" className="text-sm font-semibold text-primary">Monthly cost tracker →</Link>
          </CardBody></Card>}
          <ModulesOverview />
          <Card><CardBody>
            <h2 className="mb-2 font-bold">Recent activity</h2>
            <ul className="divide-y divide-line text-sm">{x.recent.map((a) => <li key={a.id} className="flex justify-between gap-3 py-2"><span className="min-w-0">{a.text}{a.user && <span className="text-muted"> · {a.user.name}</span>}{a.app && <span className="ml-1 rounded bg-surface-2 px-1 text-[10px] text-muted">{a.app}</span>}</span><span className="shrink-0 text-xs text-muted">{since(a.at)}</span></li>)}</ul>
          </CardBody></Card>
        </div>
      )}
    </>
  );
}
