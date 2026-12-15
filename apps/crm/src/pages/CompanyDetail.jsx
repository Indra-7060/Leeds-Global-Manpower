import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ArchiveDialog, ArchivedBanner, Badge, Button, Card, CardBody, DL, ErrorBox, Input, Loading, Modal, PageHeader, Tabs, fmtDate, fmtDateTime, useAuth, useLoad, useRealtime, useToast, Checkbox } from '@lgm/shared';
import { api } from '../api';
import { OutcomeBadge, TransferBadge } from '../components/common';
import { CompanyForm } from './Companies';
import { CardList } from './VisitDetail';

export default function CompanyDetail() {
  const { id } = useParams(); const nav = useNavigate(); const toast = useToast(); const { user, can } = useAuth();
  const c = useLoad(() => api.get(`/companies/${id}`), [id]);
  useRealtime(['company:changed', 'visit:changed', 'followup:changed', 'lead:changed'], c.reload);
  const [tab, setTab] = useState('visits');
  const [edit, setEdit] = useState(false); const [contact, setContact] = useState(null); const [archiving, setArchiving] = useState(false);
  if (c.error) return <ErrorBox error={c.error} />;
  if (!c.data) return <Loading />;
  const x = c.data;
  const canEdit = can('crm.admin') || x.assignedToId === user.id || x.createdById === user.id;
  // Executives may open only their own visits and leads (the API refuses the others): show those rows as plain text.
  const RowLink = ({ to, mine, className, children }) => (can('crm.admin') || mine ? <Link to={to} className={className}>{children}</Link> : <div className={className}>{children}</div>);
  const checkIn = async () => { try { const v = await api.post('/visits/check-in', { clientId: x.id }); toast(`Checked in at ${x.name}`); nav(`/visits/${v.id}`); } catch (e) { toast.error(e); if (e.details?.visitId) nav(`/visits/${e.details.visitId}`); } };
  return (
    <>
      <PageHeader back={<Link to="/companies" className="mb-1 inline-block text-sm font-semibold text-primary">← Companies</Link>} title={x.name} subtitle={[x.industry || x.sector, x.city].filter(Boolean).join(' · ')}
        actions={<>{!x.archivedAt && <Button onClick={checkIn}>📍 Check in here</Button>}{canEdit && <Button variant="secondary" onClick={() => setEdit(true)}>Edit</Button>}{!x.archivedAt && can('crm.admin') && <Button variant="ghost" onClick={() => setArchiving(true)}>Archive</Button>}</>} />
      <ArchivedBanner record={x} canRestore={can('crm.admin')} onRestore={() => api.post(`/companies/${x.id}/restore`).then(() => { toast('Company restored'); c.reload(); }).catch(toast.error)} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardBody>
          <div className="mb-4 flex flex-wrap gap-2"><OutcomeBadge outcome={x.crmStatus} />{x.isRecruitmentClient ? <Badge tone="green">Recruitment client</Badge> : <Badge>Prospect</Badge>}</div>
          <DL items={[['Phone', x.phone && <a className="text-primary" href={`tel:${x.phone}`}>{x.phone}</a>], ['E-mail', x.email], ['Website', x.website], ['CR number', x.crNo], ['Address', x.address], ['Assigned to', x.assignedTo?.name]]} />
          {x.notes && <p className="mt-4 whitespace-pre-wrap text-sm text-ink-2">{x.notes}</p>}
        </CardBody></Card>
        <Card><CardBody>
          <div className="mb-2 flex items-center justify-between"><h2 className="font-bold">Contacts</h2>{canEdit && <Button size="sm" variant="secondary" onClick={() => setContact({})}>+ Add</Button>}</div>
          {x.contacts.length === 0 ? <p className="text-sm text-muted">No contacts yet</p> : <ul className="divide-y divide-line">{x.contacts.map((p) => (
            <li key={p.id} className="py-2"><button className="w-full text-left" onClick={() => canEdit && setContact(p)}>
              <div className="font-semibold">{p.name} {p.isPrimary && <Badge tone="teal">Primary</Badge>}</div>
              <div className="text-sm text-muted">{[p.designation, p.phone, p.email].filter(Boolean).join(' · ')}</div>
            </button></li>))}</ul>}
        </CardBody></Card>
      </div>
      <div className="mt-5">
        <Tabs value={tab} onChange={setTab} tabs={[['visits', 'Visits', x.visits.length], ['followups', 'Follow-ups', x.followUps.length], ['leads', 'Leads', x.leads.length], ['docs', 'Visiting cards & files', x.documents.length]]} />
        <Card><CardBody>
          {tab === 'visits' && (x.visits.length === 0 ? <p className="text-sm text-muted">No visits yet</p> : <ul className="divide-y divide-line">{x.visits.map((v) => <li key={v.id}><RowLink to={`/visits/${v.id}`} mine={v.userId === user.id} className="flex items-center justify-between gap-3 py-2.5"><span><b>{fmtDate(v.date)}</b> <span className="text-muted">· {v.user?.name || v.salesperson}</span>{v.personMet && <span className="text-muted"> · met {v.personMet}</span>}</span>{v.status === 'COMPLETED' ? <OutcomeBadge outcome={v.outcome} /> : <Badge tone={v.status === 'IN_PROGRESS' ? 'teal' : 'red'}>{v.status}</Badge>}</RowLink></li>)}</ul>)}
          {tab === 'followups' && (x.followUps.length === 0 ? <p className="text-sm text-muted">No follow-ups</p> : <ul className="divide-y divide-line">{x.followUps.map((f) => <li key={f.id} className="flex items-center justify-between gap-3 py-2.5"><span><b>{fmtDateTime(f.dueAt)}</b> <span className="text-muted">· {f.assignedTo?.name}</span><div className="text-sm">{f.note}{f.outcome && <span className="text-muted"> → {f.outcome}</span>}</div></span><Badge tone={f.status === 'COMPLETED' ? 'green' : f.status === 'CANCELLED' ? 'gray' : 'amber'}>{f.status.toLowerCase()}</Badge></li>)}</ul>)}
          {tab === 'leads' && (x.leads.length === 0 ? <p className="text-sm text-muted">No leads</p> : <ul className="divide-y divide-line">{x.leads.map((l) => <li key={l.id}><RowLink to={`/leads/${l.id}`} mine={l.executiveId === user.id} className="flex items-center justify-between py-2.5"><span><b className="text-primary">{l.code}</b> <span className="text-muted">· {fmtDate(l.createdAt)}</span></span><TransferBadge status={l.transferStatus} /></RowLink></li>)}</ul>)}
          {tab === 'docs' && (x.documents.length === 0 ? <p className="text-sm text-muted">No files. Visiting cards are added from a visit.</p> : <CardList docs={x.documents} />)}
        </CardBody></Card>
      </div>
      {archiving && <ArchiveDialog kind="company" name={x.name} onClose={() => setArchiving(false)} onArchive={async (reason) => { await api.post(`/companies/${x.id}/archive`, { reason }); setArchiving(false); toast('Company archived'); c.reload(); }} />}
      {edit && <CompanyForm company={x} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); c.reload(); toast('Company saved'); }} />}
      {contact && <ContactForm canRemove={can('crm.admin')} companyId={x.id} contact={contact} onClose={() => setContact(null)} onSaved={() => { setContact(null); c.reload(); }} />}
    </>
  );
}
function ContactForm({ companyId, contact, canRemove, onClose, onSaved }) {
  const toast = useToast();
  const [v, setV] = useState({ name: contact.name || '', designation: contact.designation || '', phone: contact.phone || '', email: contact.email || '', isPrimary: !!contact.isPrimary });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const [busy, setBusy] = useState(false);
  const save = async () => { if (busy) return; setBusy(true); try { const b = { ...v, email: v.email || undefined, isPrimary: v.isPrimary || (contact.id ? false : undefined) }; contact.id ? await api.put(`/companies/${companyId}/contacts/${contact.id}`, b) : await api.post(`/companies/${companyId}/contacts`, b); toast('Contact saved'); onSaved(); } catch (e) { setErr(e); } finally { setBusy(false); } };
  const remove = async () => { if (!confirm(`Remove ${contact.name}?`)) return; try { await api.del(`/companies/${companyId}/contacts/${contact.id}`); onSaved(); } catch (e) { setErr(e); } };
  return (
    <Modal open onClose={onClose} title={contact.id ? 'Edit contact' : 'Add contact'} footer={<>{contact.id && canRemove && <Button variant="ghost" onClick={remove}>Remove</Button>}<Button safe variant="secondary" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Input label="Name" required value={v.name} onChange={set('name')} error={err?.fields?.name} />
        <Input label="Designation" value={v.designation} onChange={set('designation')} />
        <Input label="Mobile" type="tel" value={v.phone} onChange={set('phone')} />
        <Input label="E-mail" type="email" value={v.email} onChange={set('email')} error={err?.fields?.email} />
        <Checkbox label="Primary contact" checked={v.isPrimary} onChange={set('isPrimary')} />
      </div>
      <div className="mt-3"><ErrorBox error={err} /></div>
    </Modal>
  );
}
