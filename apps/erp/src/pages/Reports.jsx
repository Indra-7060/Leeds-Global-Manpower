import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Loading, PageHeader, Stat, Tabs, fmtDate, todayQatar, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, money } from '../components/common';

const num = (v) => Number(v || 0).toLocaleString('en-US');
const pct = (v) => (v === null || v === undefined ? '—' : `${v}%`);
const tone = (v) => (v > 0 ? 'text-ok' : v < 0 ? 'text-bad' : '');

/** Reports: candidate pipeline (everyone with ERP access), agency balances and revenue versus cost (finance only). */
export default function Reports() {
  const { can } = useAuth(); const fin = can('erp.finance');
  const [sp, setSp] = useSearchParams();
  const tabs = [['pipeline', 'Candidate pipeline'], ...(fin ? [['agencies', 'Agency balances'], ['revenue', 'Revenue vs cost']] : [])];
  const tab = tabs.some(([k]) => k === sp.get('tab')) ? sp.get('tab') : 'pipeline';
  return (
    <>
      <PageHeader title="Reports" subtitle="Candidate pipeline, what is owed to overseas agencies, and revenue against cost. Every report can be exported to CSV." />
      <Tabs value={tab} onChange={(t) => setSp({ tab: t })} tabs={tabs} />
      {tab === 'pipeline' && <Pipeline />}
      {tab === 'agencies' && fin && <AgencyBalances />}
      {tab === 'revenue' && fin && <RevenueCost />}
    </>
  );
}

function CsvButton({ path }) {
  const toast = useToast();
  return <Button safe size="sm" variant="secondary" onClick={() => api.download(`${path}${path.includes('?') ? '&' : '?'}format=csv`).catch(toast.error)}>Export CSV</Button>;
}

function Pipeline() {
  const d = useLoad(() => api.get('/reports/pipeline'), []);
  useRealtime(['candidate:changed'], d.reload);
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <Loading />;
  const r = d.data;
  const max = Math.max(1, ...r.byStage.map((s) => s.count));
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Candidates" value={num(r.total)} />
        <Stat label="Active" value={num(r.active)} tone="green" />
        {r.byGroup.slice(-3).map((g) => <Stat key={g.group} label={g.group} value={num(g.count)} tone={g.group === 'Rejected' ? 'red' : 'blue'} />)}
      </div>
      <Section title="By stage" actions={<CsvButton path="/reports/pipeline" />}>
        <ul className="flex flex-col gap-1.5 text-sm">
          {r.byStage.map((s) => (
            <li key={s.stage} className="grid grid-cols-[10rem_1fr_3rem] items-center gap-3">
              <Link className="truncate hover:text-primary" to={`/candidates?status=${encodeURIComponent(s.stage)}`}>{s.stage}</Link>
              <span className="h-3 rounded-full bg-surface-2"><span className={`block h-3 rounded-full ${s.stage === 'Rejected' ? 'bg-bad' : 'bg-primary'}`} style={{ width: `${(s.count / max) * 100}%` }} /></span>
              <b className="text-right tabular-nums">{s.count}</b>
            </li>
          ))}
        </ul>
      </Section>
      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Next step in the nine-step tracker">
          <DataTable rows={r.byStep} keyField="key" columns={[{ key: 'label', label: 'Step' }, { key: 'count', label: 'Candidates', align: 'right' }]} />
        </Section>
        <Section title="By source country">
          <DataTable rows={r.byCountry} keyField="country" columns={[{ key: 'country', label: 'Country' }, { key: 'total', label: 'Candidates', align: 'right' }]} />
        </Section>
      </div>
      <Section title="By order (required quantity against candidates in each group)">
        <DataTable rows={r.byOrder} keyField="orderId" empty="No candidates linked to orders" columns={[
          { key: 'code', label: 'Order', render: (o) => <Link className="font-semibold text-primary" to={`/orders/${o.orderId}`}>{o.code}</Link> },
          { key: 'company', label: 'Company', render: (o) => <span>{o.company}<div className="text-xs text-muted">{o.trade}</div></span> },
          { key: 'qty', label: 'Required', align: 'right' },
          { key: 'total', label: 'Candidates', align: 'right' },
          ...r.groups.map((g) => ({ key: g, label: g, align: 'right', hideMobile: true, render: (o) => o.groups[g] || '—' })),
          { key: 'rejected', label: 'Rejected', align: 'right', hideMobile: true, render: (o) => o.rejected || '—' },
        ]} />
      </Section>
    </div>
  );
}

function AgencyBalances() {
  const [f, setF] = useState({ onlyDue: '', archived: '' });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  const path = `/reports/agency-balances${qs ? `?${qs}` : ''}`;
  const d = useLoad(() => api.get(path), [path]);
  useRealtime(['finance:changed'], d.reload);
  return (
    <div className="flex flex-col gap-4">
      <Card><CardBody className="flex flex-wrap items-center gap-4">
        <Checkbox label="Only agencies with a balance due" checked={f.onlyDue === '1'} onChange={(e) => setF({ ...f, onlyDue: e.target.checked ? '1' : '' })} />
        <Checkbox label="Include archived agencies" checked={f.archived === '1'} onChange={(e) => setF({ ...f, archived: e.target.checked ? '1' : '' })} />
        <div className="ml-auto"><CsvButton path={path} /></div>
      </CardBody></Card>
      <ErrorBox error={d.error} />
      {!d.data ? <Loading /> : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(d.data.totals.length ? d.data.totals : [{ currency: 'QAR', total: 0, paid: 0, balance: 0 }]).flatMap((t) => [
              <Stat key={t.currency + 't'} label={`Billed (${t.currency})`} value={money(t.total, t.currency)} />,
              <Stat key={t.currency + 'p'} label={`Paid (${t.currency})`} value={money(t.paid, t.currency)} tone="green" />,
              <Stat key={t.currency + 'b'} label={`Balance due (${t.currency})`} value={money(t.balance, t.currency)} tone={t.balance > 0 ? 'amber' : 'green'} />,
            ])}
          </div>
          <DataTable rows={d.data.items} empty="No agencies" columns={[
            { key: 'name', label: 'Agency', render: (a) => <span><b>{a.name}</b><div className="text-xs text-muted">{a.country || '—'}{a.archivedAt ? ' · archived' : ''}</div></span> },
            { key: 'orders', label: 'Agency orders', align: 'right', render: (a) => `${a.orders}${a.openOrders ? ` (${a.openOrders} open)` : ''}` },
            { key: 'total', label: 'Billed', align: 'right', render: (a) => <PerCurrency a={a} k="total" /> },
            { key: 'paid', label: 'Paid', align: 'right', render: (a) => <PerCurrency a={a} k="paid" /> },
            { key: 'balance', label: 'Balance due', align: 'right', render: (a) => <b><PerCurrency a={a} k="balance" /></b> },
            { key: 'last', label: 'Last payment', hideMobile: true, render: (a) => fmtDate(a.lastPaymentDate) || '—' },
            { key: 'go', label: '', render: (a) => a.orders ? <Link className="text-sm font-semibold text-primary" to={`/agency-orders?agencyId=${a.id}`}>Orders →</Link> : null },
          ]} />
        </>
      )}
    </div>
  );
}
const PerCurrency = ({ a, k }) => (a.byCurrency.length ? a.byCurrency.map((c) => <div key={c.currency}>{money(c[k], c.currency)}</div>) : '—');

function RevenueCost() {
  const [year, setYear] = useState(Number(todayQatar().slice(0, 4)));
  const path = `/reports/revenue-cost?year=${year}`;
  const d = useLoad(() => api.get(path), [path]);
  useRealtime(['finance:changed', 'candidate:changed'], d.reload);
  const [view, setView] = useState('months');
  return (
    <div className="flex flex-col gap-4">
      <Card><CardBody className="flex flex-wrap items-end gap-3">
        <Input label="Year" type="number" min="2000" max="2100" className="w-32" value={year} onChange={(e) => setYear(Number(e.target.value) || year)} />
        <p className="flex-1 text-sm text-muted">Revenue is earned when a candidate reaches the order’s trigger (Selected, Arrived or Deployed) at the order’s rate per head. Cost is agency payments, QVC / visa and other expenses recorded in the year.</p>
        <CsvButton path={path} />
      </CardBody></Card>
      <ErrorBox error={d.error} />
      {!d.data ? <Loading /> : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Revenue earned" value={money(d.data.total.revenue)} tone="blue" />
            <Stat label="Total cost" value={money(d.data.total.cost)} tone="amber" />
            <Stat label="Margin" value={<span className={tone(d.data.total.margin)}>{money(d.data.total.margin)}</span>} hint={`Margin ${pct(d.data.total.marginPct)} of revenue`} tone={d.data.total.margin >= 0 ? 'green' : 'red'} />
            <Stat label="Received from clients" value={money(d.data.total.received)} />
          </div>
          <Tabs value={view} onChange={setView} tabs={[['months', 'By month'], ['orders', 'By order'], ['companies', 'By company']]} />
          {view === 'months' && <DataTable rows={d.data.months} keyField="month" columns={[
            { key: 'month', label: 'Month' },
            { key: 'revenue', label: 'Revenue earned', align: 'right', render: (m) => money(m.revenue) },
            { key: 'cost', label: 'Total cost', align: 'right', render: (m) => money(m.cost) },
            { key: 'margin', label: 'Margin', align: 'right', render: (m) => <b className={tone(m.margin)}>{money(m.margin)}</b> },
            { key: 'pct', label: 'Margin %', align: 'right', render: (m) => pct(m.marginPct) },
            { key: 'received', label: 'Received', align: 'right', hideMobile: true, render: (m) => money(m.received) },
          ]} footer={<tr><td className="px-4 py-3">Total</td><td className="px-4 py-3 text-right">{money(d.data.total.revenue)}</td><td className="px-4 py-3 text-right">{money(d.data.total.cost)}</td><td className={`px-4 py-3 text-right ${tone(d.data.total.margin)}`}>{money(d.data.total.margin)}</td><td className="px-4 py-3 text-right">{pct(d.data.total.marginPct)}</td><td className="px-4 py-3 text-right">{money(d.data.total.received)}</td></tr>} />}
          {view === 'orders' && <>
            <DataTable rows={d.data.byOrder} keyField="orderId" empty="No revenue or cost linked to orders in this year" columns={[
              { key: 'code', label: 'Order', render: (o) => <Link className="font-semibold text-primary" to={`/orders/${o.orderId}`}>{o.code}</Link> },
              { key: 'company', label: 'Company', render: (o) => <span>{o.company}<div className="text-xs text-muted">{o.qty} × {o.trade}</div></span> },
              { key: 'heads', label: 'Heads earned', align: 'right', hideMobile: true, render: (o) => o.earnedHeads },
              { key: 'revenue', label: 'Revenue', align: 'right', render: (o) => money(o.revenue) },
              { key: 'cost', label: 'Cost', align: 'right', render: (o) => money(o.cost) },
              { key: 'margin', label: 'Margin', align: 'right', render: (o) => <b className={tone(o.margin)}>{money(o.margin)}</b> },
              { key: 'pct', label: 'Margin %', align: 'right', hideMobile: true, render: (o) => pct(o.marginPct) },
            ]} />
            {d.data.unlinked.cost > 0 && <p className="text-sm text-muted">Costs not linked to any order this year: <b className="text-ink">{money(d.data.unlinked.cost)}</b> (included in the monthly totals).</p>}
          </>}
          {view === 'companies' && <DataTable rows={d.data.byCompany} keyField="clientId" empty="No revenue or cost linked to companies in this year" columns={[
            { key: 'company', label: 'Company', render: (c) => <Link className="font-semibold text-primary" to={`/companies/${c.clientId}`}>{c.company}</Link> },
            { key: 'orders', label: 'Orders', align: 'right' },
            { key: 'revenue', label: 'Revenue', align: 'right', render: (c) => money(c.revenue) },
            { key: 'cost', label: 'Cost', align: 'right', render: (c) => money(c.cost) },
            { key: 'margin', label: 'Margin', align: 'right', render: (c) => <b className={tone(c.margin)}>{money(c.margin)}</b> },
            { key: 'pct', label: 'Margin %', align: 'right', hideMobile: true, render: (c) => pct(c.marginPct) },
          ]} />}
        </>
      )}
    </div>
  );
}
