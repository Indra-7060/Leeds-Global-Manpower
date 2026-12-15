import { useState } from 'react';
import { Button, Card, CardBody, Checkbox, ErrorBox, Input, Select, Textarea, cx, fmtTime, useAuth } from '@lgm/shared';
import { CompanyPicker, FollowUpPicker, RequirementsEditor, cleanReq, useMeta } from './common';

const Section = ({ title, hint, children }) => (
  <Card><CardBody>
    <h2 className="font-bold">{title}</h2>{hint && <p className="mb-3 mt-0.5 text-sm text-muted">{hint}</p>}
    <div className={cx(!hint && 'mt-3')}>{children}</div>
  </CardBody></Card>
);

/**
 * The visit report used for check-out, editing a completed visit and recording a past visit.
 * mode: 'checkout' | 'edit' | 'record'
 */
export function VisitReportForm({ mode, visit, onSubmit, submitLabel, onCancel, users = [] }) {
  const meta = useMeta();
  const { can } = useAuth();
  const admin = can('crm.admin');
  const c = visit?.client || {};
  const pending = visit?.followUps?.find((f) => ['PENDING', 'SNOOZED'].includes(f.status));
  const lead = visit?.leads?.[0];
  const reqLocked = lead && !['NOT_SENT', 'RETURNED'].includes(lead.transferStatus);
  const [v, setV] = useState({
    personMet: visit?.personMet || visit?.contactRef?.name || '', personMetDesignation: visit?.personMetDesignation || visit?.contactRef?.designation || '',
    personMetPhone: visit?.personMetPhone || visit?.contactRef?.phone || '', personMetEmail: visit?.personMetEmail || visit?.contactRef?.email || '', saveContact: !visit?.contactId,
    purpose: visit?.purpose || '', discussion: visit?.discussion || '', outcome: visit?.outcome && visit.outcome !== 'Cancelled' ? visit.outcome : '', followUpRemarks: visit?.followUpRemarks || '', location: visit?.location || '',
    companyCity: c.city || '', companyIndustry: c.industry || '', companyPhone: c.phone || '', companyEmail: c.email || '', companyAddress: c.address || '',
    createLead: false,
    visitDate: '', checkInTime: visit?.checkInAt ? fmtTime(visit.checkInAt) : '', checkOutTime: visit?.checkOutAt ? fmtTime(visit.checkOutAt) : '', userId: '',
  });
  const [company, setCompany] = useState({ clientId: null, name: '' });
  const [follow, setFollow] = useState(pending ? { type: pending.scheduleType, dueAt: '', note: pending.note || '' } : { type: '', dueAt: '', note: '' });
  const [reqs, setReqs] = useState(visit?.requirements?.filter((r) => !r.orderId).map((r) => ({ ...r, salary: r.salary ?? '', foodAllowance: r.foodAllowance ?? '', contractYears: r.contractYears ?? '' })) || []);
  const [fields, setFields] = useState({}); const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => { setV((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })); setFields((f) => ({ ...f, [k]: undefined })); };
  const closed = ['Order Confirmed', 'Not Interested'].includes(v.outcome);

  const submit = async (e) => {
    e.preventDefault(); setError(null);
    const local = {};
    if (!v.outcome) local.outcome = 'Choose the visit outcome';
    if (!closed && !follow.type) local.followUp = 'Choose when to follow up (or “No follow-up needed”)';
    if (follow.type === 'CUSTOM' && !follow.dueAt) local['followUp.dueAt'] = 'Choose the date and time';
    if (mode === 'record' && !company.name.trim()) local.clientId = 'Choose a company';
    if (Object.keys(local).length) { setFields(local); setError({ message: 'Please complete the highlighted fields' }); return; }
    const body = {
      personMet: v.personMet, personMetDesignation: v.personMetDesignation, personMetPhone: v.personMetPhone, personMetEmail: v.personMetEmail || undefined,
      contact: v.saveContact && v.personMet ? { name: v.personMet, designation: v.personMetDesignation, phone: v.personMetPhone, email: v.personMetEmail || undefined } : undefined,
      purpose: v.purpose, discussion: v.discussion, outcome: v.outcome, followUpRemarks: v.followUpRemarks, location: v.location,
      companyDetails: mode !== 'record' ? { city: v.companyCity, industry: v.companyIndustry, phone: v.companyPhone, email: v.companyEmail || undefined, address: v.companyAddress } : undefined,
      followUp: closed ? { type: 'NONE' } : follow.type ? { type: follow.type, dueAt: follow.dueAt || undefined, note: follow.note } : undefined,
      requirements: reqLocked ? undefined : cleanReq(reqs), createLead: v.createLead && reqs.length > 0,
    };
    if (mode === 'record') Object.assign(body, { visitDate: v.visitDate, checkInTime: v.checkInTime, checkOutTime: v.checkOutTime, userId: v.userId || undefined, ...(company.clientId ? { clientId: company.clientId } : { company: { name: company.name.trim(), city: v.companyCity || undefined, industry: v.companyIndustry || undefined } }) });
    if (mode === 'edit' && admin && v.checkInTime && v.checkOutTime) Object.assign(body, { checkInTime: v.checkInTime, checkOutTime: v.checkOutTime });
    setBusy(true);
    try { await onSubmit(body); } catch (err) { setError(err); setFields(err.fields || {}); window.scrollTo({ top: 0, behavior: 'smooth' }); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <ErrorBox error={error} />
      {mode === 'record' && (
        <Section title="When and where" hint="Use this only if you could not check in during the visit.">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><CompanyPicker value={company} onChange={setCompany} error={fields.clientId || fields['company.name']} /></div>
            <Input label="Visit date" type="date" required value={v.visitDate} onChange={set('visitDate')} error={fields.visitDate} />
            {admin && <Select label="Executive" placeholder="Myself" options={users.filter((u) => !u.placeholder && u.active).map((u) => [u.id, u.name])} value={v.userId} onChange={set('userId')} />}
            <Input label="Arrived (check-in)" type="time" required value={v.checkInTime} onChange={set('checkInTime')} error={fields.checkInTime} />
            <Input label="Left (check-out)" type="time" required value={v.checkOutTime} onChange={set('checkOutTime')} error={fields.checkOutTime} />
          </div>
        </Section>
      )}
      {mode === 'edit' && admin && (
        <Section title="Visit times (admin correction)"><div className="grid gap-3 sm:grid-cols-2"><Input label="Check-in" type="time" value={v.checkInTime} onChange={set('checkInTime')} error={fields.checkInTime} /><Input label="Check-out" type="time" value={v.checkOutTime} onChange={set('checkOutTime')} error={fields.checkOutTime} /></div></Section>
      )}
      <Section title="Company details" hint="Fill in what you learned; it updates the company record.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Industry" placeholder="Choose…" options={meta.data?.industries || []} value={v.companyIndustry} onChange={set('companyIndustry')} />
          <Input label="City / area" value={v.companyCity} onChange={set('companyCity')} />
          {mode !== 'record' && <><Input label="Company phone" value={v.companyPhone} onChange={set('companyPhone')} /><Input label="Company e-mail" type="email" value={v.companyEmail} onChange={set('companyEmail')} error={fields['companyDetails.email']} /><Input label="Address" className="sm:col-span-2" value={v.companyAddress} onChange={set('companyAddress')} /></>}
        </div>
      </Section>
      <Section title="Person met">
        <div className="grid gap-3 sm:grid-cols-2">
          <Input label="Name" value={v.personMet} onChange={set('personMet')} />
          <Input label="Designation" value={v.personMetDesignation} onChange={set('personMetDesignation')} />
          <Input label="Mobile" type="tel" value={v.personMetPhone} onChange={set('personMetPhone')} />
          <Input label="E-mail" type="email" value={v.personMetEmail} onChange={set('personMetEmail')} error={fields.personMetEmail} />
          <div className="sm:col-span-2"><Checkbox label="Save as a contact of this company" checked={v.saveContact} onChange={set('saveContact')} /></div>
        </div>
      </Section>
      <Section title="Discussion & outcome">
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Purpose" placeholder="Choose…" options={meta.data?.purposes || []} value={v.purpose} onChange={set('purpose')} />
          <Select label="Outcome" required placeholder="Choose…" options={meta.data?.outcomes || []} value={v.outcome} onChange={set('outcome')} error={fields.outcome} />
          <Textarea label="Discussion / meeting notes" rows={4} className="sm:col-span-2" value={v.discussion} onChange={set('discussion')} />
          <Input label="Location / landmark" className="sm:col-span-2" value={v.location} onChange={set('location')} />
        </div>
      </Section>
      <Section title="Follow-up" hint={closed ? 'No follow-up is scheduled for this outcome; open follow-ups for this company are closed.' : 'A reminder will appear in the app when it is due.'}>
        {!closed && <><FollowUpPicker required value={follow} onChange={(x) => { setFollow(x); setFields((f) => ({ ...f, followUp: undefined })); }} error={fields['followUp.dueAt']} />{fields.followUp && <div role="alert" className="mt-2 text-xs font-medium text-bad">{fields.followUp}</div>}
          <Textarea label="Follow-up remarks" className="mt-3" value={v.followUpRemarks} onChange={set('followUpRemarks')} /></>}
      </Section>
      <Section title="Manpower requirements" hint={reqLocked ? `Lead ${lead.code} is with the recruitment team – requirements can no longer be changed here.` : 'Add the positions the company needs. Tick “create lead” to pass them to the recruitment team.'}>
        {reqLocked ? <ul className="text-sm">{visit.requirements.map((r) => <li key={r.id}>{r.quantity} × {r.trade} {r.nationality && `(${r.nationality})`}</li>)}</ul> : (
          <>
            <RequirementsEditor rows={reqs} onChange={setReqs} errors={fields} />
            {!lead && reqs.length > 0 && <div className="mt-3 rounded-xl bg-gold-l p-3"><Checkbox label="Create a lead from these requirements (you send it to recruitment from the lead page)" checked={v.createLead} onChange={set('createLead')} /></div>}
            {fields.requirements && <div className="mt-2 text-xs font-medium text-bad">{fields.requirements}</div>}
          </>
        )}
      </Section>
      <div className="no-print sticky bottom-16 z-10 -mx-4 flex gap-2 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 lg:bottom-0">
        <Button type="submit" size="lg" loading={busy} className="flex-1 sm:flex-none">{submitLabel}</Button>
        {onCancel && <Button safe type="button" variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
