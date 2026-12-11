import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, CardBody, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Select, Stat, Tabs, fmtDate, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Lookup, StageBadge, orderLabel, searchCompanies, searchOrders } from '../components/common';
import { AdvanceButton, AlertBadges, TicketStepBadge, TravelForm, TravelPanel, useTicketMeta } from '../components/TravelPanel';

/** Tickets & arrivals — AIR tickets, flights and arrival coordination (Next.js /tickets, V4 "Ticket & travel" / "Arrival"). */
export default function Tickets() {
  const toast = useToast(); const meta = useTicketMeta();
  const [q, setQ] = useState({ view: 'all', q: '', step: '', from: '', to: '', alert: '', sort: '', page: 1 });
  const [co, setCo] = useState(null); const [ord, setOrd] = useState(null);
  const params = { ...q, clientId: co?.id || '', orderId: ord?.id || '' };
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/tickets?${qs}`), [qs]);
  const sum = useLoad(() => api.get('/tickets/summary'), []);
  const reload = () => { rows.reload(); sum.reload(); };
  useRealtime(['tickets:changed', 'candidate:changed'], reload);
  const [adding, setAdding] = useState(false); const [open, setOpen] = useState(null);
  const set = (k) => (e) => setQ({ ...q, [k]: e.target.value, page: 1 });
  const view = (v, alert = '') => setQ({ ...q, view: v, alert, page: 1 });
  const s = sum.data; const c = rows.data?.counts || {};
  const win = rows.data?.departureWindow;
  const filtered = q.q || q.step || q.from || q.to || q.alert || co || ord;
  return (
    <>
      <PageHeader title="Tickets & arrivals" subtitle="Air tickets, flights and arrival coordination: who books the ticket, booking request, flight details, arrival notice and pickup driver."
        actions={<><Button onClick={() => setAdding(true)}>+ Add travel record</Button><Button safe variant="secondary" onClick={() => api.download(`/tickets?${qs}&format=csv`).catch(toast.error)}>Export CSV</Button></>} />
      <ErrorBox error={sum.error} />
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Departures · next 14 days" value={s?.departuresNext14 ?? '…'} hint={s ? `${s.departuresToday} today` : ''} onClick={() => view('departures')} />
        <Stat label="Missing details" tone="amber" value={s?.missingDetails ?? '…'} hint="Candidates with an open reminder" onClick={() => view('missing')} />
        <Stat label="No arrival recorded" tone="red" value={s?.noArrival ?? '…'} hint="Departing within 14 days" onClick={() => view('missing', 'no-arrival')} />
        <Stat label="Ready to fly" tone="gold" value={s?.readyToFly ?? '…'} hint="Visa printed / deployment ready" />
      </div>
      {s?.alerts?.some((a) => a.count) && (
        <Card className="mb-4"><CardBody>
          <div className="mb-2 text-sm font-bold">Reminders</div>
          <ul className="grid gap-1 sm:grid-cols-2">
            {s.alerts.filter((a) => a.count).map((a) => <li key={a.id}><button className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-1.5 text-left text-sm hover:bg-surface-2" onClick={() => view('missing', a.id)}><span>{a.action}</span><b className="text-warn">{a.count}</b></button></li>)}
          </ul>
        </CardBody></Card>
      )}
      <Tabs value={q.view} onChange={(v) => view(v)} tabs={[['all', 'All', c.all], ['departures', 'Upcoming departures', c.departures], ['arrivals', 'Arrivals', c.arrivals], ['missing', 'Missing details', c.missing], ['records', 'With travel record', c.records]]} />
      <Card className="mb-4"><CardBody className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <Input label="Search" className="lg:col-span-2" placeholder="Candidate, passport, flight, PNR, driver" value={q.q} onChange={set('q')} />
        <Select label="Ticket status" placeholder="Any" options={[...(meta.data?.steps || []), ['NONE', 'No travel record']]} value={q.step} onChange={set('step')} />
        <Lookup label="Company" value={co} onChange={(v) => { setCo(v); setQ({ ...q, page: 1 }); }} search={searchCompanies} placeholder="Any company" />
        <Lookup label="Order" value={ord} onChange={(v) => { setOrd(v); setQ({ ...q, page: 1 }); }} search={searchOrders} render={orderLabel} placeholder="Any order" />
        <Select label="Reminder" placeholder="Any" options={(meta.data?.alerts || []).map((a) => [a.id, a.action])} value={q.alert} onChange={set('alert')} />
        <Input label={q.view === 'arrivals' ? 'Arrival from' : 'Flight date from'} type="date" value={q.from} onChange={set('from')} />
        <Input label={q.view === 'arrivals' ? 'Arrival to' : 'Flight date to'} type="date" value={q.to} onChange={set('to')} />
        <Select label="Sort" options={[['', 'Default for this view'], ['departure', 'Flight date'], ['arrival', 'Arrival date'], ['code', 'Candidate code'], ['updated', 'Last updated']]} value={q.sort} onChange={set('sort')} />
        {filtered && <div className="flex items-end"><Button variant="ghost" onClick={() => { setCo(null); setOrd(null); setQ({ view: q.view, q: '', step: '', from: '', to: '', alert: '', sort: '', page: 1 }); }}>Clear filters</Button></div>}
      </CardBody></Card>
      {q.view === 'departures' && win && <p className="mb-2 text-sm text-muted">Flights from {fmtDate(win.from)} to {fmtDate(win.to)}.</p>}
      <ErrorBox error={rows.error} />
      {rows.loading && !rows.data ? <p className="py-8 text-center text-sm text-muted">Loading…</p> : (
        <DataTable rows={rows.data?.items || []} onRowClick={(x) => setOpen(x)} empty={q.view === 'all' && !filtered ? 'No candidates at the travel stages yet. Travel records start once the visa is printed.' : 'Nothing matches this view'} columns={[
          { key: 'cand', label: 'Candidate', render: (x) => <span><b className="text-primary">{x.code}</b> · {x.name}<span className="mt-0.5 block"><StageBadge stage={x.status} /></span></span> },
          { key: 'client', label: 'Client / order', render: (x) => <span>{x.client.name}{x.order && <span className="block text-xs text-muted">{x.order.code}</span>}</span> },
          { key: 'by', label: 'Ticket by', render: (x) => (x.travel ? x.travel.ticketBy || <span className="text-warn">Not confirmed</span> : '—') },
          { key: 'flight', label: 'Flight', render: (x) => (x.travel ? <span>{[x.travel.airline, x.travel.flightNo].filter(Boolean).join(' ') || x.travel.flight || 'Pending'}
            {(x.travel.pnr || x.travel.route) && <span className="block text-xs text-muted">{[x.travel.route, x.travel.pnr && `PNR ${x.travel.pnr}`].filter(Boolean).join(' · ')}</span>}</span> : '—') },
          { key: 'dep', label: 'Departure', render: (x) => fmtDate(x.flightDate) },
          { key: 'arr', label: 'Arrival', render: (x) => fmtDate(x.arrivalDate) },
          { key: 'driver', label: 'Pickup driver', hideMobile: true, render: (x) => (x.travel?.driverName ? <span>{x.travel.driverName}<span className="block text-xs text-muted">{x.travel.driverPhone}</span></span> : <span className="text-muted">Not provided</span>) },
          { key: 'step', label: 'Status', render: (x) => <TicketStepBadge step={x.travel?.step} /> },
          { key: 'alerts', label: 'Missing', hideMobile: true, render: (x) => <AlertBadges ids={x.alerts} meta={meta.data} short /> },
          { key: 'act', label: '', hideMobile: true, render: (x) => <AdvanceButton row={x} onDone={reload} /> },
        ]} />
      )}
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {meta.data?.checklist && (
        <Card className="mt-4"><CardBody>
          <div className="mb-2 text-sm font-bold">Travel checklist</div>
          <ol className="flex flex-wrap gap-2 text-xs">{meta.data.checklist.map((k, i) => <li key={k} className="rounded-full bg-surface-2 px-3 py-1 text-ink-2">{i + 1}. {k}</li>)}</ol>
          <p className="mt-3 text-xs text-muted">Ticket cost and who pays for it are not recorded yet (waiting for the client&apos;s decision). Ticket copies are stored as the candidate&apos;s &quot;Ticket&quot; document.</p>
        </CardBody></Card>
      )}
      {adding && <TravelForm onClose={() => setAdding(false)} onSaved={(out, who) => { setAdding(false); toast(`Travel record for ${out.code} added`); reload(); setOpen({ id: who.id, code: out.code }); }} />}
      {open && (
        <Modal wide open onClose={() => setOpen(null)} title={`Travel · ${open.code}${open.name ? ` · ${open.name}` : ''}`}
          footer={<><Link className="mr-auto self-center text-sm font-semibold text-primary" to={`/candidates/${open.id}`}>Open candidate →</Link><Button safe variant="secondary" onClick={() => setOpen(null)}>Close</Button></>}>
          <TravelPanel candidateId={open.id} bare onChanged={reload} />
        </Modal>
      )}
    </>
  );
}
