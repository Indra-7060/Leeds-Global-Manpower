import { useState } from 'react';
import { Link } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Badge, Button, Card, CardBody, Checkbox, DataTable, ErrorBox, Input, Modal, PageHeader, Pager, Textarea, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { CountrySelect, clean, money } from '../components/common';

/** Overseas recruitment agencies that supply candidates. */
export default function Agencies() {
  const toast = useToast(); const { can } = useAuth();
  const fin = can('erp.finance');
  const [q, setQ] = useState({ q: '', archived: '', sort: '', page: 1 });
  const archived = q.archived === '1';
  const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString();
  const rows = useLoad(() => api.get(`/agencies?${qs}`), [qs]);
  useRealtime(['finance:changed'], rows.reload);
  const [edit, setEdit] = useState(null); const [archiving, setArchiving] = useState(null);
  const done = (msg) => { setEdit(null); setArchiving(null); rows.reload(); toast(msg); };
  return (
    <>
      <PageHeader title="Overseas agencies" subtitle="Agencies in the source countries. Used on orders and agency payments." actions={<Button onClick={() => setEdit({})}>+ Add agency</Button>} />
      <Card className="mb-4"><CardBody className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <Input label="Search" className="flex-1" placeholder="Agency, country, contact, phone or e-mail" value={q.q} onChange={(e) => setQ({ ...q, q: e.target.value, page: 1 })} />
        <Checkbox label="Show archived agencies only" checked={archived} onChange={(e) => setQ({ ...q, archived: e.target.checked ? '1' : '', page: 1 })} />
      </CardBody></Card>
      {fin && <AgencyTotals rows={rows.data?.items} />}
      <ErrorBox error={rows.error} />
      <DataTable rows={rows.data?.items || []} onRowClick={setEdit} empty={q.q ? 'No agencies match' : archived ? 'No archived agencies' : 'No agencies yet'} sort={q.sort} onSort={(sort) => setQ({ ...q, sort, page: 1 })} columns={[
        { key: 'name', label: 'Agency', sort: 'name', render: (a) => <span><b>{a.name}</b> {a.archivedAt && <Badge tone="red">Archived</Badge>}</span> }, { key: 'country', label: 'Country', sort: 'country' }, { key: 'contact', label: 'Contact', hideMobile: true },
        { key: 'phone', label: 'Phone', hideMobile: fin }, { key: 'email', label: 'E-mail', hideMobile: true }, { key: 'o', label: 'Orders', sort: 'orders', align: 'right', render: (a) => a._count.orders + a._count.agencyOrders },
        ...(fin ? [
          { key: 'billed', label: 'Billed', align: 'right', hideMobile: true, render: (a) => <Amounts b={a.balance} k="total" /> },
          { key: 'paid', label: 'Paid', align: 'right', hideMobile: true, render: (a) => <Amounts b={a.balance} k="paid" /> },
          { key: 'balance', label: 'Balance due', sort: 'balance', align: 'right', render: (a) => <b><Amounts b={a.balance} k="balance" /></b> },
          { key: 'ao', label: '', render: (a) => a.balance?.orders ? <Link className="text-sm font-semibold text-primary" onClick={(e) => e.stopPropagation()} to={`/agency-orders?agencyId=${a.id}`}>Orders →</Link> : null },
        ] : []),
      ]} />
      <Pager page={rows.data?.page} pages={rows.data?.pages} total={rows.data?.total} onPage={(page) => setQ({ ...q, page })} />
      {edit && <AgencyForm agency={edit} isAdmin={can('erp.admin')} onClose={() => setEdit(null)} onSaved={() => done('Agency saved')} onArchive={() => { setArchiving(edit); setEdit(null); }}
        onRestore={() => api.post(`/agencies/${edit.id}/restore`).then(() => done('Agency restored')).catch(toast.error)} />}
      {archiving && <ArchiveDialog kind="agency" name={archiving.name} onClose={() => setArchiving(null)} onArchive={async (reason) => { await api.post(`/agencies/${archiving.id}/archive`, { reason }); done('Agency archived'); }} />}
    </>
  );
}
/** Amounts per currency (agency orders can be in different currencies; they are never added together). */
function Amounts({ b, k }) {
  const list = b?.byCurrency || [];
  if (!list.length) return '—';
  return list.map((c) => <div key={c.currency}>{money(c[k], c.currency)}</div>);
}
/** Totals for the agencies on this page, per currency. */
function AgencyTotals({ rows }) {
  const sums = {};
  for (const a of rows || []) for (const c of a.balance?.byCurrency || []) {
    const s = (sums[c.currency] ||= { total: 0, paid: 0, balance: 0 });
    s.total += c.total; s.paid += c.paid; s.balance += c.balance;
  }
  const cur = Object.keys(sums);
  if (!cur.length) return null;
  return (
    <div className="mb-4 grid grid-cols-3 gap-3 text-center">
      {[['Billed by agencies', 'total'], ['Paid', 'paid'], ['Balance due', 'balance']].map(([l, k]) => (
        <div key={k} className="rounded-2xl border border-line bg-surface p-3"><div className="text-xs font-semibold uppercase text-muted">{l}</div>
          {cur.map((c) => <div key={c} className="text-lg font-bold tabular-nums">{money(sums[c][k], c)}</div>)}</div>))}
    </div>
  );
}
function AgencyForm({ agency, isAdmin, onClose, onSaved, onArchive, onRestore }) {
  const [v, setV] = useState({ name: agency.name || '', country: agency.country || '', contact: agency.contact || '', phone: agency.phone || '', email: agency.email || '', notes: agency.notes || '' }); const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => { try { agency.id ? await api.put(`/agencies/${agency.id}`, clean(v)) : await api.post('/agencies', clean(v)); onSaved(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={agency.id ? 'Edit agency' : 'Add agency'} footer={<>{agency.id && !agency.archivedAt && isAdmin && <Button variant="ghost" className="mr-auto text-bad" onClick={onArchive}>Archive…</Button>}<Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <ArchivedBanner record={agency} canRestore={isAdmin} onRestore={onRestore} />
      <div className="grid grid-cols-2 gap-3">
        <Input label="Agency name" required className="col-span-2" value={v.name} onChange={set('name')} error={err?.fields?.name} />
        <CountrySelect label="Country" value={v.country} onChange={set('country')} />
        <Input label="Contact person" value={v.contact} onChange={set('contact')} />
        <Input label="Phone" value={v.phone} onChange={set('phone')} />
        <Input label="E-mail" value={v.email} onChange={set('email')} />
        <Textarea label="Notes" className="col-span-2" value={v.notes} onChange={set('notes')} />
        <div className="col-span-2"><ErrorBox error={err} /></div>
      </div>
    </Modal>
  );
}
