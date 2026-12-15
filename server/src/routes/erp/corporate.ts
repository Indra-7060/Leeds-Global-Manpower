import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../db';
import { hasFinance, isErpAdmin, requirePerm } from '../../lib/auth';
import { moduleClosed } from '../../lib/moduleAccess';
import { parse, reqStr, optStr, optEmail, optNum, nullDate, reqDate, optId } from '../../lib/validate';
import { intId, paging, paged, sendCsv, norm } from '../../lib/http';
import { dateOnly, localDate, iso, monthRange } from '../../lib/dates';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors';
import { C } from '../../../../src/lib/config';
import * as V from '../../../../src/lib/domain/v8';
import { canonicalCountry } from '../../../../src/lib/domain/rules';
import { nextCode } from '../../services/numbering';
import { audit } from '../../services/audit';
import { emitApp } from '../../services/sockets';
import { upload } from '../../services/files';
import { uploadDocumentVersion } from '../../services/documents';
import { archiveFilter, archivedByName, assertActiveCompany } from '../../services/archive';
import { FEE_STATUSES, OVERDUE_STATUSES, PLACEMENT_DOC_CATEGORIES, feeSummary, history, jobCategories, lockFee, n, paidOf } from '../../services/corporate';

/**
 * 6 · Corporate placements (Next.js /corporate, /corporate/candidates, /corporate/fees; src/lib/repo/mutations-v8.ts).
 * Company (Client segment Corporate/Both) → vacancy → candidate placement → placement fee → receipts.
 * Fees and receipts are finance-only (erp.finance) and are stripped from every response for other users.
 * Receipts are never deleted or cancelled here (client decision A2 pending; receivable_payments has no cancel trail).
 */
const r = Router();
const enumOf = (list: readonly (string | number)[]) => z.enum(list.map(String) as [string, ...string[]]);
// fee data also needs "Placement Fees" open for md / nitija / staff (G6 of the 2026-12-11 review)
const fin = (req: Request) => hasFinance(req.user) && !moduleClosed(req, 'corporate_fees');
const changed = (what: 'vacancy' | 'placement' | 'fee', id: number) => emitApp('ERP', `corporate:${what}:changed`, { id });
const fields = (m: string, f: Record<string, string>) => badRequest(m, f);
const CORPORATE = ['Corporate', 'Both'];

r.get('/meta', async (req, res) => {
  res.json({
    vacancySources: C.v8.vacancySources, vacancyStatuses: C.v8.vacancyStatuses, placementStages: C.v8.placementStages, placementSources: C.v8.placementSources,
    jobCategories: await jobCategories(req.ws), countries: C.countries, docCategories: PLACEMENT_DOC_CATEGORIES, clientStages: C.clientStages,
    ...(fin(req) ? { feeBasis: C.v8.feeBasis, feeDueMonths: C.v8.feeDueMonths, accounts: C.financeAccounts, feeStatuses: FEE_STATUSES } : {}),
  });
});

// ───────────── corporate companies (Client segment Corporate / Both) ─────────────
// The blue-collar /companies screens hide segment "Corporate" (C4 pending), so corporate companies are listed and added here.
const companyBody = z.object({ name: reqStr(190), sector: optStr(120), industry: optStr(120), address: optStr(190), city: optStr(100), country: optStr(80), phone: optStr(40), email: optEmail(), website: optStr(190), crNo: optStr(60), notes: optStr(5000), stage: z.enum(['Active', 'Prospect']).optional() });
r.get('/companies', async (req, res) => {
  const q = parse(z.object({ q: optStr(100), archived: optStr(1), stage: optStr(20) }), req.query);
  const p = paging(req.query);
  const where: any = { workspace: req.ws, segment: { in: CORPORATE }, ...archiveFilter(q.archived), ...(q.stage ? { stage: q.stage } : {}) };
  if (q.q) where.OR = [{ name: { contains: q.q } }, { sector: { contains: q.q } }, { city: { contains: q.q } }];
  const select = { id: true, name: true, sector: true, industry: true, city: true, phone: true, email: true, stage: true, segment: true, nextAction: true, archivedAt: true, archiveReason: true,
    _count: { select: { vacancies: true } } } as const;
  const [items, total] = await Promise.all([prisma.client.findMany({ where, select, orderBy: { name: 'asc' }, skip: p.skip, take: p.take }), prisma.client.count({ where })]);
  const open = items.length ? await prisma.corporateVacancy.groupBy({ by: ['clientId'], where: { workspace: req.ws, clientId: { in: items.map((c) => c.id) }, status: 'Open', archivedAt: null }, _count: { _all: true } }) : [];
  res.json(paged(items.map((c) => ({ ...c, openVacancies: open.find((o) => o.clientId === c.id)?._count._all ?? 0 })), total, p));
});
r.get('/companies/lookup', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 100);
  res.json(await prisma.client.findMany({ where: { workspace: req.ws, segment: { in: CORPORATE }, archivedAt: null, ...(q ? { name: { contains: q } } : {}) }, select: { id: true, name: true, segment: true }, orderBy: { name: 'asc' }, take: 30 }));
});
/** Same name / duplicate rules as POST /companies (Express); the division is Corporate. */
r.post('/companies', async (req, res) => {
  const x = parse(companyBody, req.body);
  const nameKey = norm(x.name);
  const dup = await prisma.client.findUnique({ where: { workspace_nameKey: { workspace: req.ws, nameKey } } });
  if (dup) throw conflict(`A company named “${dup.name}” already exists${dup.archivedAt ? ' (archived – an administrator can restore it)' : ''}`, { id: dup.id, segment: dup.segment });
  const c = await prisma.client.create({ data: { workspace: req.ws, name: x.name, nameKey, sector: x.sector || x.industry || '', industry: x.industry || x.sector || '', address: x.address ?? '', city: x.city ?? '', country: x.country || 'Qatar', phone: x.phone ?? '', email: x.email ?? '', website: x.website ?? '', crNo: x.crNo ?? '', notes: x.notes ?? null, stage: x.stage ?? 'Active', segment: 'Corporate', source: 'Direct', isRecruitmentClient: true, createdById: req.user.id } });
  await audit(req, 'COMPANY_CREATED', 'clients', c.id, `Corporate company ${c.name} added from Recruitment ERP`, { client: c.name });
  emitApp('ERP', 'company:changed', { id: c.id });
  res.status(201).json(c);
});

// ───────────── vacancies (Next.js saveVacancy) ─────────────
const vacancyBody = z.object({
  clientId: z.coerce.number({ message: 'Company is required.' }).int().min(1, 'Company is required.'),
  title: reqStr(200), category: optStr(60),
  quantity: z.coerce.number({ message: 'Number of vacancies must be a number.' }).int('Number of vacancies must be a whole number.').min(1, 'Number of vacancies must be at least 1.'),
  source: enumOf(C.v8.vacancySources).default('Local Qatar'), status: enumOf(C.v8.vacancyStatuses).default('Open'), notes: optStr(200),
});
const VAC_KEYS = ['clientId', 'title', 'category', 'quantity', 'source', 'status', 'notes'] as const;
async function corporateCompany(req: Request, clientId: number, isNew: boolean) {
  const c = await prisma.client.findFirst({ where: { id: clientId, workspace: req.ws } });
  if (!c) throw fields('Company not found — add it with “+ New Company” first.', { clientId: 'Company not found — add it with “+ New Company” first.' });
  if (c.segment === 'Blue-Collar') { const m = 'This company is a Blue-Collar client. Set its division to “Corporate” or “Both” before opening a corporate vacancy.'; throw fields(m, { clientId: m }); }
  if (isNew) assertActiveCompany(c);
  return c;
}
async function loadVacancy(req: Request) {
  const v = await prisma.corporateVacancy.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: { client: { select: { id: true, name: true, segment: true } } } });
  if (!v) throw notFound('Vacancy not found');
  return v;
}
const assertActiveVacancy = (v: { archivedAt: Date | null; code: string }) => { if (v.archivedAt) throw conflict(`Vacancy ${v.code} is archived. An administrator must restore it first.`); };
const vacancyQuery = z.object({ q: optStr(100), status: optStr(20), source: optStr(20), clientId: optId(), archived: optStr(1) });
r.get('/vacancies', async (req, res) => {
  const q = parse(vacancyQuery, req.query);
  const where: any = { workspace: req.ws, ...archiveFilter(q.archived) };
  if (q.status) where.status = q.status;
  if (q.source) where.source = q.source;
  if (q.clientId) where.clientId = q.clientId;
  if (q.q) where.OR = [{ code: { contains: q.q } }, { title: { contains: q.q } }, { category: { contains: q.q } }, { client: { name: { contains: q.q } } }];
  const include = { client: { select: { id: true, name: true, segment: true } }, placements: { select: { stage: true } } } as const;
  const shape = ({ placements, ...v }: any) => ({ ...v, candidates: placements.length, joined: placements.filter((p: any) => p.stage === 'Joined').length });
  if (req.query.format === 'csv') { // Next.js report "Corporate Vacancies"
    const all = (await prisma.corporateVacancy.findMany({ where, include, orderBy: { code: 'asc' }, take: 20000 })).map(shape);
    return sendCsv(res, `corporate-vacancies-${localDate()}.csv`, [['Vacancy', 'Company', 'Job title', 'Category', 'Positions', 'Source', 'Status', 'Candidates', 'Joined'], ...all.map((v) => [v.code, v.client.name, v.title, v.category, v.quantity, v.source, v.status, v.candidates, v.joined])]);
  }
  const p = paging(req.query);
  const vSort: Record<string, any> = { oldest: { createdAt: 'asc' }, code: { code: 'asc' }, company: [{ client: { name: 'asc' } }, { code: 'asc' }] };
  const [items, total] = await Promise.all([prisma.corporateVacancy.findMany({ where, include, orderBy: vSort[String(req.query.sort)] ?? { createdAt: 'desc' }, skip: p.skip, take: p.take }), prisma.corporateVacancy.count({ where })]);
  res.json(paged(items.map(shape), total, p));
});
r.get('/vacancies/lookup', async (req, res) => {
  const q = String(req.query.q || '').slice(0, 100);
  const where: any = { workspace: req.ws, archivedAt: null };
  if (q) where.OR = [{ code: { contains: q } }, { title: { contains: q } }, { client: { name: { contains: q } } }];
  res.json(await prisma.corporateVacancy.findMany({ where, select: { id: true, code: true, title: true, status: true, quantity: true, client: { select: { id: true, name: true } } }, orderBy: { code: 'asc' }, take: 30 }));
});
r.post('/vacancies', async (req, res) => {
  const x = parse(vacancyBody, req.body);
  const client = await corporateCompany(req, x.clientId, true);
  const v = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, req.ws, 'vacancy', 'VC', (c) => tx.corporateVacancy.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    const row = await tx.corporateVacancy.create({ data: { workspace: req.ws, code, clientId: client.id, title: x.title, category: x.category ?? '', quantity: x.quantity, source: x.source, status: x.status, notes: x.notes ?? '', updatedAt: new Date() } });
    await audit(req, 'VACANCY_CREATED', 'vacancies', row.id, `Vacancy ${code} (${x.title} × ${x.quantity}) opened`, { code, client: client.name, tx });
    return row;
  });
  changed('vacancy', v.id);
  res.status(201).json(v);
});
r.get('/vacancies/:id', async (req, res) => {
  const v = await loadVacancy(req);
  const f = fin(req);
  const placements: any[] = await prisma.corporatePlacement.findMany({ where: { vacancyId: v.id }, orderBy: { code: 'asc' }, ...(f ? { include: { fee: { include: { payments: { select: { direction: true, amount: true } } } } } } : {}) });
  res.json({
    ...v, archivedBy: await archivedByName(v),
    placements: placements.map(({ fee, ...p }) => ({ ...p, ...(f ? { feeStatus: fee ? feeSummary(fee, p.joiningDate).status : null } : {}) })),
    summary: { candidates: placements.length, joined: placements.filter((p) => p.stage === 'Joined').length, active: placements.filter((p) => !p.archivedAt && !['Cancelled', 'Replaced'].includes(p.stage)).length },
  });
});
r.put('/vacancies/:id', async (req, res) => {
  const v = await loadVacancy(req);
  assertActiveVacancy(v);
  const body = req.body ?? {};
  const merged: any = { clientId: v.clientId, title: v.title, category: v.category, quantity: v.quantity, source: v.source, status: v.status, notes: v.notes };
  for (const k of VAC_KEYS) if (k in body) merged[k] = body[k];
  const x = parse(vacancyBody, merged);
  const client = await corporateCompany(req, x.clientId, x.clientId !== v.clientId);
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.corporateVacancy.update({ where: { id: v.id }, data: { clientId: client.id, title: x.title, category: x.category ?? '', quantity: x.quantity, source: x.source, status: x.status, notes: x.notes ?? '', updatedAt: new Date() } });
    const what = [x.status !== v.status && `status ${v.status} → ${x.status}`, client.id !== v.clientId && `company ${v.client.name} → ${client.name}`].filter(Boolean).join(', ');
    await audit(req, 'VACANCY_UPDATED', 'vacancies', v.id, `Vacancy ${v.code} updated${what ? ` (${what})` : ''}`, { code: v.code, client: client.name, tx });
    return row;
  });
  changed('vacancy', v.id);
  res.json(u);
});
/** Status only (Open / Filled / Closed). */
r.put('/vacancies/:id/status', async (req, res) => {
  const v = await loadVacancy(req);
  assertActiveVacancy(v);
  const { status } = parse(z.object({ status: enumOf(C.v8.vacancyStatuses) }), req.body);
  if (status === v.status) return res.json(v);
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.corporateVacancy.update({ where: { id: v.id }, data: { status, updatedAt: new Date() } });
    await audit(req, 'VACANCY_STATUS', 'vacancies', v.id, `Vacancy ${v.code} status ${v.status} → ${status}`, { code: v.code, client: v.client.name, tx });
    return row;
  });
  changed('vacancy', v.id);
  res.json(u);
});
r.post('/vacancies/:id/archive', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can archive a vacancy');
  const v = await loadVacancy(req);
  if (v.archivedAt) throw conflict('This vacancy is already archived');
  const { reason } = parse(z.object({ reason: reqStr(190) }), req.body);
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.corporateVacancy.update({ where: { id: v.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason, updatedAt: new Date() } });
    await audit(req, 'VACANCY_ARCHIVED', 'vacancies', v.id, `Vacancy ${v.code} archived: ${reason}`, { code: v.code, client: v.client.name, tx });
    return row;
  });
  changed('vacancy', v.id);
  res.json(u);
});
r.post('/vacancies/:id/restore', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can restore a vacancy');
  const v = await loadVacancy(req);
  if (!v.archivedAt) throw conflict('This vacancy is not archived');
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.corporateVacancy.update({ where: { id: v.id }, data: { archivedAt: null, archivedById: null, archiveReason: null, updatedAt: new Date() } });
    await audit(req, 'VACANCY_RESTORED', 'vacancies', v.id, `Vacancy ${v.code} restored from the archive (was archived: ${v.archiveReason ?? ''})`, { code: v.code, client: v.client.name, tx });
    return row;
  });
  changed('vacancy', v.id);
  res.json(u);
});
r.delete('/vacancies/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete vacancies');
  const v = await loadVacancy(req);
  const count = await prisma.corporatePlacement.count({ where: { vacancyId: v.id } });
  if (count) throw conflict(`Vacancy ${v.code} has ${count} candidate placement(s) – close or archive it instead`, { placements: count });
  await prisma.$transaction(async (tx) => {
    await tx.corporateVacancy.delete({ where: { id: v.id } });
    await audit(req, 'VACANCY_DELETED', 'vacancies', v.id, `Vacancy ${v.code} (${v.title}) deleted`, { code: v.code, client: v.client.name, tx });
  });
  changed('vacancy', v.id);
  res.json({ ok: true });
});
r.get('/vacancies/:id/history', async (req, res) => {
  const v = await loadVacancy(req);
  res.json(await history(req.ws, 'vacancies', v.id, v.code, fin(req)));
});

// ───────────── placements (Next.js savePlacement) ─────────────
const placementBody = z.object({
  vacancyId: z.coerce.number({ message: 'Vacancy is required.' }).int().min(1, 'Vacancy is required.'),
  candidateName: reqStr(200), source: enumOf(C.v8.placementSources).default('Local Qatar'), country: optStr(60),
  stage: enumOf(C.v8.placementStages).default('Shortlisted'), offerDate: nullDate(), joiningDate: nullDate(), notes: optStr(200),
});
const PL_KEYS = ['vacancyId', 'candidateName', 'source', 'country', 'stage', 'offerDate', 'joiningDate', 'notes'] as const;
/** Next.js savePlacement: stage "Joined" ⇔ confirmed joining date (same wording). */
/** Receipts need a confirmed joining (Next.js savePlacementPayment): once money was received, the joining date stays. Locks the fee row. */
async function keepJoiningWhenPaid(tx: any, placementId: number, hadJoining: boolean, joining: string | null | undefined) {
  if (!hadJoining || joining) return;
  const fee = await tx.placementFee.findUnique({ where: { placementId }, select: { id: true } });
  if (!fee) return;
  await lockFee(tx, fee.id);
  const received = paidOf(await tx.receivablePayment.findMany({ where: { placementFeeId: fee.id }, select: { direction: true, amount: true } }));
  if (received > 0) throw conflict(`QAR ${received} has already been received on this placement's fee, so its confirmed joining date cannot be removed.`);
}
function joiningRule(stage: string, joiningDate: string | null | undefined) {
  if (stage === 'Joined' && !joiningDate) throw fields('Stage “Joined” needs the confirmed joining date.', { joiningDate: 'Stage “Joined” needs the confirmed joining date.' });
  if (joiningDate && stage !== 'Joined') throw fields('A confirmed joining date means the stage must be “Joined”.', { stage: 'A confirmed joining date means the stage must be “Joined”.' });
}
async function loadPlacement(req: Request) {
  const p = await prisma.corporatePlacement.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: { vacancy: { include: { client: { select: { id: true, name: true } } } } } });
  if (!p) throw notFound('Placement not found');
  return p;
}
const assertActivePlacement = (p: { archivedAt: Date | null; code: string }) => { if (p.archivedAt) throw conflict(`Placement ${p.code} is archived. An administrator must restore it first.`); };
async function vacancyFor(req: Request, id: number, isNew: boolean) {
  const v = await prisma.corporateVacancy.findFirst({ where: { id, workspace: req.ws }, include: { client: { select: { id: true, name: true } } } });
  if (!v) throw fields('Vacancy not found.', { vacancyId: 'Vacancy not found.' });
  if (isNew) assertActiveVacancy(v);
  return v;
}
const placementData = (x: z.infer<typeof placementBody>) => ({ candidateName: x.candidateName, source: x.source, country: x.country ? canonicalCountry(x.country) : '', stage: x.stage, offerDate: dateOnly(x.offerDate), joiningDate: dateOnly(x.joiningDate), notes: x.notes ?? '' });
const placementQuery = z.object({ q: optStr(100), stage: optStr(20), source: optStr(20), vacancyId: optId(), clientId: optId(), archived: optStr(1) });
r.get('/placements', async (req, res) => {
  const q = parse(placementQuery, req.query);
  const where: any = { workspace: req.ws, ...archiveFilter(q.archived) };
  if (q.stage) where.stage = q.stage;
  if (q.source) where.source = q.source;
  if (q.vacancyId) where.vacancyId = q.vacancyId;
  if (q.clientId) where.vacancy = { clientId: q.clientId };
  if (q.q) where.OR = [{ code: { contains: q.q } }, { candidateName: { contains: q.q } }, { country: { contains: q.q } }, { vacancy: { title: { contains: q.q } } }, { vacancy: { code: { contains: q.q } } }, { vacancy: { client: { name: { contains: q.q } } } }];
  const f = fin(req);
  const include: any = { vacancy: { select: { id: true, code: true, title: true, client: { select: { id: true, name: true } } } }, ...(f ? { fee: { include: { payments: { select: { direction: true, amount: true } } } } } : {}) };
  const shape = ({ fee, ...p }: any) => ({ ...p, ...(f ? { feeStatus: fee ? feeSummary(fee, p.joiningDate).status : null } : {}) });
  if (req.query.format === 'csv') { // Next.js report "Corporate Placements"
    const all: any[] = await prisma.corporatePlacement.findMany({ where, include, orderBy: { code: 'asc' }, take: 20000 });
    return sendCsv(res, `corporate-placements-${localDate()}.csv`, [['Placement', 'Company', 'Vacancy', 'Candidate', 'Source', 'Country', 'Stage', 'Offer date', 'Confirmed joining'],
      ...all.map((p) => [p.code, p.vacancy.client.name, `${p.vacancy.code} ${p.vacancy.title}`, p.candidateName, p.source, p.country, p.stage, iso(p.offerDate), iso(p.joiningDate)])]);
  }
  const p = paging(req.query);
  const pSort: Record<string, any> = { oldest: { createdAt: 'asc' }, code: { code: 'asc' }, candidate: { candidateName: 'asc' }, joining: [{ joiningDate: 'desc' }, { code: 'asc' }] };
  const [items, total] = await Promise.all([prisma.corporatePlacement.findMany({ where, include, orderBy: pSort[String(req.query.sort)] ?? { createdAt: 'desc' }, skip: p.skip, take: p.take }), prisma.corporatePlacement.count({ where })]);
  res.json(paged(items.map(shape), total, p));
});
r.post('/placements', async (req, res) => {
  const x = parse(placementBody, req.body);
  joiningRule(x.stage, x.joiningDate);
  const vac = await vacancyFor(req, x.vacancyId, true);
  const pl = await prisma.$transaction(async (tx) => {
    const code = await nextCode(tx, req.ws, 'placement', 'PL', (c) => tx.corporatePlacement.findUnique({ where: { workspace_code: { workspace: req.ws, code: c } } }));
    const row = await tx.corporatePlacement.create({ data: { workspace: req.ws, code, vacancyId: vac.id, ...placementData(x), updatedAt: new Date() } });
    await audit(req, 'PLACEMENT_CREATED', 'placements', row.id, `Candidate ${x.candidateName} added to ${vac.code} as ${code}`, { code, client: vac.client.name, tx });
    return row;
  });
  changed('placement', pl.id); changed('vacancy', vac.id);
  res.status(201).json(pl);
});
r.get('/placements/:id', async (req, res) => {
  const p = await loadPlacement(req);
  const [documents, fee] = await Promise.all([
    prisma.document.findMany({ where: { placementId: p.id }, orderBy: [{ category: 'asc' }, { version: 'desc' }], include: { file: { select: { id: true, originalName: true, mime: true, size: true } } } }),
    prisma.placementFee.findUnique({ where: { placementId: p.id }, include: { payments: { orderBy: [{ date: 'asc' }, { id: 'asc' }] } } }),
  ]);
  const out: any = { ...p, archivedBy: await archivedByName(p), documents, hasFee: !!fee };
  if (fin(req)) out.fee = fee ? { ...fee, summary: feeSummary(fee, p.joiningDate) } : null;
  res.json(out);
});
r.put('/placements/:id', async (req, res) => {
  const p = await loadPlacement(req);
  assertActivePlacement(p);
  const body = req.body ?? {};
  const merged: any = { vacancyId: p.vacancyId, candidateName: p.candidateName, source: p.source, country: p.country, stage: p.stage, offerDate: iso(p.offerDate) || null, joiningDate: iso(p.joiningDate) || null, notes: p.notes };
  for (const k of PL_KEYS) if (k in body) merged[k] = body[k];
  const x = parse(placementBody, merged);
  joiningRule(x.stage, x.joiningDate);
  const vac = await vacancyFor(req, x.vacancyId, x.vacancyId !== p.vacancyId);
  const u = await prisma.$transaction(async (tx) => {
    await keepJoiningWhenPaid(tx, p.id, !!p.joiningDate, x.joiningDate);
    const row = await tx.corporatePlacement.update({ where: { id: p.id }, data: { vacancyId: vac.id, ...placementData(x), updatedAt: new Date() } });
    await audit(req, 'PLACEMENT_UPDATED', 'placements', p.id, `Placement ${p.code} updated (${x.stage})${vac.id !== p.vacancyId ? ` – moved ${p.vacancy.code} → ${vac.code}` : ''}`, { code: p.code, client: vac.client.name, tx });
    return row;
  });
  changed('placement', p.id); changed('vacancy', vac.id); if (vac.id !== p.vacancyId) changed('vacancy', p.vacancyId);
  res.json(u);
});
/** Stage change (with the confirmed joining date when the stage is "Joined"). Same rule as the full edit. */
r.put('/placements/:id/stage', async (req, res) => {
  const p = await loadPlacement(req);
  assertActivePlacement(p);
  const body = req.body ?? {};
  const x = parse(z.object({ stage: enumOf(C.v8.placementStages), joiningDate: nullDate(), offerDate: nullDate() }), body);
  const joining = 'joiningDate' in body ? x.joiningDate ?? null : iso(p.joiningDate) || null;
  const offer = 'offerDate' in body ? x.offerDate ?? null : iso(p.offerDate) || null;
  joiningRule(x.stage, joining);
  const u = await prisma.$transaction(async (tx) => {
    await keepJoiningWhenPaid(tx, p.id, !!p.joiningDate, joining);
    const row = await tx.corporatePlacement.update({ where: { id: p.id }, data: { stage: x.stage, joiningDate: dateOnly(joining), offerDate: dateOnly(offer), updatedAt: new Date() } });
    const jd = joining && joining !== iso(p.joiningDate) ? `, confirmed joining ${joining}` : !joining && p.joiningDate ? ', confirmed joining date cleared' : '';
    await audit(req, 'PLACEMENT_STAGE', 'placements', p.id, `Placement ${p.code} stage ${p.stage} → ${x.stage}${jd}`, { code: p.code, client: p.vacancy.client.name, tx });
    return row;
  });
  changed('placement', p.id); changed('vacancy', p.vacancyId);
  res.json(u);
});
r.post('/placements/:id/archive', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can archive a placement');
  const p = await loadPlacement(req);
  if (p.archivedAt) throw conflict('This placement is already archived');
  const { reason } = parse(z.object({ reason: reqStr(190) }), req.body);
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.corporatePlacement.update({ where: { id: p.id }, data: { archivedAt: new Date(), archivedById: req.user.id, archiveReason: reason, updatedAt: new Date() } });
    await audit(req, 'PLACEMENT_ARCHIVED', 'placements', p.id, `Placement ${p.code} archived: ${reason}`, { code: p.code, client: p.vacancy.client.name, tx });
    return row;
  });
  changed('placement', p.id);
  res.json(u);
});
r.post('/placements/:id/restore', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can restore a placement');
  const p = await loadPlacement(req);
  if (!p.archivedAt) throw conflict('This placement is not archived');
  const u = await prisma.$transaction(async (tx) => {
    const row = await tx.corporatePlacement.update({ where: { id: p.id }, data: { archivedAt: null, archivedById: null, archiveReason: null, updatedAt: new Date() } });
    await audit(req, 'PLACEMENT_RESTORED', 'placements', p.id, `Placement ${p.code} restored from the archive (was archived: ${p.archiveReason ?? ''})`, { code: p.code, client: p.vacancy.client.name, tx });
    return row;
  });
  changed('placement', p.id);
  res.json(u);
});
/** Delete (administrators) only while nothing hangs off the placement: no fee (and so no receipts) and no documents. */
r.delete('/placements/:id', async (req, res) => {
  if (!isErpAdmin(req.user)) throw forbidden('Only an administrator can delete placements');
  const p = await loadPlacement(req);
  const [fee, docs] = await Promise.all([prisma.placementFee.findUnique({ where: { placementId: p.id }, select: { id: true, _count: { select: { payments: true } } } }), prisma.document.count({ where: { placementId: p.id } })]);
  const blockers = [fee && (fee._count.payments ? 'a placement fee with receipts' : 'a placement fee'), docs && `${docs} document version(s)`].filter(Boolean) as string[];
  if (blockers.length) throw conflict(`Placement ${p.code} has ${blockers.join(' and ')} – archive it instead`, { blockers });
  await prisma.$transaction(async (tx) => {
    await tx.corporatePlacement.delete({ where: { id: p.id } });
    await audit(req, 'PLACEMENT_DELETED', 'placements', p.id, `Placement ${p.code} (${p.candidateName}) deleted`, { code: p.code, client: p.vacancy.client.name, tx });
  });
  changed('placement', p.id); changed('vacancy', p.vacancyId);
  res.json({ ok: true });
});
r.get('/placements/:id/history', async (req, res) => {
  const p = await loadPlacement(req);
  res.json(await history(req.ws, 'placements', p.id, p.code, fin(req)));
});

// ── placement documents (versioned; owner { placementId }; files open through GET /files/:id, ERP only) ──
r.post('/placements/:id/documents', upload.single('file'), async (req, res) => {
  const p = await loadPlacement(req);
  assertActivePlacement(p);
  const x = parse(z.object({ category: z.enum(PLACEMENT_DOC_CATEGORIES as [string, ...string[]]), title: optStr(190), note: optStr(190) }), req.body);
  if (!req.file) throw badRequest('Choose a file', { file: 'Required' });
  const { doc } = await uploadDocumentVersion(req.ws, req.user.id, { placementId: p.id }, x.category, req.file, { title: x.title, note: x.note });
  await audit(req, 'DOCUMENT_UPLOADED', 'placements', p.id, `${x.category} v${doc.version} uploaded for ${p.code}`, { code: p.code, client: p.vacancy.client.name });
  changed('placement', p.id);
  res.status(201).json(doc);
});

// ───────────── placement fee & receipts (finance only; Next.js savePlacementFee / savePlacementPayment) ─────────────
const feeBody = z.object({
  basicSalary: z.coerce.number({ message: 'Candidate monthly BASIC salary (QAR) must be a number.' }).min(0, 'Candidate monthly BASIC salary (QAR) must be at least 0.'),
  basis: z.enum(Object.keys(C.v8.feeBasis) as [string, ...string[]]).default('one'), customFee: optNum(0),
  dueMonths: enumOf(C.v8.feeDueMonths).default('1'), invoiceNo: optStr(40), invoiceDate: nullDate(),
  creditNote: optNum(0), creditReason: optStr(200), note: optStr(200),
});
r.put('/placements/:id/fee', requirePerm('erp.finance'), async (req, res) => {
  const p = await loadPlacement(req);
  assertActivePlacement(p);
  const body = req.body ?? {};
  const x = parse(feeBody, { ...body, basicSalary: body.basicSalary === '' ? undefined : body.basicSalary, dueMonths: body.dueMonths == null || body.dueMonths === '' ? undefined : String(body.dueMonths) });
  if (x.basis === 'custom' && x.customFee == null) throw fields('Enter the custom fee amount.', { customFee: 'Enter the custom fee amount.' });
  // C1 pending: only the Next.js bases (half / one month / custom) – V4's free multiplier is not offered.
  const feeAmount = V.placementFeeAmount(x.basis, x.basicSalary, x.customFee);
  const credit = n(x.creditNote);
  if (credit > feeAmount) throw fields(`A credit note cannot exceed the fee (QAR ${feeAmount}).`, { creditNote: `A credit note cannot exceed the fee (QAR ${feeAmount}).` });
  const data = { basicSalary: x.basicSalary, basis: x.basis, feeAmount, dueMonths: Number(x.dueMonths), invoiceNo: x.invoiceNo ?? '', invoiceDate: dateOnly(x.invoiceDate), creditNote: credit, creditReason: x.creditReason ?? '', note: x.note ?? '' };
  const fee = await prisma.$transaction(async (tx) => {
    const before = await tx.placementFee.findUnique({ where: { placementId: p.id } });
    if (before) { // lock: a receipt being added at the same moment waits; the fee never ends below what was already received
      await lockFee(tx, before.id);
      const received = paidOf(await tx.receivablePayment.findMany({ where: { placementFeeId: before.id }, select: { direction: true, amount: true } }));
      if (V.round2(feeAmount - credit) < received - 0.001) throw fields(`QAR ${received} has already been received on this fee. The fee less the credit note cannot be lower than that.`, { basicSalary: `Already received: QAR ${received}.` });
    }
    const row = await tx.placementFee.upsert({ where: { placementId: p.id }, create: { ...data, workspace: req.ws, placementId: p.id }, update: data });
    await audit(req, 'PLACEMENT_FEE_SET', 'placements', p.id, `Placement fee for ${p.code}: QAR ${feeAmount} (${C.v8.feeBasis[x.basis]}), due ${x.dueMonths} month(s) after confirmed joining${before ? ` (was QAR ${n(before.feeAmount)})` : ''}`, { code: p.code, client: p.vacancy.client.name, tx });
    return row;
  });
  changed('placement', p.id); changed('fee', fee.id);
  res.json(fee);
});
/** A fee may be removed only while it has no receipts (receipts are never deleted – A2). */
r.delete('/placements/:id/fee', requirePerm('erp.finance'), async (req, res) => {
  const p = await loadPlacement(req);
  const fee = await prisma.placementFee.findUnique({ where: { placementId: p.id }, include: { _count: { select: { payments: true } } } });
  if (!fee) throw notFound('This placement has no fee');
  if (fee._count.payments) throw conflict('This fee has receipts and cannot be removed. Receipts are part of the money record.');
  await prisma.$transaction(async (tx) => {
    await tx.placementFee.delete({ where: { id: fee.id } });
    await audit(req, 'PLACEMENT_FEE_DELETED', 'placements', p.id, `Placement fee for ${p.code} removed (was QAR ${n(fee.feeAmount)})`, { code: p.code, client: p.vacancy.client.name, tx });
  });
  changed('placement', p.id); changed('fee', fee.id);
  res.json({ ok: true });
});

r.get('/fees', requirePerm('erp.finance'), async (req, res) => {
  const q = parse(z.object({ q: optStr(100), status: optStr(30), clientId: optId() }), req.query);
  const where: any = { workspace: req.ws };
  if (q.clientId) where.placement = { vacancy: { clientId: q.clientId } };
  if (q.q) where.OR = [{ invoiceNo: { contains: q.q } }, { placement: { code: { contains: q.q } } }, { placement: { candidateName: { contains: q.q } } }, { placement: { vacancy: { client: { name: { contains: q.q } } } } }];
  const today = localDate();
  const all = (await prisma.placementFee.findMany({ where, orderBy: { id: 'asc' }, take: 20000,
    include: { payments: { select: { direction: true, amount: true } }, placement: { select: { id: true, code: true, candidateName: true, stage: true, joiningDate: true, archivedAt: true, vacancy: { select: { id: true, code: true, title: true, client: { select: { id: true, name: true } } } } } } } }))
    .map((f) => ({ ...f, summary: feeSummary(f, f.placement.joiningDate, today) }));
  const rows = q.status ? all.filter((f) => f.summary.status === q.status) : all;
  const totals = rows.reduce((t, { summary: s }) => ({ accrued: t.accrued + s.accrued, invoiced: t.invoiced + s.invoiced, collected: t.collected + s.collected, outstanding: t.outstanding + s.outstanding, overdue: t.overdue + (OVERDUE_STATUSES.includes(s.status) ? s.outstanding : 0) }), { accrued: 0, invoiced: 0, collected: 0, outstanding: 0, overdue: 0 });
  for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = V.round2(totals[k]);
  if (req.query.format === 'csv') { // Next.js report "Placement Fees"
    return sendCsv(res, `placement-fees-${today}.csv`, [['Placement', 'Company', 'Candidate', 'Confirmed joining', 'Fee (QAR)', 'Credit note (QAR)', 'Accrued (QAR)', 'Invoiced (QAR)', 'Invoice', 'Collected (QAR)', 'Outstanding (QAR)', 'Due date', 'Status'],
      ...rows.map((f) => [f.placement.code, f.placement.vacancy.client.name, f.placement.candidateName, iso(f.placement.joiningDate), n(f.feeAmount), n(f.creditNote), f.summary.accrued, f.summary.invoiced, f.invoiceNo, f.summary.collected, f.summary.outstanding, f.summary.due, f.summary.status])]);
  }
  const p = paging(req.query);
  res.json({ ...paged(rows.slice(p.skip, p.skip + p.take).map(({ payments, ...f }) => ({ ...f, receipts: payments.length })), rows.length, p), totals, today });
});
const receiptBody = z.object({
  date: reqDate(), amount: z.coerce.number({ message: 'Amount (QAR) must be a number.' }).min(0.01, 'Amount (QAR) must be at least 0.01.'),
  account: enumOf(C.financeAccounts).default('Other bank'), reference: optStr(200), note: optStr(200),
});
r.post('/fees/:id/receipts', requirePerm('erp.finance'), async (req, res) => {
  const id = intId(req.params.id);
  const x = parse(receiptBody, req.body);
  const out = await prisma.$transaction(async (tx) => {
    // lock first: a read before the lock would fix the transaction's snapshot and hide a receipt saved at the same moment (overpayment)
    await lockFee(tx, id);
    const f = await tx.placementFee.findFirst({ where: { id, workspace: req.ws }, include: { placement: { include: { vacancy: { include: { client: { select: { name: true } } } } } } } });
    if (!f) throw notFound('Placement fee not found.');
    assertActivePlacement(f.placement);
    if (!f.placement.joiningDate) { const m = 'Joining is not confirmed yet — no fee can be received before the candidate joins.'; throw conflict(m, { placementFeeId: m }); }
    if (x.date < iso(f.placement.joiningDate)) { const m = `The receipt date cannot be before the confirmed joining date (${iso(f.placement.joiningDate)}).`; throw fields(m, { date: m }); }
    const payments = await tx.receivablePayment.findMany({ where: { placementFeeId: f.id }, select: { direction: true, amount: true } });
    const outstanding = V.round2(n(f.feeAmount) - n(f.creditNote) - paidOf(payments));
    if (x.amount > outstanding + 0.001) { const m = `Only QAR ${outstanding} is outstanding on this fee.`; throw fields(m, { amount: m }); }
    const receiptNo = await nextCode(tx, req.ws, 'receipt', 'RC', (c) => tx.receivablePayment.findFirst({ where: { workspace: req.ws, receiptNo: c }, select: { id: true } }));
    const row = await tx.receivablePayment.create({ data: { workspace: req.ws, direction: 'Incoming', date: dateOnly(x.date)!, amount: V.round2(x.amount), currency: 'QAR', account: x.account, category: 'Placement fee', receiptNo, reference: x.reference ?? '', note: x.note ?? '', placementFeeId: f.id, createdById: req.user.id } });
    await audit(req, 'PLACEMENT_RECEIPT_ADDED', 'placements', f.placement.id, `Received QAR ${V.round2(x.amount)} against ${f.placement.code} — receipt ${receiptNo}`, { code: f.placement.code, client: f.placement.vacancy.client.name, tx });
    return { row, placementId: f.placement.id };
  });
  changed('fee', id); changed('placement', out.placementId); emitApp('ERP', 'finance:changed', {});
  res.status(201).json(out.row);
});

// ───────────── dashboard summary (money parts only with erp.finance) ─────────────
r.get('/summary', async (req, res) => {
  const today = localDate(); const { from, to } = monthRange(today.slice(0, 7));
  const [open, placements, joined] = await Promise.all([
    prisma.corporateVacancy.aggregate({ where: { workspace: req.ws, status: 'Open', archivedAt: null }, _count: { _all: true }, _sum: { quantity: true } }),
    prisma.corporatePlacement.count({ where: { workspace: req.ws, archivedAt: null } }),
    prisma.corporatePlacement.count({ where: { workspace: req.ws, stage: 'Joined', joiningDate: { gte: from, lte: to } } }),
  ]);
  const out: any = { openVacancies: open._count._all, openPositions: open._sum.quantity ?? 0, placements, joinedThisMonth: joined };
  if (fin(req)) {
    const fees = await prisma.placementFee.findMany({ where: { workspace: req.ws }, include: { payments: { select: { direction: true, amount: true } }, placement: { select: { joiningDate: true } } } });
    const s = fees.map((f) => feeSummary(f, f.placement.joiningDate, today));
    const overdue = s.filter((x) => OVERDUE_STATUSES.includes(x.status));
    out.fees = { outstanding: V.round2(s.reduce((a, x) => a + x.outstanding, 0)), overdueCount: overdue.length, overdueAmount: V.round2(overdue.reduce((a, x) => a + x.outstanding, 0)), collected: V.round2(s.reduce((a, x) => a + x.collected, 0)) };
  }
  res.json(out);
});

export default r;
