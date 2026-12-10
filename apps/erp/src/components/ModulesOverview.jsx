import { useNavigate } from 'react-router';
import { Card, CardBody, Stat, useAuth, useLoad, useRealtime } from '@lgm/shared';
import { api } from '../api';
import { money } from './common';

/**
 * Dashboard tiles fed by each V4 module's /summary endpoint. Every module loads independently, so one failing module
 * shows "unavailable" on its own tiles instead of breaking the dashboard. Money tiles appear only when the API sent
 * money (the endpoints strip it for users without erp.finance); contracts and service fees are loaded only with the
 * permission the API requires.
 */
const SOURCES = [
  ['demand', '/demand-letters/summary'], ['tickets', '/tickets/summary'], ['warranty', '/warranty/summary'], ['tasks', '/tasks/summary'],
  ['domestic', '/domestic/summary'], ['corporate', '/corporate/summary'], ['contracts', '/contracts/summary', 'erp.contracts.view'],
  ['serviceFees', '/service-fees/summary', 'erp.finance'],
];
const EVENTS = ['demand:changed', 'tickets:changed', 'warranty:changed', 'task:changed', 'domestic:changed', 'corporate:vacancy:changed',
  'corporate:placement:changed', 'corporate:fee:changed', 'contract:changed', 'servicefees:changed'];
const cur = (o) => (o ? Object.entries(o).filter(([, v]) => Number(v)).map(([c, v]) => `${c} ${Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })}`).join(' · ') || '0' : '—');

export function ModulesOverview() {
  const { can } = useAuth(); const nav = useNavigate();
  const d = useLoad(async () => {
    const wanted = SOURCES.filter(([, , perm]) => !perm || can(perm));
    const res = await Promise.allSettled(wanted.map(([, url]) => api.get(url)));
    return Object.fromEntries(wanted.map(([k], i) => [k, res[i].status === 'fulfilled' ? res[i].value : { unavailable: true }]));
  }, []);
  useRealtime(EVENTS, d.reload);
  const s = d.data;
  if (!s) return null;
  const na = (k) => !s[k] || s[k].unavailable;
  const tiles = [
    !na('tasks') && { label: 'My open tasks', value: s.tasks.mine?.open ?? 0, hint: `${s.tasks.mine?.overdue ?? 0} overdue · ${s.tasks.mine?.dueToday ?? 0} due today`, tone: s.tasks.mine?.overdue ? 'red' : 'teal', to: '/tasks' },
    !na('demand') && { label: 'Demand letters to review', value: (s.demand.received ?? 0) + (s.demand.underReview ?? 0), hint: `${s.demand.received} received · ${s.demand.underReview} under review`, tone: 'gold', to: '/demand-letters' },
    !na('tickets') && { label: 'Departures (14 days)', value: s.tickets.departuresNext14, hint: `${s.tickets.missingDetails} missing travel details`, tone: s.tickets.missingDetails ? 'amber' : 'blue', to: '/tickets' },
    !na('warranty') && { label: 'Open warranty cases', value: s.warranty.open, hint: `${s.warranty.expiringSoon} expiring · ${s.warranty.expired} expired`, tone: s.warranty.expired ? 'red' : 'teal', to: '/warranty' },
    !na('domestic') && { label: 'Domestic cases', value: s.domestic.cases, hint: `${s.domestic.guarantees?.expiringSoon ?? 0} guarantees expiring soon`, tone: 'teal', to: '/domestic' },
    !na('domestic') && s.domestic.finance && { label: 'Domestic balance due', value: money(s.domestic.finance.balanceDue), hint: `${s.domestic.finance.pendingRefunds} refund claim(s) pending`, tone: 'gold', to: '/domestic?tab=payments' },
    !na('corporate') && { label: 'Open corporate vacancies', value: s.corporate.openVacancies, hint: `${s.corporate.openPositions} positions · ${s.corporate.joinedThisMonth} joined this month`, tone: 'teal', to: '/corporate/vacancies' },
    !na('corporate') && s.corporate.fees && { label: 'Placement fees overdue', value: s.corporate.fees.overdueCount, hint: `${money(s.corporate.fees.overdueAmount)} overdue · ${money(s.corporate.fees.outstanding)} outstanding`, tone: s.corporate.fees.overdueCount ? 'red' : 'green', to: '/corporate/fees' },
    !na('contracts') && { label: 'Contracts expiring (90 days)', value: s.contracts.expiring, hint: `${s.contracts.within7} within 7 days · ${s.contracts.expired} expired`, tone: s.contracts.expired || s.contracts.within7 ? 'red' : 'teal', to: '/contracts' },
    !na('serviceFees') && { label: 'Service charges outstanding', value: cur(s.serviceFees.outstanding), hint: `${s.serviceFees.openInvoices} open invoice(s) · ${s.serviceFees.workersReady} worker(s) ready to invoice`, tone: 'gold', to: '/service-fees' },
  ].filter(Boolean);
  const failed = SOURCES.filter(([k]) => s[k]?.unavailable).length;
  return (
    <Card><CardBody>
      <h2 className="mb-3 font-bold">Modules</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((t) => <Stat key={t.label} label={t.label} value={t.value} hint={t.hint} tone={t.tone} onClick={() => nav(t.to)} />)}
      </div>
      {failed > 0 && <p className="mt-2 text-xs text-muted">{failed} module summar{failed === 1 ? 'y' : 'ies'} could not be loaded – the module pages still work.</p>}
    </CardBody></Card>
  );
}
