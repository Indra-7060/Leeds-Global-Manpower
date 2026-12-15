import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { parse, reqStr, optStr, optEmail, optDate, optId, reqInt } from '../../lib/validate';
import { intId, paging, paged, sortOrder, wantsPage } from '../../lib/http';
import { dateOnly } from '../../lib/dates';
import { badRequest, notFound, conflict } from '../../lib/errors';
import { upload, storeWithRecords } from '../../services/files';
import { importEmail, splitMbox } from '../../services/emailImport';
import { syncMailbox, mailboxStatus } from '../../services/imap';
import { attachmentText, guessFields } from '../../services/extract';
import { createCandidate } from '../../services/process';
import { uploadDocumentVersion, copyIntakeDocuments } from '../../services/documents';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { logUnexpected } from '../../lib/errorHandler';

/** Step 4 — CV intake (existing cv_intake_items table) with e-mail extraction, and CV submissions to clients. */
const r = Router();
/** The list shows the current CV file only (newest version first); the full history comes from /intake/:id/documents. */
const INTAKE_INCLUDE = {
  documents: { where: { isCurrent: true }, orderBy: { version: 'desc' }, select: { id: true, fileId: true, version: true, category: true } },
  candidates: { select: { id: true, code: true } },
} as const;
r.get('/intake', async (req, res) => {
  const q = parse(z.object({ status: optStr(30), q: optStr(100) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, status: q.status ?? undefined };
  if (q.q) where.OR = [{ filename: { contains: q.q } }, { fullName: { contains: q.q } }, { passportNo: { contains: q.q } }, { emailFrom: { contains: q.q } }];
  const [items, total] = await Promise.all([
    prisma.cvIntakeItem.findMany({ where, orderBy: sortOrder(req.query, { received: (d) => ({ receivedAt: d }), name: (d) => ({ fullName: d }), file: (d) => ({ filename: d }), status: (d) => ({ status: d }), from: (d) => ({ emailFrom: d }) }, [{ receivedAt: 'desc' }, { id: 'desc' }]), skip: p.skip, take: p.take, include: INTAKE_INCLUDE }),
    prisma.cvIntakeItem.count({ where }),
  ]);
  res.json(paged(items, total, p));
});
r.get('/mailbox', async (_req, res) => res.json(await mailboxStatus()));
r.post('/mailbox/sync', async (req, res) => {
  const out = await syncMailbox(req.ws, req.user.id).catch((e) => {
    if (e?.status === 400) throw badRequest(e.message); // our own "not configured" message
    logUnexpected(e, req, 'IMAP sync'); // server details (host, login errors) go to the server log only
    throw badRequest('The mailbox could not be read. Please try again later or ask the administrator to check the mailbox settings.');
  });
  await audit(req, 'CV_MAILBOX_SYNC', 'cv_inbox', null, `Mailbox sync: ${out.created} CV(s) from ${out.messages} message(s)`);
  emitApp('ERP', 'cv:changed', {});
  res.json(out);
});
/** Upload .eml / .mbox files exported from any e-mail program; CV attachments are extracted for review. */
r.post('/intake/email', upload.array('files', 10), async (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  if (!files.length) throw badRequest('Choose .eml or .mbox files');
  const total = { messages: 0, created: 0, duplicates: 0, skipped: 0, errors: [] as string[] };
  for (const f of files) {
    if (!/\.(eml|mbox|mbx)$/i.test(f.originalname)) { total.errors.push(`${f.originalname}: not an .eml/.mbox file`); continue; }
    const msgs = /\.eml$/i.test(f.originalname) ? [f.buffer] : splitMbox(f.buffer);
    for (const m of msgs) {
      const r1 = await importEmail(m, req.ws, req.user.id).catch((e) => ({ created: 0, duplicates: 0, skipped: 0, errors: [`${f.originalname}: ${e.message}`] }));
      total.messages++; total.created += r1.created; total.duplicates += r1.duplicates; total.skipped += r1.skipped; total.errors.push(...r1.errors);
    }
  }
  await audit(req, 'CV_EMAIL_IMPORT', 'cv_inbox', null, `E-mail import: ${total.created} CV(s), ${total.duplicates} duplicate(s)`);
  emitApp('ERP', 'cv:changed', {});
  res.status(201).json(total);
});
/** Direct CV upload (PDF/Word/image) — same review flow. */
r.post('/intake/files', upload.array('files', 10), async (req, res) => {
  const files = (req.files as Express.Multer.File[]) || [];
  if (!files.length) throw badRequest('Choose CV files');
  const created: any[] = [];
  for (const f of files) {
    const item = await storeWithRecords(f, req.ws, req.user.id, ['image', 'document'], async (tx, file) => {
      const g = guessFields(await attachmentText(f.buffer, file.mime), file.originalName);
      const item = await tx.cvIntakeItem.create({ data: { workspace: req.ws, filename: file.originalName, size: file.size, type: file.originalName.split('.').pop()!.slice(0, 10).toLowerCase(), source: String(req.body?.source || 'Direct upload').slice(0, 30), status: 'Needs review', extractedEmail: g.email, extractedPhone: g.phone, fullName: g.fullName, passportNo: g.passportNo, nationality: g.nationality, position: g.position, experience: g.experience, extracted: g, importedById: req.user.id, agency: String(req.body?.agency || '').slice(0, 190) } });
      await tx.document.create({ data: { workspace: req.ws, category: 'CV', title: file.originalName, fileId: file.id, cvIntakeId: item.id, uploadedById: req.user.id } });
      return item;
    });
    created.push(item);
  }
  emitApp('ERP', 'cv:changed', {});
  res.status(201).json(created);
});
/** Manual CV entry – for CVs received on paper, WhatsApp, walk-in etc. No file is required (a file can still be uploaded separately). */
const manualBody = z.object({
  fullName: reqStr(160), passportNo: optStr(30), nationality: optStr(80), position: optStr(120), experience: optStr(160), extractedPhone: optStr(40), extractedEmail: optEmail(),
  agency: optStr(190), country: optStr(60), source: z.enum(['Walk-in', 'WhatsApp', 'Phone', 'Agency', 'Referral', 'Paper CV', 'Other']).optional(), note: optStr(190),
});
r.post('/intake/manual', async (req, res) => {
  const x = parse(manualBody, req.body);
  const passport = (x.passportNo ?? '').toUpperCase().replace(/\s+/g, '');
  if (passport) {
    const cand = await prisma.candidate.findFirst({ where: { workspace: req.ws, passport }, select: { id: true, code: true, name: true } });
    if (cand) throw conflict(`Passport ${passport} already belongs to candidate ${cand.code} ${cand.name}`, { passportNo: `Candidate ${cand.code}`, candidateId: cand.id });
    const cv = await prisma.cvIntakeItem.findFirst({ where: { workspace: req.ws, passportNo: passport, status: { not: 'Ignored' } }, select: { id: true, fullName: true } });
    if (cv) throw conflict(`A CV with passport ${passport} is already in the intake (${cv.fullName || 'no name'})`, { passportNo: 'Already in CV intake', intakeId: cv.id });
  }
  const it = await prisma.cvIntakeItem.create({ data: {
    workspace: req.ws, filename: 'Manual entry (no file)', type: 'manual', source: `Manual – ${x.source ?? 'Other'}`.slice(0, 30), status: 'Reviewed', reviewedAt: new Date(), importedById: req.user.id,
    fullName: x.fullName, passportNo: passport, nationality: x.nationality ?? '', position: x.position ?? '', experience: x.experience ?? '', extractedPhone: x.extractedPhone ?? '', extractedEmail: x.extractedEmail ?? '',
    agency: x.agency ?? '', country: x.country ?? '', note: x.note ?? '',
  }, include: INTAKE_INCLUDE });
  await audit(req, 'CV_MANUAL_ENTRY', 'cv_inbox', it.id, `CV entered manually: ${it.fullName}${passport ? ` (${passport})` : ''}`);
  emitApp('ERP', 'cv:changed', {});
  res.status(201).json(it);
});
const INTAKE_FIELDS: [string, string][] = [['fullName', 'name'], ['passportNo', 'passport'], ['nationality', 'nationality'], ['position', 'position'], ['experience', 'experience'], ['extractedEmail', 'e-mail'], ['extractedPhone', 'phone'], ['status', 'status'], ['note', 'note'], ['agency', 'agency']];
r.put('/intake/:id', async (req, res) => {
  const it = await prisma.cvIntakeItem.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: { candidates: { select: { id: true, code: true } } } });
  if (!it) throw notFound('CV not found');
  const x = parse(z.object({ fullName: optStr(160), passportNo: optStr(30), nationality: optStr(80), position: optStr(120), experience: optStr(160), extractedEmail: optStr(190), extractedPhone: optStr(40), status: z.enum(['Needs review', 'Reviewed', 'Ignored']).optional(), note: optStr(190), agency: optStr(190) }), req.body);
  const { candidates, ...before } = it;
  // Once a candidate exists the CV stays "Candidate created": re-opening it would allow a second candidate from the same CV.
  const done = it.status === 'Candidate created' || candidates.length > 0;
  if (done && x.status !== undefined && x.status !== it.status) throw conflict(`A candidate${candidates[0] ? ` (${candidates[0].code})` : ''} was already created from this CV – its status cannot be changed`, { status: 'Candidate created' });
  const data = { ...(x as any), reviewedAt: new Date() };
  if (x.status !== undefined) { // conditional: a candidate created meanwhile keeps the status
    const n = await prisma.cvIntakeItem.updateMany({ where: { id: it.id, status: { not: 'Candidate created' } }, data });
    if (!n.count) throw conflict('A candidate was already created from this CV – its status cannot be changed', { status: 'Candidate created' });
  } else await prisma.cvIntakeItem.update({ where: { id: it.id }, data });
  const u = await prisma.cvIntakeItem.findUniqueOrThrow({ where: { id: it.id } });
  const show = (v: unknown) => (v == null || v === '' ? '—' : String(v));
  const changes = INTAKE_FIELDS.filter(([k]) => show((before as any)[k]) !== show((u as any)[k])).map(([k, l]) => `${l}: ${show((before as any)[k])} → ${show((u as any)[k])}`).join('; ');
  await audit(req, 'CV_UPDATED', 'cv_inbox', it.id, `CV ${u.fullName || u.filename} updated${changes ? ` – ${changes}` : ' (no changes)'}`);
  emitApp('ERP', 'cv:changed', {});
  res.json(u);
});
/** Every version of the CV file(s) of an intake item, newest first – earlier versions are never deleted. */
r.get('/intake/:id/documents', async (req, res) => {
  const it = await prisma.cvIntakeItem.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, select: { id: true } });
  if (!it) throw notFound('CV not found');
  const docs = await prisma.document.findMany({ where: { cvIntakeId: it.id }, orderBy: [{ category: 'asc' }, { version: 'desc' }],
    select: { id: true, category: true, title: true, version: true, isCurrent: true, status: true, expiryDate: true, note: true, createdAt: true, uploadedById: true, file: { select: { id: true, originalName: true, mime: true, size: true } } } });
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(docs.map((d) => d.uploadedById).filter((v): v is number => v != null))] } }, select: { id: true, name: true } });
  const name = new Map(users.map((u) => [u.id, u.name]));
  res.json(docs.map(({ uploadedById, ...d }) => ({ ...d, uploadedBy: uploadedById ? name.get(uploadedById) ?? null : null })));
});
/**
 * Attach a CV file to an intake item (e.g. a manually entered CV) or replace its file. The new file becomes the current
 * version; the previous file stays in the history. After the candidate is created the CV is managed on the candidate page.
 */
r.post('/intake/:id/file', upload.single('file'), async (req, res) => {
  const it = await prisma.cvIntakeItem.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: { candidates: { select: { id: true, code: true } }, _count: { select: { documents: { where: { category: 'CV' } } } } } });
  if (!it) throw notFound('CV not found');
  if (it.status === 'Candidate created' || it.candidates.length) {
    const c = it.candidates[0];
    throw conflict(`A candidate${c ? ` (${c.code})` : ''} was already created from this CV – upload a new CV version on the candidate page instead`, { candidateId: c?.id });
  }
  if (!req.file) throw badRequest('Choose a file', { file: 'Required' });
  const replacing = it._count.documents > 0;
  const { doc } = await uploadDocumentVersion(req.ws, req.user.id, { cvIntakeId: it.id }, 'CV', req.file, {}, async (tx, _d, file) => {
    await tx.cvIntakeItem.update({ where: { id: it.id }, data: { filename: file.originalName, size: file.size, type: file.originalName.split('.').pop()!.slice(0, 10).toLowerCase() } });
  });
  await audit(req, replacing ? 'CV_FILE_REPLACED' : 'CV_FILE_ATTACHED', 'cv_inbox', it.id,
    `CV file ${replacing ? `replaced (version ${doc.version})` : 'attached'} for ${it.fullName || it.filename}: ${doc.title}`);
  emitApp('ERP', 'cv:changed', {});
  res.status(201).json(await prisma.cvIntakeItem.findUnique({ where: { id: it.id }, include: INTAKE_INCLUDE }));
});
/** Reviewed CV → candidate for an order (company comes from the order). Duplicate passport/name is refused. */
r.post('/intake/:id/candidate', async (req, res) => {
  const it = await prisma.cvIntakeItem.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!it) throw notFound('CV not found');
  if (it.status === 'Candidate created') throw conflict('A candidate was already created from this CV');
  const x = parse(z.object({ orderId: reqInt(1), name: reqStr(160), passport: optStr(30), country: reqStr(60), trade: optStr(190), agency: optStr(190), phone: optStr(40), email: optEmail(), nationality: optStr(80), dateOfBirth: optDate(), passportExpiry: optDate(), experience: optStr(160) }), req.body);
  const order = await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws }, include: { client: true } });
  if (!order) throw notFound('Order not found');
  const c = await prisma.$transaction(async (tx) => {
    // Claim the CV first: of two requests sent at the same moment only one creates a candidate.
    const claimed = await tx.cvIntakeItem.updateMany({ where: { id: it.id, status: { not: 'Candidate created' } }, data: { status: 'Candidate created', reviewedAt: new Date() } });
    if (!claimed.count) throw conflict('A candidate was already created from this CV');
    const c = await createCandidate(tx, req.ws, req.user.role, req.user.id, { name: x.name, passport: x.passport, clientId: order.clientId, clientName: order.client.name, orderId: order.id, country: x.country, trade: x.trade || order.trade, agency: x.agency || it.agency, phone: x.phone, email: x.email, nationality: x.nationality, dateOfBirth: dateOnly(x.dateOfBirth), passportExpiry: dateOnly(x.passportExpiry), experience: x.experience, cvIntakeId: it.id });
    await copyIntakeDocuments(tx, req.ws, it.id, c.id); // all versions, with status / expiry / history kept
    await tx.cvIntakeItem.update({ where: { id: it.id }, data: { status: 'Candidate created', client: order.client.name, country: x.country, reviewedAt: new Date() } });
    return c;
  });
  await audit(req, 'CANDIDATE_FROM_CV', 'candidates', c.id, `Candidate ${c.code} ${c.name} created from CV for ${order.code}`, { code: c.code, client: order.client.name });
  emitApp('ERP', 'candidate:changed', { id: c.id }); emitApp('ERP', 'cv:changed', {});
  res.status(201).json(c);
});

// CV submissions to the client (a batch of candidates for one order) with the client's decision per candidate.
r.get('/submissions', async (req, res) => {
  const q = parse(z.object({ orderId: optId(), q: optStr(100), status: optStr(20) }), req.query);
  const where: any = { workspace: req.ws, orderId: q.orderId ?? undefined, status: q.status ?? undefined };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { client: { name: { contains: q.q } } }, { order: { code: { contains: q.q } } }, { order: { trade: { contains: q.q } } }, { items: { some: { candidate: { OR: [{ name: { contains: q.q } }, { code: { contains: q.q } }] } } } }];
  const orderBy = sortOrder(req.query, { code: (d) => ({ id: d }), date: (d) => ({ submittedAt: d }), company: (d) => ({ client: { name: d } }), order: (d) => ({ order: { code: d } }), status: (d) => ({ status: d }), candidates: (d) => ({ items: { _count: d } }) }, [{ submittedAt: 'desc' }, { id: 'desc' }]);
  const subInclude = { order: { select: { id: true, code: true, trade: true } }, client: { select: { name: true } }, items: { include: { candidate: { select: { id: true, code: true, name: true, status: true } } } } } as const;
  if (wantsPage(req.query)) {
    const p = paging(req.query);
    const [items, total] = await Promise.all([prisma.cvSubmission.findMany({ where, orderBy, skip: p.skip, take: p.take, include: subInclude }), prisma.cvSubmission.count({ where })]);
    return res.json(paged(items, total, p));
  }
  res.json(await prisma.cvSubmission.findMany({ where, orderBy, take: 300, include: { order: { select: { id: true, code: true, trade: true } }, client: { select: { name: true } }, items: { include: { candidate: { select: { id: true, code: true, name: true, status: true } } } } } }));
});
r.post('/submissions', async (req, res) => {
  const x = parse(z.object({ orderId: reqInt(1), candidateIds: z.array(z.coerce.number().int().min(1)).min(1, 'Choose candidates').max(500), method: optStr(20), notes: optStr(2000), submittedAt: optDate() }), req.body);
  const order = await prisma.order.findFirst({ where: { id: x.orderId, workspace: req.ws } });
  if (!order) throw notFound('Order not found');
  const cands = await prisma.candidate.findMany({ where: { id: { in: x.candidateIds }, workspace: req.ws, orderId: order.id } });
  if (cands.length !== new Set(x.candidateIds).size) throw badRequest('All candidates must belong to this order');
  const s = await prisma.$transaction(async (tx) => {
    // a CV already with the client (no decision yet, or shortlisted) is not sent again for the same order
    await tx.$queryRaw`SELECT id FROM orders WHERE id = ${order.id} FOR UPDATE`;
    const already = await tx.cvSubmissionItem.findMany({ where: { candidateId: { in: cands.map((c) => c.id) }, decision: { in: ['PENDING', 'SHORTLISTED'] }, submission: { orderId: order.id } }, include: { candidate: { select: { code: true, name: true } }, submission: { select: { code: true } } } });
    if (already.length) throw conflict(`Already submitted to the client: ${already.map((i) => `${i.candidate.name} (${i.candidate.code}, ${i.submission.code})`).join(', ')}.`, { candidateIds: 'Already submitted' });
    const code = await nextCode(tx, req.ws, 'cvsubmission', 'CS', (c) => tx.cvSubmission.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    const s = await tx.cvSubmission.create({ data: { workspace: req.ws, code, orderId: order.id, clientId: order.clientId, method: x.method || 'Email', notes: x.notes ?? '', submittedAt: x.submittedAt ? dateOnly(x.submittedAt)! : new Date(), createdById: req.user.id } });
    for (const c of cands) {
      await tx.cvSubmissionItem.create({ data: { submissionId: s.id, candidateId: c.id } });
      if (c.status === 'CV Submitted') { await tx.candidate.update({ where: { id: c.id }, data: { status: 'Client Review' } }); await tx.candidateStage.create({ data: { candidateId: c.id, stage: 'Client Review', byRole: req.user.role.slice(0, 20), userId: req.user.id, detail: `CV sent in ${code}` } }); }
    }
    return s;
  });
  await audit(req, 'CV_SUBMITTED', 'orders', order.id, `${cands.length} CV(s) submitted to client for ${order.code} (${s.code})`, { code: order.code });
  emitApp('ERP', 'candidate:changed', {});
  res.status(201).json(s);
});
r.put('/submissions/:id/items/:itemId', async (req, res) => {
  const s = await prisma.cvSubmission.findFirst({ where: { id: intId(req.params.id), workspace: req.ws } });
  if (!s) throw notFound('Submission not found');
  const x = parse(z.object({ decision: z.enum(['PENDING', 'SHORTLISTED', 'REJECTED']), note: optStr(190) }), req.body);
  const it = await prisma.cvSubmissionItem.findFirst({ where: { id: intId(req.params.itemId), submissionId: s.id }, include: { candidate: true } });
  if (!it) throw notFound('Item not found');
  if (it.decision === 'REJECTED' && x.decision !== 'REJECTED') throw conflict('The client rejected this CV and the candidate was marked Rejected. The decision cannot be changed.');
  await prisma.$transaction(async (tx) => {
    await tx.cvSubmissionItem.update({ where: { id: it.id }, data: { decision: x.decision, note: x.note ?? '' } });
    await tx.cvSubmission.update({ where: { id: s.id }, data: { status: 'FEEDBACK' } });
    // Client rejection at CV stage uses the existing reject rule (only from CV Submitted / Client Review / Interview).
    if (x.decision === 'REJECTED' && ['CV Submitted', 'Client Review', 'Interview'].includes(it.candidate.status)) {
      await tx.candidate.update({ where: { id: it.candidateId }, data: { status: 'Rejected' } });
      await tx.candidateStage.create({ data: { candidateId: it.candidateId, stage: 'Rejected', byRole: req.user.role.slice(0, 20), userId: req.user.id, detail: `Rejected by client at CV stage (${s.code})` } });
    }
  });
  if (x.decision !== it.decision)
    await audit(req, 'CV_CLIENT_DECISION', 'candidates', it.candidateId, `Client decision on ${it.candidate.code}'s CV (${s.code}): ${it.decision} → ${x.decision}${x.note ? ` – ${x.note}` : ''}`, { code: it.candidate.code });
  emitApp('ERP', 'candidate:changed', { id: it.candidateId });
  res.json({ ok: true });
});
export default r;
