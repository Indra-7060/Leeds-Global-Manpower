import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Badge, Button, Checkbox, DL, DataTable, ErrorBox, Input, Loading, Modal, PageHeader, Select, Stat, Textarea, fmtDate, fmtMoney, useAuth, useLoad, useRealtime, useToast } from '@lgm/shared';
import { api } from '../api';
import { Section, TransferBadge, clean } from '../components/common';
import { CompanyForm } from './Companies';
import { DemandLetterSection } from '../components/DemandLetterSection';
import { OrderForm } from './Orders';

export default function CompanyDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { can } = useAuth();
  const c = useLoad(() => api.get(`/companies/${id}`), [id]);
  useRealtime(['company:changed', 'order:changed'], c.reload);
  const [edit, setEdit] = useState(false); const [order, setOrder] = useState(false); const [quota, setQuota] = useState(null); const [archiving, setArchiving] = useState(false); const [contact, setContact] = useState(null);
  if (c.error) return <ErrorBox error={c.error} />;
  if (!c.data) return <Loading />;
  const x = c.data;
  return (
    <>
      <PageHeader back={<Link to="/companies" className="mb-1 inline-block text-sm font-semibold text-primary">← Companies</Link>} title={x.name} subtitle={[x.industry || x.sector, x.city].filter(Boolean).join(' · ')}
        actions={<>{!x.archivedAt && <Button onClick={() => setOrder(true)}>+ New order</Button>}<Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>{!x.archivedAt && can('erp.admin') && <Button variant="ghost" onClick={() => setArchiving(true)}>Archive</Button>}</>} />
      <ArchivedBanner record={x} canRestore={can('erp.admin')} onRestore={() => api.post(`/companies/${x.id}/restore`).then(() => { toast('Company restored'); c.reload(); }).catch(toast.error)} />
      {(() => {
        const live = x.orders.filter((o) => o.status !== 'Cancelled');
        const visas = x.visaQuotas.reduce((t, q) => ({ total: t.total + (q.quantity || 0), used: t.used + (q.used || 0) }), { total: 0, used: 0 });
        return (
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="Category" value={x.industry || x.sector || '—'} tone="blue" />
            <Stat label="Orders" value={live.length} tone="teal" />
            <Stat label="Manpower required" value={live.reduce((t, o) => t + (o.qty || 0), 0)} tone="gold" />
            <Stat label="Visas received / used" value={`${visas.total} / ${visas.used}`} tone="green" />
            <Stat label="Candidates" value={x.orders.reduce((t, o) => t + (o._count?.candidates || 0), 0)} tone="amber" />
          </div>
        );
      })()}
      <div className="grid gap-4 lg:grid-cols-3">
        <Section className="lg:col-span-2">
          <div className="mb-3 flex gap-2">{x.isRecruitmentClient ? <Badge tone="green">Recruitment client</Badge> : <Badge tone="gold">Marketing prospect</Badge>}{x.crmStatus && <Badge>{x.crmStatus}</Badge>}</div>
          <DL items={[['Phone', x.phone], ['E-mail', x.email], ['CR number', x.crNo], ['Address', x.address], ['Website', x.website], ['Status', x.stage]]} />
        </Section>
        <Section title="Contacts" actions={<Button size="sm" variant="secondary" onClick={() => setContact({})}>+ Add</Button>}>{x.contacts.length ? <ul className="divide-y divide-line text-sm">{x.contacts.map((p) => (
          <li key={p.id}><button type="button" className="w-full py-2 text-left hover:bg-surface-2" onClick={() => setContact(p)}><b>{p.name}</b> {p.isPrimary && <Badge tone="teal">Primary</Badge>}<div className="text-muted">{[p.designation, p.phone, p.email].filter(Boolean).join(' · ')}</div></button></li>))}</ul>
          : <p className="text-sm text-muted">No contacts yet.</p>}</Section>
      </div>
      <Section title="Orders" className="mt-4">
        <DataTable rows={x.orders} onRowClick={(o) => nav(`/orders/${o.id}`)} empty="No orders yet" columns={[
          { key: 'code', label: 'Order', render: (o) => <b className="text-primary">{o.code}</b> }, { key: 'trade', label: 'Trade' }, { key: 'qty', label: 'Qty', align: 'right' },
          { key: 'salary', label: 'Salary', align: 'right', render: (o) => o.salary != null ? fmtMoney(o.salary) : '—' },
          { key: 'interview', label: 'Interview', render: (o) => ({ ONLINE: <Badge tone="blue">Online</Badge>, DIRECT: <Badge tone="gold">Direct (on location)</Badge>, CV_ONLY: <Badge>CV selection only</Badge> })[o.interviewMode] || '—' },
          { key: 'country', label: 'Source' }, { key: 'status', label: 'Status' }, { key: 'c', label: 'Candidates', align: 'right', render: (o) => o._count.candidates }, { key: 'createdAt', label: 'Created', hideMobile: true, render: (o) => fmtDate(o.createdAt) },
        ]} />
      </Section>
      <DemandLetterSection company={{ id: x.id, label: x.name }} canAdd={!x.archivedAt} />
      <Section title="Visa quotas (block visas)" className="mt-4" actions={<><Button size="sm" onClick={() => setQuota({})}>+ Add quota</Button></>}>
        <DataTable rows={x.visaQuotas} onRowClick={setQuota} empty="No visa quotas recorded" columns={[
          { key: 'visaNo', label: 'Visa no.', render: (v) => v.visaNo || '—' }, { key: 'nationality', label: 'Nationality' }, { key: 'trade', label: 'Trade' },
          { key: 'q', label: 'Used / total', render: (v) => `${v.used} / ${v.quantity}` }, { key: 'expiryDate', label: 'Expires', render: (v) => fmtDate(v.expiryDate) },
        ]} />
      </Section>
      {(x.leads.length > 0 || x.visits.length > 0) && <Section title="From marketing" className="mt-4">
        <div className="flex flex-wrap gap-2">{x.leads.map((l) => <Link key={l.id} to={`/leads/${l.id}`} className="inline-flex items-center gap-2 rounded-xl border border-line px-3 py-1.5"><b className="text-primary">{l.code}</b><TransferBadge status={l.transferStatus} /></Link>)}</div>
        {x.visits.length > 0 && <ul className="mt-3 text-sm text-ink-2">{x.visits.map((v) => <li key={v.id}>{fmtDate(v.date)} · {v.user?.name} · {v.outcome}</li>)}</ul>}
      </Section>}
      {archiving && <ArchiveDialog kind="company" name={x.name} onClose={() => setArchiving(false)} onArchive={async (reason) => { await api.post(`/companies/${x.id}/archive`, { reason }); setArchiving(false); toast('Company archived'); c.reload(); }} />}
      {edit && <CompanyForm company={x} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); c.reload(); toast('Saved'); }} />}
      {order && <OrderForm company={{ id: x.id, label: x.name }} onClose={() => setOrder(false)} onSaved={(o) => { setOrder(false); toast(o.orders?.length > 1 ? `${o.orders.length} orders created: ${o.orders.map((y) => y.code).join(', ')}` : `Order ${o.code} created`); nav(o.orders?.length > 1 ? `/companies/${x.id}` : `/orders/${o.id}`); }} />}
      {contact && <ContactForm companyId={x.id} contact={contact} canRemove={can('erp.admin')} onClose={() => setContact(null)} onSaved={(msg) => { setContact(null); toast(msg); c.reload(); }} />}
      {quota && <QuotaForm companyId={x.id} orders={x.orders} quota={quota} canDelete={can('erp.admin')} onClose={() => setQuota(null)} onSaved={() => { setQuota(null); c.reload(); }} />}
    </>
  );
}
function QuotaForm({ companyId, orders, quota, canDelete, onClose, onSaved }) {
  const toast = useToast();
  const iso = (d) => (d ? String(d).slice(0, 10) : '');
  const [v, setV] = useState({ visaNo: quota.visaNo || '', orderId: quota.orderId || '', nationality: quota.nationality || '', trade: quota.trade || '', gender: quota.gender || '', quantity: quota.quantity ?? 1, used: quota.used ?? 0, issueDate: iso(quota.issueDate), expiryDate: iso(quota.expiryDate), notes: quota.notes || '' });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = async () => { try { quota.id ? await api.put(`/companies/visa-quotas/${quota.id}`, clean(v)) : await api.post(`/companies/${companyId}/visa-quotas`, clean(v)); toast('Visa quota saved'); onSaved(); } catch (e) { setErr(e); } };
  const del = async () => { if (!confirm('Delete this visa quota?')) return; try { await api.del(`/companies/visa-quotas/${quota.id}`); onSaved(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={quota.id ? 'Edit visa quota' : 'Add visa quota'} footer={<>{quota.id && canDelete && <Button variant="ghost" onClick={del}>Delete</Button>}<Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Visa / block number" value={v.visaNo} onChange={set('visaNo')} />
        <Select label="For order" placeholder="—" options={orders.map((o) => [o.id, `${o.code} · ${o.trade}`])} value={v.orderId} onChange={set('orderId')} />
        <Input label="Nationality" value={v.nationality} onChange={set('nationality')} />
        <Input label="Trade" value={v.trade} onChange={set('trade')} />
        <Input label="Quantity" type="number" min="1" required value={v.quantity} onChange={set('quantity')} error={err?.fields?.quantity} />
        <Input label="Used" type="number" min="0" value={v.used} onChange={set('used')} />
        <Input label="Issue date" type="date" value={v.issueDate} onChange={set('issueDate')} />
        <Input label="Expiry date" type="date" value={v.expiryDate} onChange={set('expiryDate')} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
function ContactForm({ companyId, contact, canRemove, onClose, onSaved }) {
  const [v, setV] = useState({ name: contact.name || '', designation: contact.designation || '', phone: contact.phone || '', email: contact.email || '', notes: contact.notes || '', isPrimary: !!contact.isPrimary });
  const [err, setErr] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async () => {
    setBusy(true); setErr(null);
    try { const b = { ...v, email: v.email || undefined, isPrimary: contact.id ? v.isPrimary : v.isPrimary || undefined }; contact.id ? await api.put(`/companies/${companyId}/contacts/${contact.id}`, b) : await api.post(`/companies/${companyId}/contacts`, b); onSaved(contact.id ? 'Contact updated' : 'Contact added'); }
    catch (e) { setErr(e); } finally { setBusy(false); }
  };
  const remove = async () => { if (!confirm(`Remove ${contact.name} from this company? Past visits keep the name they recorded.`)) return; try { await api.del(`/companies/${companyId}/contacts/${contact.id}`); onSaved('Contact removed'); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={contact.id ? 'Edit contact' : 'Add contact'} footer={<>{contact.id && canRemove && <Button variant="ghost" className="mr-auto text-bad" onClick={remove}>Remove</Button>}<Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Name" required value={v.name} onChange={set('name')} error={err?.fields?.name} />
        <Input label="Designation" value={v.designation} onChange={set('designation')} />
        <Input label="Mobile" type="tel" value={v.phone} onChange={set('phone')} error={err?.fields?.phone} />
        <Input label="E-mail" type="email" value={v.email} onChange={set('email')} error={err?.fields?.email} />
        <Textarea label="Notes" className="sm:col-span-2" value={v.notes} onChange={set('notes')} />
        <Checkbox label="Primary contact" checked={v.isPrimary} onChange={set('isPrimary')} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
