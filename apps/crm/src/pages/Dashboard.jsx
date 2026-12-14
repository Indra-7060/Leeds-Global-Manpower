import { Link, useNavigate } from 'react-router';
import { Badge, Button, Card, CardBody, DataTable, Loading, PageHeader, Stat, cx, fmtDate, fmtDateTime, fmtTime, since, useAuth, useLoad, useRealtime, ErrorBox } from '@lgm/shared';
import { api } from '../api';
import { OfficeCard } from './Attendance';
import { OutcomeBadge } from '../components/common';

export default function Dashboard() {
  const { user, can } = useAuth();
  const nav = useNavigate();
  const d = useLoad(() => api.get('/insights/dashboard'), []);
  useRealtime(['attendance:changed', 'visit:changed', 'followup:changed', 'lead:changed'], d.reload);
  const admin = can('crm.admin');
  const data = d.data;
  const myOpen = data?.inProgress?.find((v) => v.userId === user.id);
  const vh = !!data?.visitsHidden; // the MD closed "Visits & Follow-ups" for this role: no visit / follow-up figures
  return (
    <>
      <PageHeader title={`Hello, ${user.name.split(' ')[0]}`} subtitle={data ? `Today · ${new Date(data.date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}` : ''}
        actions={vh ? null : <><Button onClick={() => nav(myOpen ? `/visits/${myOpen.id}/check-out` : '/visits/check-in')}>{myOpen ? 'Check out of visit' : '+ New company visit'}</Button></>} />
      <ErrorBox error={d.error} />
      {!data ? <Loading /> : (
        <div className="flex flex-col gap-5">
          <div className="grid gap-4 lg:grid-cols-3">
            <OfficeCard compact />
            {vh ? null : myOpen ? (
              <Card className="border-primary/30 lg:col-span-2"><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div><Badge tone="teal">Visit in progress</Badge><div className="mt-2 text-lg font-bold">{myOpen.client.name}</div><div className="text-sm text-muted">Checked in at {fmtTime(myOpen.checkInAt)} · {since(myOpen.checkInAt)}</div></div>
                <Button onClick={() => nav(`/visits/${myOpen.id}/check-out`)}>Check out & write report</Button>
              </CardBody></Card>
            ) : (
              <Card className="lg:col-span-2"><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div><div className="text-lg font-bold">No company visit open</div><div className="text-sm text-muted">Check in when you arrive at a company; check out with the visit report when you leave.</div></div>
                <div className="flex gap-2"><Button onClick={() => nav('/visits/check-in')}>+ New visit</Button><Button variant="secondary" onClick={() => nav('/visits/record')}>+ Add a visit already done</Button></div>
              </CardBody></Card>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {admin && <Stat label="In office / field today" value={data.presentToday} tone="teal" onClick={() => nav('/attendance')} />}
            {!vh && <>
            <Stat label="Visits today" value={data.visitsToday} tone="blue" onClick={() => nav('/visits')} />
            <Stat label="Follow-ups overdue" value={data.followUps.overdue} tone={data.followUps.overdue ? 'red' : 'green'} onClick={() => nav('/follow-ups?bucket=overdue')} />
            <Stat label="Follow-ups today" value={data.followUps.today} tone="amber" onClick={() => nav('/follow-ups?bucket=today')} />
            </>}
            <Stat label="Leads with recruitment" value={(data.leads.PENDING || 0) + (data.leads.FAILED || 0)} hint={`${data.leads.TRANSFERRED || 0} converted to orders`} tone="gold" onClick={() => nav('/leads')} />
          </div>
          {admin && (
            <section>
              <h2 className="mb-3 text-lg font-bold">Team – live</h2>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {data.team.map((e) => (
                  <Card key={e.id} className={cx(e.placeholder && 'border-dashed bg-surface-2/60')}><CardBody className="flex items-start gap-3">
                    <div className={cx('mt-1 h-3 w-3 shrink-0 rounded-full', e.atCompany ? 'bg-primary' : e.office === 'In office / field' ? 'bg-ok' : e.office === 'Checked out' ? 'bg-muted' : 'bg-line')} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2"><b className="truncate">{e.executiveNo ? `#${e.executiveNo} ` : ''}{e.name}</b>{e.placeholder && <Badge tone="gold">Placeholder</Badge>}</div>
                      <div className="text-sm text-muted">{e.atCompany ? `At ${e.atCompany}` : e.office}</div>
                      {!e.placeholder && !vh && <div className="mt-1 text-xs text-ink-2">{e.visitsToday} visit(s) completed today</div>}
                      {!e.placeholder && !vh && e.lastVisit && (
                        <Link to={`/visits/${e.lastVisit.id}`} className="mt-2 block rounded-lg bg-surface-2 px-2 py-1.5 text-xs hover:bg-primary-xl">
                          <span className="text-muted">Last visit {fmtDate(e.lastVisit.date)}:</span> <b>{e.lastVisit.client.name}</b>
                          {e.lastVisit.personMet && <span className="text-muted"> · met {e.lastVisit.personMet}</span>}
                          <span className="mt-1 block">{e.lastVisit.status === 'IN_PROGRESS' ? <Badge tone="teal">In progress</Badge> : <OutcomeBadge outcome={e.lastVisit.outcome} />}</span>
                        </Link>
                      )}
                      {!e.placeholder && !vh && !e.lastVisit && <div className="mt-1 text-xs text-muted">No visits yet</div>}
                    </div>
                  </CardBody></Card>
                ))}
              </div>
            </section>
          )}
          {admin && !vh && data.latestVisits?.length > 0 && (
            <section>
              <div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold">Latest company visits</h2><Link to="/visits" className="text-sm font-semibold text-primary">All visits →</Link></div>
              <DataTable rows={data.latestVisits} onRowClick={(v) => nav(`/visits/${v.id}`)} columns={[
                { key: 'date', label: 'Date', render: (v) => fmtDate(v.date) },
                { key: 'user', label: 'Executive', render: (v) => v.user?.name || '—' },
                { key: 'client', label: 'Company', render: (v) => <b>{v.client.name}</b> },
                { key: 'person', label: 'Person met', render: (v) => v.personMet ? <span>{v.personMet}{v.personMetDesignation && <span className="block text-xs text-muted">{v.personMetDesignation}</span>}</span> : '—' },
                { key: 'result', label: 'Result', render: (v) => v.status === 'IN_PROGRESS' ? <Badge tone="teal">In progress</Badge> : <OutcomeBadge outcome={v.outcome} /> },
                { key: 'fu', label: 'Next follow-up', hideMobile: true, render: (v) => v.followUps?.[0] ? fmtDateTime(v.followUps[0].dueAt) : '—' },
              ]} />
            </section>
          )}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card><CardBody>
              <h2 className="mb-2 font-bold">This month</h2>
              <div className="grid grid-cols-2 gap-3 text-center">{!vh && <div className="rounded-xl bg-surface-2 p-3"><div className="text-2xl font-bold">{data.month.visits}</div><div className="text-xs text-muted">completed visits</div></div>}<div className="rounded-xl bg-surface-2 p-3"><div className="text-2xl font-bold">{data.month.leads}</div><div className="text-xs text-muted">new leads</div></div></div>
              {data.inProgress.length > 0 && admin && <><h3 className="mb-1 mt-4 text-sm font-semibold text-muted">Visits in progress</h3><ul className="text-sm">{data.inProgress.map((v) => <li key={v.id} className="flex justify-between py-1"><Link className="font-medium text-primary" to={`/visits/${v.id}`}>{v.user.name} · {v.client.name}</Link><span className="text-muted">{fmtTime(v.checkInAt)}</span></li>)}</ul></>}
            </CardBody></Card>
            <Card><CardBody>
              <h2 className="mb-2 font-bold">Recent activity</h2>
              <ul className="divide-y divide-line text-sm">{data.recent.length === 0 && <li className="py-4 text-muted">No activity yet</li>}{data.recent.map((a) => <li key={a.id} className="flex justify-between gap-3 py-2"><span className="min-w-0">{a.text}{a.user && <span className="text-muted"> · {a.user.name}</span>}</span><span className="shrink-0 text-xs text-muted">{since(a.at)}</span></li>)}</ul>
            </CardBody></Card>
          </div>
        </div>
      )}
    </>
  );
}
