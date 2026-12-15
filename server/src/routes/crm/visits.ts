import { Router } from 'express';
import { activeCompany } from '../../services/archive';
import { z } from 'zod';
import { prisma, type Tx } from '../../db';
import { isCrmAdmin, assertAppUser } from '../../lib/auth';
import { VISIT_OUTCOMES, CLOSED_OUTCOMES, FOLLOW_KEYS } from '../../lib/constants';
import { parse, reqStr, optStr, optEmail, optCoord, optId, optNum, optDate, reqDate, time } from '../../lib/validate';
import { paging, paged, intId, sendCsv } from '../../lib/http';
import { today, dateOnly, localToUtc, localDate, iso, qatarStamp } from '../../lib/dates';
import { notFound, forbidden, conflict, badRequest } from '../../lib/errors';
import { audit } from '../../services/audit';
import { upload, storeWithRecords } from '../../services/files';
import { dueFor } from '../../services/followups';
import { nextCode } from '../../services/numbering';
import { notifyRoles } from '../../services/notify';
import { emitApp } from '../../services/sockets';
import { companyBody, findOrCreateCompany, canEditCompany } from './companies';

const r = Router();
const include = {
  client: true, user: { select: { id: true, name: true, executiveNo: true } }, contactRef: true, requirements: true,
  followUps: { orderBy: { dueAt: 'desc' as const } }, leads: { select: { id: true, code: true, transferStatus: true } },
  documents: { where: { category: 'VISITING_CARD' }, include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } },
};
export const requirementBody = z.object({
  trade: reqStr(190), quantity: z.coerce.number({ message: 'Required' }).int().min(1, 'At least 1').max(100000), nationality: optStr(80), gender: optStr(10),
  salary: optNum(0), foodAllowance: optNum(0), accommodation: optStr(120), transport: optStr(120), contractYears: optNum(0), workCountry: optStr(80), notes: optStr(5000),
});
const report = z.object({
  companyDetails: companyBody.partial().optional(),
  contact: z.object({ name: optStr(120), designation: optStr(120), phone: optStr(40), email: optEmail() }).optional(),
  personMet: optStr(120), personMetDesignation: optStr(120), personMetPhone: optStr(40), personMetEmail: optEmail(),
  purpose: optStr(80), discussion: optStr(20000), outcome: z.enum(VISIT_OUTCOMES, { message: 'Choose the visit outcome' }),
  followUpRemarks: optStr(5000), notes: optStr(2000), location: optStr(190),
  followUp: z.object({ type: z.enum([...FOLLOW_KEYS, 'NONE'] as [string, ...string[]]), dueAt: optStr(40), note: optStr(2000) }).optional(),
  requirements: z.array(requirementBody).max(50).optional(),
  createLead: z.boolean().optional(),
  lat: optCoord(), lng: optCoord(),
});
type Report = z.infer<typeof report>;

async function loadVisit(req: any, id: number) {
  const v = await prisma.visit.findFirst({ where: { id, workspace: req.ws }, include });
  if (!v) throw notFound('Visit not found');
  if (!isCrmAdmin(req.user) && v.userId !== req.user.id) throw forbidden('This visit belongs to another executive');
  return v;
}
const reqData = (q: z.infer<typeof requirementBody>) => ({ trade: q.trade, quantity: q.quantity, nationality: q.nationality ?? '', gender: q.gender ?? '', salary: q.salary ?? null, foodAllowance: q.foodAllowance ?? null,
  accommodation: q.accommodation ?? '', transport: q.transport ?? '', contractYears: q.contractYears ?? null, workCountry: q.workCountry || 'Qatar', notes: q.notes ?? null });
export { reqData };

/** Locks the visit row for the rest of the transaction (double clicks / two devices are handled one after the other) and returns its current status. */
async function lockVisit(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT id FROM visits WHERE id = ${id} FOR UPDATE`;
  return (await tx.visit.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;
}
const COMPANY_LABELS: Record<string, string> = { industry: 'industry', address: 'address', city: 'city', country: 'country', phone: 'phone', email: 'e-mail', website: 'website', crNo: 'CR number', notes: 'notes' };
const shown = (v: unknown) => (v == null || v === '' ? '—' : String(v));

const sameMinute = (a: Date, b: Date | null) => !!b && Math.floor(a.getTime() / 60000) === Math.floor(b.getTime() / 60000);
const customInstant = (s?: string) => { const m = String(s || '').match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/); return m ? localToUtc(m[1], m[2]) : null; };

/**
 * Applies a visit report — company/contact details, follow-up, requirements and an optional lead — in ONE transaction.
 * `editing` = correcting an already completed report: other follow-ups are left alone and the visit's own follow-up keeps
 * its due date unless the schedule itself was changed (fixing a typo never moves or completes reminders).
 * Company / contact details: the assigned executive, the creator or a CRM admin may change them (same rule as the company
 * page); any other executive's report may only fill fields that are still empty. Every change is written to the history.
 */
async function applyReport(tx: Tx, req: any, visit: any, x: Report, extra: Record<string, unknown> = {}, editing = false) {
  await lockVisit(tx, visit.id); // one report at a time per visit: never two leads / follow-up sets
  const userId = visit.userId ?? req.user.id;
  const company: any = await tx.client.findUniqueOrThrow({ where: { id: visit.clientId } });
  const owner = canEditCompany(req, company);
  if (x.companyDetails) {
    const d: any = { ...x.companyDetails }; delete d.name; delete d.assignedToId;
    Object.keys(d).forEach((k) => d[k] === undefined && delete d[k]);
    if (!owner) Object.keys(d).forEach((k) => shown(company[k]) !== '—' && delete d[k]); // not their company: fill blanks only
    if (Object.keys(d).length) {
      const before: any = company;
      const after: any = await tx.client.update({ where: { id: visit.clientId }, data: d });
      const changes = Object.keys(d).filter((k) => shown(before[k]) !== shown(after[k])).map((k) => `${COMPANY_LABELS[k] ?? k}: ${shown(before[k])} → ${shown(after[k])}`);
      if (changes.length) await audit(req, 'COMPANY_UPDATED', 'clients', visit.clientId, `Company ${after.name} updated from visit #${visit.id} – ${changes.join('; ')}`, { client: after.name, tx });
    }
  }
  let contactId = visit.contactId;
  if (x.contact?.name) {
    const existing: any = await tx.clientContact.findFirst({ where: { clientId: visit.clientId, name: x.contact.name } });
    if (existing) {
      // a field left blank in the check-out form keeps the contact's saved value (it is not prefilled there)
      const d: any = { designation: x.contact.designation, phone: x.contact.phone, email: x.contact.email };
      Object.keys(d).forEach((k) => (d[k] === undefined || d[k] === '' || (!owner && shown(existing[k]) !== '—')) && delete d[k]); // not their company: fill blanks only
      const changes = Object.keys(d).filter((k) => shown(existing[k]) !== shown(d[k])).map((k) => `${k === 'email' ? 'e-mail' : k}: ${shown(existing[k])} → ${shown(d[k])}`);
      if (changes.length) {
        await tx.clientContact.update({ where: { id: existing.id }, data: d });
        await audit(req, 'CONTACT_UPDATED', 'clients', visit.clientId, `Contact ${existing.name} (${company.name}) updated from visit #${visit.id} – ${changes.join('; ')}`, { client: company.name, tx });
      }
      contactId = existing.id;
    } else {
      const hasPrimary = await tx.clientContact.count({ where: { clientId: visit.clientId, isPrimary: true } });
      contactId = (await tx.clientContact.create({ data: { workspace: req.ws, clientId: visit.clientId, name: x.contact.name, designation: x.contact.designation ?? '', phone: x.contact.phone ?? '', email: x.contact.email ?? '', isPrimary: !hasPrimary } })).id;
      await audit(req, 'CONTACT_ADDED', 'clients', visit.clientId, `Contact ${x.contact.name} added to ${company.name} from visit #${visit.id}`, { client: company.name, tx });
    }
  }
  const updated = await tx.visit.update({ where: { id: visit.id }, data: {
    contactId, contact: (x.contact?.name || x.personMet || visit.contact || '').slice(0, 190), personMet: x.personMet ?? '', personMetDesignation: x.personMetDesignation ?? '', personMetPhone: x.personMetPhone ?? '', personMetEmail: x.personMetEmail ?? '',
    purpose: x.purpose ?? '', discussion: x.discussion ?? null, outcome: x.outcome, followUpRemarks: x.followUpRemarks ?? null, notes: x.notes ?? '', location: x.location ?? visit.location,
    nextAction: (x.followUp && x.followUp.type !== 'NONE' ? x.followUp.note || x.followUpRemarks || 'Follow-up' : '').slice(0, 190), ...extra,
  } });
  // The company's status follows its LATEST visit: a back-dated or older report must not overwrite a newer outcome.
  const latest = await tx.visit.findFirst({ where: { clientId: visit.clientId, status: 'COMPLETED', outcome: { not: '' } }, orderBy: [{ date: 'desc' }, { checkInAt: 'desc' }, { id: 'desc' }], select: { id: true } });
  if (!latest || latest.id === visit.id) await tx.client.update({ where: { id: visit.clientId }, data: { crmStatus: x.outcome } });

  // A NEW report supersedes this executive's older open follow-ups for the company. A corrected report does not.
  if (!editing) await tx.followUp.updateMany({ where: { clientId: visit.clientId, assignedToId: userId, status: { in: ['PENDING', 'SNOOZED'] }, OR: [{ visitId: null }, { visitId: { not: visit.id } }] }, data: { status: 'COMPLETED', completedAt: new Date(), outcome: `Superseded by visit on ${localDate()}` } });
  const own = await tx.followUp.findFirst({ where: { visitId: visit.id, status: { in: ['PENDING', 'SNOOZED'] } }, orderBy: { id: 'desc' } });
  const wants = !!x.followUp && x.followUp.type !== 'NONE' && !CLOSED_OUTCOMES.includes(x.outcome);
  const note = (x.followUp?.note || x.followUpRemarks || '');
  if (editing && x.followUp === undefined && !CLOSED_OUTCOMES.includes(x.outcome)) {
    // the corrected report says nothing about the follow-up: keep it exactly as it is
  } else if (!wants) {
    await tx.followUp.deleteMany({ where: { visitId: visit.id, status: { in: ['PENDING', 'SNOOZED'] } } }); // explicitly "no follow-up" / closed outcome
  } else if (editing && own && own.scheduleType === x.followUp!.type && (own.scheduleType !== 'CUSTOM' || sameMinute(customInstant(x.followUp!.dueAt) ?? new Date(0), own.dueAt))) {
    if (own.note !== note) await tx.followUp.update({ where: { id: own.id }, data: { note } }); // same schedule: keep the due date
  } else {
    await tx.followUp.deleteMany({ where: { visitId: visit.id, status: { in: ['PENDING', 'SNOOZED'] } } });
    await tx.followUp.create({ data: { workspace: req.ws, clientId: visit.clientId, visitId: visit.id, assignedToId: userId, createdById: req.user.id, scheduleType: x.followUp!.type, dueAt: dueFor(x.followUp!.type, x.followUp!.dueAt), note } });
  }
  let lead: any = null;
  const reqs = x.requirements || [];
  const existingLead = await tx.lead.findFirst({ where: { visitId: visit.id } });
  const frozen = existingLead && !['NOT_SENT', 'RETURNED'].includes(existingLead.transferStatus); // already with the recruitment team
  const wantsLead = x.createLead || (x.outcome === 'Order Confirmed' && reqs.length > 0);
  if (wantsLead && !existingLead) {
    if (!reqs.length) throw badRequest('Add at least one manpower requirement to create a lead', { requirements: 'Required for a lead' });
    const code = await nextCode(tx, req.ws, 'lead', 'LD', (c) => tx.lead.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    lead = await tx.lead.create({ data: { workspace: req.ws, code, clientId: visit.clientId, visitId: visit.id, executiveId: userId, title: leadTitle(reqs), notes: x.discussion ?? null } });
    await tx.leadTransferEvent.create({ data: { leadId: lead.id, action: 'CREATED', status: 'OK', message: `Created from visit #${visit.id}`, userId: req.user.id } });
  }
  if (x.requirements !== undefined && !frozen) {
    const before = existingLead ? await tx.leadRequirement.findMany({ where: { visitId: visit.id, orderId: null }, orderBy: { id: 'asc' } }) : [];
    await tx.leadRequirement.deleteMany({ where: { visitId: visit.id, orderId: null } });
    for (const q of reqs) await tx.leadRequirement.create({ data: { ...reqData(q), workspace: req.ws, clientId: visit.clientId, visitId: visit.id, leadId: lead?.id ?? existingLead?.id ?? null } });
    // The lead title was generated from the requirements ("10 × Mason"): keep it in step when the report is corrected.
    // A title typed by hand on the lead (no longer equal to the generated one) is left alone.
    if (existingLead && reqs.length && existingLead.title === leadTitle(before)) await tx.lead.update({ where: { id: existingLead.id }, data: { title: leadTitle(reqs) } });
  }
  return { visit: updated, lead };
}
/** Lead title generated from its manpower requirements, e.g. "10 × Mason, 5 × Helper". */
const leadTitle = (reqs: { quantity: number; trade: string }[]) => reqs.map((q) => `${q.quantity} × ${q.trade}`).join(', ').slice(0, 190);
async function afterLead(req: any, lead: any, companyName: string) {
  if (!lead) return;
  await audit(req, 'LEAD_CREATED', 'leads', lead.id, `Lead ${lead.code} created for ${companyName}`, { code: lead.code, client: companyName });
  await notifyRoles(['mkt_admin', 'md', 'nitija'], 'CRM', { type: 'LEAD_CREATED', title: `New lead ${lead.code}`, body: `${companyName} – by ${req.user.name}`, link: `/leads/${lead.id}` }, req.user.id);
  emitApp('CRM', 'lead:changed', { id: lead.id });
}

r.get('/', async (req, res) => {
  const q = parse(z.object({ from: optDate(), to: optDate(), userId: optId(), clientId: optId(), status: optStr(20), outcome: optStr(40), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, date: { gte: q.from ? dateOnly(q.from) : undefined, lte: q.to ? dateOnly(q.to) : undefined }, clientId: q.clientId ?? undefined, status: q.status ?? undefined, outcome: q.outcome ?? undefined };
  if (isCrmAdmin(req.user)) { if (q.userId) where.userId = q.userId; } else where.userId = req.user.id;
  if (q.q) where.OR = [{ client: { name: { contains: q.q } } }, { personMet: { contains: q.q } }, { contact: { contains: q.q } }];
  if (req.query.format === 'csv') {
    const all = await prisma.visit.findMany({ where, orderBy: { checkInAt: 'desc' }, take: 20000, include: { client: true, user: { select: { name: true } }, followUps: true } });
    const t = (d: Date | null) => (d ? new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Qatar', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) : '');
    return sendCsv(res, `company-visits-${localDate()}.csv`, [['Visit ID', 'Date', 'Executive', 'Company', 'City', 'Person met', 'Designation', 'Phone', 'Purpose', 'Check-in', 'Check-out', 'Status', 'Outcome', 'Discussion', 'Next follow-up', 'Follow-up remarks'],
      ...all.map((v) => [v.id, iso(v.date), v.user?.name, v.client.name, v.client.city, v.personMet || v.contact, v.personMetDesignation, v.personMetPhone, v.purpose, t(v.checkInAt), t(v.checkOutAt), v.status, v.outcome, v.discussion, qatarStamp(v.followUps.find((f) => f.status === 'PENDING')?.dueAt), v.followUpRemarks])]);
  }
  const [items, total] = await Promise.all([
    prisma.visit.findMany({ where, orderBy: [{ date: 'desc' }, { checkInAt: 'desc' }], skip: p.skip, take: p.take, include: { client: { select: { id: true, name: true, city: true } }, user: { select: { id: true, name: true } }, _count: { select: { documents: true } }, followUps: { where: { status: { in: ['PENDING', 'SNOOZED'] } }, select: { dueAt: true, scheduleType: true } } } }),
    prisma.visit.count({ where }),
  ]);
  res.json(paged(items, total, p));
});
r.get('/current', async (req, res) => res.json(await prisma.visit.findFirst({ where: { workspace: req.ws, userId: req.user.id, status: 'IN_PROGRESS' }, include })));

/** Company-visit check-in: starts the visit clock (separate from office attendance). */
r.post('/check-in', async (req, res) => {
  const x = parse(z.object({ clientId: optId(), company: companyBody.optional(), purpose: optStr(80), lat: optCoord(), lng: optCoord(), location: optStr(190),
    personMet: optStr(120), personMetDesignation: optStr(120), personMetPhone: optStr(40), personMetEmail: optEmail() }), req.body);
  if (!x.clientId && !x.company) throw badRequest('Choose an existing company or enter a new company', { clientId: 'Required' });
  const open = await prisma.visit.findFirst({ where: { workspace: req.ws, userId: req.user.id, status: 'IN_PROGRESS' }, include: { client: true } });
  if (open) throw conflict(`You are still checked in at ${open.client.name}. Check out of that visit first.`, { visitId: open.id });
  const visit = await prisma.$transaction(async (tx) => {
    // Re-check under a lock on the user row: two check-ins sent at the same moment cannot both open a visit.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${req.user.id} FOR UPDATE`;
    const still = await tx.visit.findFirst({ where: { workspace: req.ws, userId: req.user.id, status: 'IN_PROGRESS' }, include: { client: { select: { name: true } } } });
    if (still) throw conflict(`You are still checked in at ${still.client.name}. Check out of that visit first.`, { visitId: still.id });
    let clientId = x.clientId;
    if (!clientId) clientId = (await findOrCreateCompany(tx, req.ws, { ...x.company!, assignedToId: req.user.id }, req.user.id)).id;
    else await activeCompany(tx, req.ws, clientId);
    return tx.visit.create({ data: { workspace: req.ws, clientId: clientId!, userId: req.user.id, salesperson: req.user.name, date: today(), checkInAt: new Date(), status: 'IN_PROGRESS', outcome: '', purpose: x.purpose ?? '', checkInLat: x.lat, checkInLng: x.lng, location: x.location ?? '',
      personMet: x.personMet ?? '', personMetDesignation: x.personMetDesignation ?? '', personMetPhone: x.personMetPhone ?? '', personMetEmail: x.personMetEmail ?? '', contact: (x.personMet ?? '').slice(0, 190) } });
  });
  await audit(req, 'VISIT_CHECK_IN', 'visits', visit.id, `${req.user.name} checked in at company visit #${visit.id}`);
  emitApp('CRM', 'visit:changed', { id: visit.id, userId: req.user.id });
  res.status(201).json(await loadVisit(req, visit.id));
});

/** Company-visit check-out together with the full visit report. */
r.post('/:id/check-out', async (req, res) => {
  const v = await loadVisit(req, intId(req.params.id));
  if (v.status !== 'IN_PROGRESS') throw conflict('This visit is already closed');
  const x = parse(report, req.body);
  const out = await prisma.$transaction(async (tx) => {
    if ((await lockVisit(tx, v.id)) !== 'IN_PROGRESS') throw conflict('This visit is already closed');
    return applyReport(tx, req, v, x, { status: 'COMPLETED', checkOutAt: new Date(), checkOutLat: x.lat, checkOutLng: x.lng });
  });
  await audit(req, 'VISIT_CHECK_OUT', 'visits', v.id, `${v.client.name} – ${x.outcome}`, { client: v.client.name });
  await afterLead(req, out.lead, v.client.name);
  emitApp('CRM', 'visit:changed', { id: v.id, userId: v.userId }); emitApp('CRM', 'followup:changed', {});
  res.json(await loadVisit(req, v.id));
});

/** Record a visit afterwards (forgot to check in): times entered manually; admins may record for an executive. */
r.post('/', async (req, res) => {
  const base = parse(z.object({ clientId: optId(), company: companyBody.optional(), visitDate: reqDate(), checkInTime: time(), checkOutTime: time(), userId: optId() }), req.body);
  const x = parse(report, req.body);
  if (!base.clientId && !base.company) throw badRequest('Choose a company', { clientId: 'Required' });
  if (base.checkOutTime <= base.checkInTime) throw badRequest('Check-out time must be after check-in time', { checkOutTime: 'Must be after check-in' });
  if (base.visitDate > localDate()) throw badRequest('Visit date cannot be in the future', { visitDate: 'Future date' });
  const userId = isCrmAdmin(req.user) && base.userId ? base.userId : req.user.id;
  const who = userId === req.user.id ? req.user : await assertAppUser(userId, 'CRM', 'userId');
  const out = await prisma.$transaction(async (tx) => {
    let clientId = base.clientId;
    if (!clientId) clientId = (await findOrCreateCompany(tx, req.ws, { ...base.company!, assignedToId: userId }, req.user.id)).id;
    else await activeCompany(tx, req.ws, clientId);
    const v = await tx.visit.create({ data: { workspace: req.ws, clientId: clientId!, userId, salesperson: who.name, date: dateOnly(base.visitDate)!, outcome: x.outcome, checkInAt: localToUtc(base.visitDate, base.checkInTime), checkOutAt: localToUtc(base.visitDate, base.checkOutTime), status: 'COMPLETED' } });
    return applyReport(tx, req, v, x);
  });
  const name = (await prisma.client.findUnique({ where: { id: out.visit.clientId } }))!.name;
  await audit(req, 'VISIT_RECORDED', 'visits', out.visit.id, `Visit recorded: ${name} – ${x.outcome}`, { client: name });
  await afterLead(req, out.lead, name);
  emitApp('CRM', 'visit:changed', { id: out.visit.id }); emitApp('CRM', 'followup:changed', {});
  res.status(201).json(await loadVisit(req, out.visit.id));
});

r.get('/:id', async (req, res) => res.json(await loadVisit(req, intId(req.params.id))));
r.put('/:id', async (req, res) => {
  const v = await loadVisit(req, intId(req.params.id));
  if (v.status !== 'COMPLETED') throw conflict('Check out of the visit to complete its report');
  const x = parse(report, req.body);
  const times = parse(z.object({ checkInTime: time().optional(), checkOutTime: time().optional() }), req.body);
  const extra: any = {};
  if (isCrmAdmin(req.user) && times.checkInTime && times.checkOutTime) {
    if (times.checkOutTime <= times.checkInTime) throw badRequest('Check-out time must be after check-in time', { checkOutTime: 'Must be after check-in' });
    const d = iso(v.date); extra.checkInAt = localToUtc(d, times.checkInTime); extra.checkOutAt = localToUtc(d, times.checkOutTime);
  }
  const out = await prisma.$transaction(async (tx) => {
    if ((await lockVisit(tx, v.id)) !== 'COMPLETED') throw conflict('Check out of the visit to complete its report');
    return applyReport(tx, req, v, x, extra, true);
  });
  await audit(req, 'VISIT_UPDATED', 'visits', v.id, `Visit report updated: ${v.client.name}`, { client: v.client.name });
  await afterLead(req, out.lead, v.client.name);
  emitApp('CRM', 'visit:changed', { id: v.id }); emitApp('CRM', 'followup:changed', {});
  res.json(await loadVisit(req, v.id));
});
r.post('/:id/cancel', async (req, res) => {
  const v = await loadVisit(req, intId(req.params.id));
  if (v.status !== 'IN_PROGRESS') throw conflict('Only an open visit can be cancelled');
  const n = await prisma.visit.updateMany({ where: { id: v.id, status: 'IN_PROGRESS' }, data: { status: 'CANCELLED', checkOutAt: new Date(), outcome: 'Cancelled', notes: String(req.body?.reason || 'Cancelled').slice(0, 500) } });
  if (!n.count) throw conflict('Only an open visit can be cancelled'); // checked out / cancelled meanwhile
  await audit(req, 'VISIT_CANCELLED', 'visits', v.id, `Visit #${v.id} at ${v.client.name} cancelled`, { client: v.client.name });
  emitApp('CRM', 'visit:changed', { id: v.id, userId: v.userId });
  res.json({ ok: true });
});
/** Visiting-card images / PDFs for the visit (stored as versioned documents of the visit and its company). */
r.post('/:id/cards', upload.array('files', 6), async (req, res) => {
  const v = await loadVisit(req, intId(req.params.id));
  const files = (req.files as Express.Multer.File[]) || [];
  if (!files.length) throw badRequest('Choose at least one image');
  const created: any[] = [];
  for (const f of files) {
    created.push(await storeWithRecords(f, req.ws, req.user.id, ['image', 'document'], (tx, file) =>
      tx.document.create({ data: { workspace: req.ws, category: 'VISITING_CARD', title: file.originalName, fileId: file.id, visitId: v.id, clientId: v.clientId, uploadedById: req.user.id }, include: { file: true } })));
  }
  await audit(req, 'VISITING_CARD_UPLOADED', 'visits', v.id, `${created.length} visiting card file(s) for ${v.client.name}`, { client: v.client.name });
  emitApp('CRM', 'visit:changed', { id: v.id });
  res.status(201).json(created);
});
export default r;
