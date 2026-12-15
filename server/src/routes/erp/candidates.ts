import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { isErpAdmin, hasFinance } from '../../lib/auth';
import { PROCESS_STEPS, STEP_STATUSES, CANDIDATE_DOC_CATEGORIES, REQUIRED_DOCS } from '../../lib/constants';
import { parse, reqStr, optStr, optEmail, optDate, nullDate, optId, reqInt, defined } from '../../lib/validate';
import { intId, paging, paged, sendCsv, sortOrder, wantsPage } from '../../lib/http';
import { dateOnly, localDate, iso, today, addDaysStr } from '../../lib/dates';
import { notFound, forbidden, badRequest, conflict } from '../../lib/errors';
import { C } from '../../../../src/lib/config';
import { canonicalCountry, candidateKey } from '../../../../src/lib/domain/rules';
import { upload } from '../../services/files';
import { uploadDocumentVersion } from '../../services/documents';
import { createCandidate, syncStage, stageFromProcess, currentStep } from '../../services/process';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';

/** Step 7 — candidates (existing candidates table), the V4 nine-step tracker and versioned documents. */
const r = Router();
const body = z.object({ name: reqStr(160), passport: optStr(30), orderId: reqInt(1), country: reqStr(60), trade: optStr(190), agency: optStr(190), phone: optStr(40), email: optEmail(), nationality: optStr(80), dateOfBirth: optDate(), passportExpiry: optDate(), experience: optStr(160), visaNumber: optStr(60) });

r.get('/', async (req, res) => {
  const q = parse(z.object({ orderId: optId(), clientId: optId(), status: optStr(40), step: optStr(20), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, orderId: q.orderId ?? undefined, clientId: q.clientId ?? undefined, status: q.status ?? undefined, ...(q.step ? { process: { currentStep: q.step } } : {}) };
  if (q.q) where.OR = [{ name: { contains: q.q } }, { code: { contains: q.q } }, { passport: { contains: q.q } }];
  const include = { client: { select: { id: true, name: true } }, order: { select: { id: true, code: true, trade: true } }, process: true, _count: { select: { documents: { where: { isCurrent: true } } } } } as const;
  if (req.query.format === 'csv') {
    const all = await prisma.candidate.findMany({ where, include, orderBy: { createdAt: 'desc' }, take: 20000 });
    return sendCsv(res, `candidates-${localDate()}.csv`, [['Code', 'Name', 'Passport', 'Company', 'Order', 'Trade', 'Country', 'Agency', 'Stage', ...PROCESS_STEPS.map((s) => s.label), 'Current step'],
      ...all.map((c) => [c.code, c.name, c.passport, c.client.name, c.order?.code, c.trade, c.country, c.agency, c.status, ...PROCESS_STEPS.map((s) => { const pr: any = c.process; return pr ? [pr[s.status], iso(pr[s.date])].filter(Boolean).join(' ') : ''; }), c.process?.currentStep])]);
  }
  const orderBy = sortOrder(req.query, { name: (d) => ({ name: d }), code: (d) => ({ id: d }), company: (d) => ({ client: { name: d } }), country: (d) => ({ country: d }), stage: (d) => ({ status: d }), progress: (d) => ({ process: { currentStep: d } }), docs: (d) => ({ documents: { _count: d } }) }, [{ createdAt: 'desc' }, { id: 'desc' }]);
  const [items, total] = await Promise.all([prisma.candidate.findMany({ where, include, orderBy, skip: p.skip, take: p.take }), prisma.candidate.count({ where })]);
  res.json(paged(items, total, p));
});
r.get('/meta', (_req, res) => res.json({ steps: PROCESS_STEPS, stepStatuses: STEP_STATUSES, stages: C.stages, docCategories: CANDIDATE_DOC_CATEGORIES, requiredDocs: REQUIRED_DOCS, countries: C.countries }));
r.post('/', async (req, res) => {
  const x = parse(body, req.body);
  const order = await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws }, include: { client: true } });
  if (!order) throw badRequest('Choose the order', { orderId: 'Required' });
  const c = await prisma.$transaction((tx) => createCandidate(tx, req.ws, req.user.role, req.user.id, { name: x.name, passport: x.passport, clientId: order.clientId, clientName: order.client.name, orderId: order.id, country: x.country, trade: x.trade || order.trade, agency: x.agency || order.agency, phone: x.phone, email: x.email, nationality: x.nationality, dateOfBirth: dateOnly(x.dateOfBirth), passportExpiry: dateOnly(x.passportExpiry), experience: x.experience }));
  await audit(req, 'CANDIDATE_CREATED', 'candidates', c.id, `Candidate ${c.code} ${c.name} added to ${order.code}`, { code: c.code, client: order.client.name });
  emitApp('ERP', 'candidate:changed', { id: c.id });
  res.status(201).json(c);
});
async function load(req: any, id: number) {
  const c = await prisma.candidate.findFirst({ where: { id, workspace: req.ws }, include: {
    client: { select: { id: true, name: true } }, order: { select: { id: true, code: true, trade: true, revenueTrigger: true } }, process: true, travel: true,
    history: { orderBy: { at: 'asc' } }, interviewEntries: { include: { interview: { select: { id: true, type: true, method: true, date: true } } } },
    documents: { orderBy: [{ category: 'asc' }, { version: 'desc' }], include: { file: { select: { id: true, originalName: true, mime: true, size: true } }, verifiedBy: { select: { name: true } } } },
  } });
  if (!c) throw notFound('Candidate not found');
  if (c.order && !hasFinance(req.user)) delete (c.order as any).revenueTrigger; // commercial term – finance only
  const current = c.documents.filter((d) => d.isCurrent);
  return { ...c, missingDocs: REQUIRED_DOCS.filter((k) => !current.some((d) => d.category === k)) };
}
r.get('/:id', async (req, res) => res.json(await load(req, intId(req.params.id))));
r.put('/:id', async (req, res) => {
  const c = await load(req, intId(req.params.id));
  const x = parse(body.partial(), req.body);
  const data: any = defined({ name: x.name, passport: x.passport, trade: x.trade, agency: x.agency, phone: x.phone, email: x.email, nationality: x.nationality, experience: x.experience, visaNumber: x.visaNumber,
    country: x.country ? canonicalCountry(x.country) : undefined, dateOfBirth: x.dateOfBirth === undefined ? undefined : dateOnly(x.dateOfBirth), passportExpiry: x.passportExpiry === undefined ? undefined : dateOnly(x.passportExpiry) });
  if (x.orderId && x.orderId !== c.orderId) {
    const o = await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws } });
    if (!o) throw notFound('Order not found');
    if (o.clientId !== c.clientId) throw conflict('A candidate can only be moved to another order of the same company');
    data.orderId = o.id;
  }
  if (x.name !== undefined || x.passport !== undefined) {
    const dupKey = candidateKey({ passport: x.passport ?? c.passport, name: x.name ?? c.name, client: c.client.name });
    const dup = await prisma.candidate.findUnique({ where: { workspace_dupKey: { workspace: req.ws, dupKey } } });
    if (dup && dup.id !== c.id) throw conflict(`Duplicate of candidate ${dup.code}`, { id: dup.id });
    data.dupKey = dupKey;
  }
  const u = await prisma.candidate.update({ where: { id: c.id }, data });
  await audit(req, 'CANDIDATE_UPDATED', 'candidates', c.id, `Candidate ${c.code} updated`, { code: c.code });
  emitApp('ERP', 'candidate:changed', { id: c.id });
  res.json(u);
});
/** Update the nine-step tracker. The candidate's stage moves forward automatically and never backwards. */
const stepFields: Record<string, any> = {};
for (const s of PROCESS_STEPS) { stepFields[s.date] = nullDate(); stepFields[s.status] = z.enum(STEP_STATUSES as [string, ...string[]]).optional(); }
r.put('/:id/process', async (req, res) => {
  const c = await load(req, intId(req.params.id));
  if (c.status === 'Rejected') throw conflict('This candidate was rejected – the tracker is closed');
  const x: Record<string, any> = parse(z.object({ ...stepFields, visaNo: optStr(60), rpNo: optStr(60) }), req.body);
  const data: any = {};
  for (const [k, v] of Object.entries(x)) if (v !== undefined) data[k] = k.endsWith('Date') ? dateOnly(v as any) : v;
  const out = await prisma.$transaction(async (tx) => {
    // a step can be done only after the worker was selected and accepted the offer (later steps may be done in the order they happen,
    // as in the original system), deployment needs arrival, and a completed step is not reopened by mistake (only the Managing Director may)
    await tx.$queryRaw`SELECT id FROM candidates WHERE id = ${c.id} FOR UPDATE`;
    const before: Record<string, any> = (await tx.candidateProcess.findUnique({ where: { candidateId: c.id } })) ?? {};
    const after: Record<string, any> = { ...before, ...data };
    const errs: Record<string, string> = {};
    PROCESS_STEPS.forEach((s, i) => {
      if (before[s.status] === 'DONE' && after[s.status] !== 'DONE' && req.user.role !== 'md') errs[s.status] = `${s.label} is already completed. Only the Managing Director can reopen a completed step.`;
      const needs = s.key === 'OFFER' ? ['INTERVIEW'] : s.key === 'INTERVIEW' ? [] : s.key === 'DEPLOYED' ? ['INTERVIEW', 'OFFER', 'ARRIVAL'] : ['INTERVIEW', 'OFFER'];
      const open = PROCESS_STEPS.slice(0, i).find((e) => needs.includes(e.key) && after[e.status] !== 'DONE');
      if (after[s.status] === 'DONE' && before[s.status] !== 'DONE' && open) errs[s.status] = `Complete ${open.label} before marking ${s.label} as done.`;
    });
    if (Object.keys(errs).length) throw badRequest(Object.values(errs)[0], errs);
    let p = await tx.candidateProcess.upsert({ where: { candidateId: c.id }, create: { workspace: req.ws, candidateId: c.id, ...data }, update: data });
    p = await tx.candidateProcess.update({ where: { id: p.id }, data: { currentStep: currentStep(p) } });
    const extra: any = {};
    if (x.visaNo !== undefined) extra.visaNumber = x.visaNo;
    if (x.qvcDate !== undefined) extra.qvcDate = dateOnly(x.qvcDate as any);
    if (x.ticketDate !== undefined) extra.flightDate = dateOnly(x.ticketDate as any);
    if (Object.keys(extra).length) await tx.candidate.update({ where: { id: c.id }, data: extra }); // keeps the Next.js visa / ticket screens in step
    const stage = await syncStage(tx, c, stageFromProcess(p), req.user.role, req.user.id, 'Process tracker');
    return { process: p, stage };
  });
  await audit(req, 'PROCESS_UPDATED', 'candidates', c.id, `Process of ${c.code} updated (${out.process.currentStep})`, { code: c.code });
  emitApp('ERP', 'candidate:changed', { id: c.id });
  res.json(out);
});
r.delete('/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete candidates');
  const c = await load(req, intId(req.params.id));
  if (['Arrived', 'Joined', 'Warranty'].includes(c.status)) throw conflict('A deployed candidate cannot be deleted');
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM candidates WHERE id = ${c.id} FOR UPDATE`;
    // Records that would be lost (cascade) or silently unlinked (set null) by a hard delete must be handled first.
    const n = await tx.candidate.findUnique({ where: { id: c.id }, select: { cvIntakeId: true, travel: { select: { id: true } }, _count: { select: {
      documents: true, allocationsV8: true, warranties: true, submissionItems: true, interviewEntries: true } } } });
    const linked = [
      n?._count.documents && `${n._count.documents} document version(s)`, n?._count.allocationsV8 && `${n._count.allocationsV8} finance allocation(s)`,
      n?._count.warranties && `${n._count.warranties} warranty case(s)`, n?._count.submissionItems && `${n._count.submissionItems} CV submission(s)`,
      n?._count.interviewEntries && `${n._count.interviewEntries} interview entr(y/ies)`, n?.travel && 'a travel record',
      // plain-id links the database does not guard: warranty replacements and the CV-intake item it was created from
      (await tx.warrantyCase.count({ where: { replacementCandidateId: c.id } })) && 'a warranty case that names it as the replacement',
      n?.cvIntakeId && 'a CV-intake record it was created from',
    ].filter(Boolean);
    if (linked.length) throw conflict(`Candidate ${c.code} cannot be deleted while it has ${linked.join(', ')}. Remove or move those first.`);
    await tx.candidate.delete({ where: { id: c.id } }); // stage history and process rows cascade
    await audit(req, 'CANDIDATE_DELETED', 'candidates', c.id, `Candidate ${c.code} ${c.name} deleted (stage ${c.status}, order ${c.orderId ?? '—'})`, { code: c.code, tx });
  });
  emitApp('ERP', 'candidate:changed', { id: c.id });
  res.json({ ok: true });
});

// ── documents (versioned: a new upload of a category becomes the current version; older versions are kept) ──
r.post('/:id/documents', upload.single('file'), async (req, res) => {
  const c = await load(req, intId(req.params.id));
  const x = parse(z.object({ category: z.enum(CANDIDATE_DOC_CATEGORIES as [string, ...string[]]), title: optStr(190), expiryDate: optDate(), note: optStr(190) }), req.body);
  if (!req.file) throw badRequest('Choose a file', { file: 'Required' });
  const { doc } = await uploadDocumentVersion(req.ws, req.user.id, { candidateId: c.id }, x.category, req.file, { title: x.title, expiryDate: dateOnly(x.expiryDate), note: x.note });
  await audit(req, 'DOCUMENT_UPLOADED', 'candidates', c.id, `${x.category} v${doc.version} uploaded for ${c.code}`, { code: c.code });
  emitApp('ERP', 'candidate:changed', { id: c.id });
  res.status(201).json(doc);
});
r.put('/:id/documents/:docId', async (req, res) => {
  const c = await load(req, intId(req.params.id));
  const d = c.documents.find((k) => k.id === intId(req.params.docId));
  if (!d) throw notFound('Document not found');
  const x = parse(z.object({ status: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(), expiryDate: nullDate(), note: optStr(190) }), req.body);
  const data: any = defined({ status: x.status, note: x.note, expiryDate: x.expiryDate === undefined ? undefined : dateOnly(x.expiryDate) });
  if (x.status && x.status !== d.status) Object.assign(data, x.status === 'PENDING' ? { verifiedById: null, verifiedAt: null } : { verifiedById: req.user.id, verifiedAt: new Date() });
  const u = await prisma.document.update({ where: { id: d.id }, data });
  await audit(req, 'DOCUMENT_UPDATED', 'candidates', c.id, `${d.category} v${d.version} of ${c.code}: ${x.status ?? 'updated'}`, { code: c.code });
  emitApp('ERP', 'candidate:changed', { id: c.id });
  res.json(u);
});

/** Documents expiring within ?days (default 30) or already expired — passports, visas, medicals, permits. */
export const documents = Router();
documents.get('/expiring', async (req, res) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const docs = await prisma.document.findMany({ where: { workspace: req.ws, isCurrent: true, expiryDate: { not: null, lte: dateOnly(addDaysStr(localDate(), days))! }, candidateId: { not: null } }, orderBy: { expiryDate: 'asc' }, take: 1000, include: { candidate: { select: { id: true, code: true, name: true, status: true } } } });
  const t = today().getTime();
  const passports = await prisma.candidate.findMany({ where: { workspace: req.ws, passportExpiry: { not: null, lte: dateOnly(addDaysStr(localDate(), days))! }, status: { not: 'Rejected' } }, select: { id: true, code: true, name: true, passportExpiry: true, status: true } });
  res.json({ documents: docs.map((d) => ({ ...d, expired: d.expiryDate!.getTime() < t })), passports: passports.map((p) => ({ ...p, expired: p.passportExpiry!.getTime() < t })) });
});
export default r;
