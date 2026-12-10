import { Link, useNavigate } from 'react-router';
import { Card, CardBody, ErrorBox, Loading, PageHeader, Stat, fmtDate, since, useAuth, useLoad, useRealtime } from '@lgm/shared';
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
              {x.finance && <div className="mt-4 rounded-xl bg-surface-2 p-3 text-sm"><b>{x.finance.month}</b> · paid out {money(x.finance.outgoing)} · received {money(x.finance.incoming)} <Link to="/monthly" className="ml-1 font-semibold text-primary">Tracker →</Link></div>}
            </CardBody></Card>
          </div>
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
