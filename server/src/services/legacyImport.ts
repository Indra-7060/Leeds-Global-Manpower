/**
 * Copies data from the old browser apps into MySQL:
 *   • Marketing CRM V2   – localStorage key `lgm_marketing_crm_v2` (Backup → "Download full backup (JSON)")
 *   • Visiting cards      – CRM V2 "Export visiting card files" (type `lgm-crm-cards`, optional)
 *   • Recruitment ERP V4 – localStorage key `lgm_erp_v4_data` (Backup → download JSON)
 *
 * Rules
 *   • Additive only: existing rows are linked, never overwritten or deleted.
 *   • Idempotent: every imported record is recorded in `legacy_imports`, so a second run creates nothing new.
 *   • Sample/demo records of the old apps are skipped unless includeSample is set.
 *   • Nothing is invented: unknown values stay empty and every mapping decision is listed in the report.
 *   • Files kept in the old browser's IndexedDB (CVs, documents, attachments) are not inside the JSON backups and cannot be imported;
 *     the report counts them so they can be re-uploaded.
 */
import { prisma, type Tx } from '../db';
import { dateOnly, localToUtc } from '../lib/dates';
import { norm } from '../lib/http';
import { PROCESS_STEPS } from '../lib/constants';
import { C } from '../../../src/lib/config';
import { canonicalCountry, candidateKey, candidatePrefix } from '../../../src/lib/domain/rules';
import { nextCode } from './numbering';
import { currentStep } from './process';
import { saveUpload } from './files';

type Src = 'CRM_V2' | 'ERP_V4';
type Any = Record<string, any>;
export type LegacyOptions = { workspace: 'demo' | 'live'; userId: number; includeSample?: boolean; writeFiles?: boolean };
export type LegacyInput = { crm?: Any | null; erp?: Any | null; cards?: Any | null };
type Count = { created: number; linked: number; skipped: number };
export type LegacyReport = { counts: Record<string, Count>; warnings: string[]; notImported: Record<string, number> };

// ───────── value helpers ─────────
const s = (v: unknown, max = 190) => (v === null || v === undefined ? '' : String(v).trim().slice(0, max));
const n = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const t = String(v ?? '').replace(/[^\d.-]/g, '');
  if (!/\d/.test(t)) return null; // "Provided", "" or "-" are not numbers
  const x = Number(t);
  return Number.isFinite(x) ? x : null;
};
const ymd = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v.slice(0, 10))) ? v.slice(0, 10) : null);
const day = (v: unknown) => { const d = ymd(v); return d ? dateOnly(d) : null; };
const hhmm = (v: unknown) => (typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v) ? v.padStart(5, '0') : null);
const when = (v: unknown) => { if (typeof v !== 'string' || !v) return null; const t = Date.parse(v); return Number.isNaN(t) ? null : new Date(t); };
const isoOrNull = (date: unknown, time: unknown) => { const d = ymd(date); const t = hhmm(time); return d && t ? localToUtc(d, t) : null; };
const list = (v: unknown): Any[] => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);

// ───────── vocabulary maps (old app → new app) ─────────
const FOLLOW: Record<string, string> = { call2d: 'DAYS_2', week: 'WEEK_1', month1: 'MONTH_1', month2: 'MONTH_2', month3: 'MONTH_3', call4m: 'MONTH_4', na: 'NOT_AVAILABLE', custom: 'CUSTOM' };
const ORDER_STATUS: Record<string, string> = { Open: 'New Order', 'In Progress': 'Agency Sourcing', Completed: 'Closed', Cancelled: 'Closed' };
const MODE: Record<string, string> = { 'Online interview': 'ONLINE', 'Direct interview (on location)': 'DIRECT', 'CV selection only': 'CV_ONLY' };
const TRIGGER: Record<string, string> = { Selected: 'SELECTED', Arrived: 'ARRIVED', Deployed: 'DEPLOYED' };
const PAYER: Record<string, string> = { 'Leads Global': 'LEADS_GLOBAL', Client: 'CLIENT', Candidate: 'CANDIDATE' };
/** V4 stage → stage of the shared candidates table (V4 "Withdrawn" has no equivalent: closed as Rejected and noted). */
const STAGE: Record<string, string> = {
  'CV Submitted': 'CV Submitted', Interview: 'Interview', Selected: 'Selected', 'Offer Letter': 'Offer Accepted', Medical: 'Pre-Medical', QVC: 'QVC', 'Visa Applied': 'Visa Applied',
  'Visa Printed': 'Visa Printed', RTP: 'RTP', Ticket: 'Deployment Ready', Arrived: 'Arrived', Deployed: 'Joined', Rejected: 'Rejected', Withdrawn: 'Rejected',
};
const CV_STATUS = (st: string) => (st === 'New' ? 'Needs review' : st === 'Rejected' ? 'Ignored' : 'Reviewed');
/** V4 per-step status values → tracker status ('' = not started). */
function step(v: string, done: string[], progress: string[], failed: string[] = []) {
  if (done.includes(v)) return 'DONE';
  if (progress.includes(v)) return 'IN_PROGRESS';
  if (failed.includes(v)) return 'FAILED';
  return v === 'Pending' ? 'PENDING' : '';
}
/** Builds the nine-step tracker from a V4 candidate record. */
export function processFromV4(c: Any, interviewDate: Date | null) {
  const p: Any = {
    interviewDate, interviewStatus: c.interviewResult === 'Selected' ? 'DONE' : c.interviewResult === 'Rejected' ? 'FAILED' : c.interviewId || interviewDate ? 'IN_PROGRESS' : '',
    offerDate: day(c.offerSignedDate) ?? day(c.offerDate), offerStatus: step(c.offerStatus, ['Signed'], ['Issued'], ['Declined']),
    medicalDate: day(c.medicalDate), medicalStatus: step(c.medicalStatus, ['Fit'], ['Scheduled'], ['Unfit']),
    qvcDate: day(c.qvcDate) ?? day(c.qvcAppointment), qvcStatus: step(c.qvc, ['Fit', 'Completed'], ['Scheduled', 'Recheck'], ['Unfit']),
    visaDate: day(c.visaIssue) ?? day(c.visaDate), visaNo: s(c.visaNo, 60), visaStatus: step(c.visa, ['Printed', 'Approved'], ['Applied'], ['Cancelled']),
    rpDate: day(c.rtpDate), rpNo: '', rpStatus: step(c.rtp, ['Completed'], ['Applied']),
    ticketDate: day(c.departureDate), ticketStatus: step(c.ticket, ['Issued'], ['Booked']),
    arrivalDate: day(c.arrivalDate), arrivalStatus: day(c.arrivalDate) ? 'DONE' : '',
    deployedDate: day(c.deploymentDate), deployedStatus: day(c.deploymentDate) ? 'DONE' : '',
  };
  // A later V4 stage implies the earlier steps happened even if their status field was left on "Pending".
  const reached = ['Interview', 'Offer Letter', 'Medical', 'QVC', 'Visa Printed', 'RTP', 'Ticket', 'Arrived', 'Deployed'].indexOf(c.stage);
  const order = ['interviewStatus', 'offerStatus', 'medicalStatus', 'qvcStatus', 'visaStatus', 'rpStatus', 'ticketStatus', 'arrivalStatus', 'deployedStatus'];
  for (let i = 0; i < reached; i++) if (!p[order[i]] || p[order[i]] === 'PENDING') p[order[i]] = 'DONE';
  if (c.stage === 'Selected' && !p.interviewStatus) p.interviewStatus = 'DONE';
  p.currentStep = currentStep(p);
  return p;
}

// ───────── importer ─────────
class Importer {
  report: LegacyReport = { counts: {}, warnings: [], notImported: {} };
  private map = new Map<string, number>(); // `${src}:${kind}:${legacyId}` → new id
  constructor(private tx: Tx, private o: LegacyOptions) {}

  private count(kind: string, what: keyof Count) { (this.report.counts[kind] ??= { created: 0, linked: 0, skipped: 0 })[what]++; }
  warn(msg: string) { if (this.report.warnings.length < 500) this.report.warnings.push(msg); }
  skipSample(r: Any) { return !this.o.includeSample && r.sample === true; }
  id(src: Src, kind: string, legacyId: unknown) { return this.map.get(`${src}:${kind}:${legacyId}`); }

  /** Returns the existing id when this legacy record was imported before (by an earlier run). */
  private async prior(src: Src, kind: string, legacyId: string) {
    const r = await this.tx.legacyImport.findUnique({ where: { workspace_source_kind_legacyId: { workspace: this.o.workspace, source: src, kind, legacyId } } });
    if (r) this.map.set(`${src}:${kind}:${legacyId}`, r.entityId);
    return r?.entityId;
  }
  private async mark(src: Src, kind: string, legacyId: string, entity: string, entityId: number, linked = false) {
    this.map.set(`${src}:${kind}:${legacyId}`, entityId);
    await this.tx.legacyImport.create({ data: { workspace: this.o.workspace, source: src, kind, legacyId: legacyId.slice(0, 80), entity, entityId, importedById: this.o.userId } });
    this.count(kind, linked ? 'linked' : 'created');
  }
  /** Runs `make` once per legacy record; re-runs and already-imported records are counted as linked. */
  private async once(src: Src, kind: string, legacyId: unknown, entity: string, make: () => Promise<{ id: number; linked?: boolean } | null>) {
    const lid = s(legacyId, 80);
    if (!lid) { this.count(kind, 'skipped'); return null; }
    const before = await this.prior(src, kind, lid);
    if (before) { this.count(kind, 'linked'); return before; }
    const r = await make();
    if (!r) { this.count(kind, 'skipped'); return null; }
    await this.mark(src, kind, lid, entity, r.id, r.linked);
    return r.id;
  }

  private async company(src: Src, c: Any, recruitment: boolean, users: Map<string, number>) {
    return this.once(src, 'company', c.id, 'clients', async () => {
      const name = s(c.name);
      if (!name) { this.warn(`${src} company ${c.id} has no name – skipped`); return null; }
      const nameKey = norm(name);
      const ex = await this.tx.client.findUnique({ where: { workspace_nameKey: { workspace: this.o.workspace, nameKey } } });
      if (ex) return { id: ex.id, linked: true }; // existing company is kept as it is
      const owner = users.get(c.createdBy) ?? users.get(c.assignedTo) ?? this.o.userId;
      const x = await this.tx.client.create({ data: {
        workspace: this.o.workspace, name, nameKey, sector: s(c.category, 120), industry: s(c.category, 120), address: s(c.address), city: s(c.city, 100), country: s(c.country, 80) || 'Qatar',
        phone: s(c.phone, 40), email: s(c.email), website: s(c.website), crNo: s(c.crNo, 60), notes: s(c.notes, 5000) || null,
        stage: recruitment ? 'Active' : 'Prospect', segment: 'Blue-Collar', source: recruitment ? s(c.source, 20) || 'Direct' : 'Marketing', crmStatus: recruitment ? '' : s(c.status, 40),
        isRecruitmentClient: recruitment, createdById: owner, assignedToId: recruitment ? null : users.get(c.assignedTo) ?? owner,
      } });
      const contact = s(c.contactPerson, 160);
      if (contact) await this.tx.clientContact.create({ data: { workspace: this.o.workspace, clientId: x.id, name: contact, designation: s(c.designation, 120), phone: s(c.phone, 40), email: s(c.email), isPrimary: true } });
      return { id: x.id };
    });
  }

  // ── Marketing CRM V2 ──
  async crm(d: Any, cards: Any | null) {
    const users = new Map<string, number>(); const names = new Map<string, string>();
    for (const u of list(d.users)) {
      names.set(u.id, s(u.name, 120));
      if (u.role === 'admin') { users.set(u.id, this.o.userId); continue; }
      const no = Number(String(u.id).replace(/\D/g, ''));
      const m = no ? await this.tx.user.findFirst({ where: { executiveNo: no, role: { in: ['mkt_exec', 'mkt_admin'] } }, select: { id: true } }) : null;
      if (m) users.set(u.id, m.id);
      else this.warn(`CRM user ${u.username || u.id} (${u.name}) has no matching executive account – their visits are recorded under the importing user with the original name kept`);
    }
    this.report.notImported['CRM user accounts (passwords are never copied; create users in the Team page)'] = list(d.users).length;
    this.report.notImported['CRM login sessions (not office attendance)'] = list(d.sessions).length;
    this.report.notImported['CRM activity log lines'] = list(d.activity).length;

    for (const c of list(d.companies)) { if (this.skipSample(c)) { this.count('company', 'skipped'); continue; } await this.company('CRM_V2', c, false, users); }

    const cardFiles = new Map<string, Any>(list(cards?.files).map((f) => [String(f.id), f]));
    for (const v of list(d.visits)) {
      if (this.skipSample(v)) { this.count('visit', 'skipped'); continue; }
      if (v.state === 'open') { this.warn(`CRM visit ${v.id} on ${v.date} was still open (no check-out) – not imported`); this.count('visit', 'skipped'); continue; }
      const clientId = this.id('CRM_V2', 'company', v.companyId);
      if (!clientId) { this.warn(`CRM visit ${v.id}: its company was not imported – skipped`); this.count('visit', 'skipped'); continue; }
      const date = ymd(v.date);
      if (!date) { this.warn(`CRM visit ${v.id} has no valid date – skipped`); this.count('visit', 'skipped'); continue; }
      const userId = users.get(v.staff) ?? this.o.userId;
      await this.once('CRM_V2', 'visit', v.id, 'visits', async () => {
        const person = s(v.contactName, 160);
        let contactId: number | null = null;
        if (person) {
          const ex = await this.tx.clientContact.findFirst({ where: { workspace: this.o.workspace, clientId, name: person } });
          contactId = ex?.id ?? (await this.tx.clientContact.create({ data: { workspace: this.o.workspace, clientId, name: person, designation: s(v.designation, 120), phone: s(v.mobile, 40), email: s(v.contactEmail) } })).id;
        }
        const lat = n(v.lat); const lng = n(v.lng);
        const x = await this.tx.visit.create({ data: {
          workspace: this.o.workspace, clientId, userId, contactId, salesperson: names.get(v.staff) ?? '', contact: person, date: dateOnly(date)!, outcome: s(v.result, 30), status: 'COMPLETED',
          checkInAt: isoOrNull(date, v.checkIn), checkOutAt: isoOrNull(date, v.checkOut), purpose: s(v.purpose, 60), personMet: person, personMetDesignation: s(v.designation, 120),
          personMetPhone: s(v.mobile, 40), personMetEmail: s(v.contactEmail), discussion: [s(v.remarks, 10000), v.contact2 ? `Other contact: ${s(v.contact2, 300)}` : ''].filter(Boolean).join('\n') || null,
          followUpRemarks: s(v.followNote, 2000) || null, location: s(v.location, 190), checkInLat: lat !== null && Math.abs(lat) <= 90 ? lat : null, checkInLng: lng !== null && Math.abs(lng) <= 180 ? lng : null,
        } });
        const qty = Math.max(0, Math.round(n(v.qty) ?? 0)); const trades = s(v.trades, 190);
        if (qty || trades) await this.tx.leadRequirement.create({ data: { workspace: this.o.workspace, visitId: x.id, clientId, trade: trades || 'Not specified', quantity: qty, nationality: s(v.nationality, 80) } });
        for (const card of list(v.cards)) {
          const f = cardFiles.get(String(card.id));
          if (!f) { this.report.notImported['Visiting card files (not in the card export)'] = (this.report.notImported['Visiting card files (not in the card export)'] ?? 0) + 1; continue; }
          const m = /^data:[^;]*;base64,(.*)$/s.exec(String(f.data || ''));
          if (!m) { this.warn(`Visiting card ${card.name} could not be read`); continue; }
          if (!this.o.writeFiles) { this.count('visitingCard', 'created'); continue; }
          const file = await saveUpload({ buffer: Buffer.from(m[1], 'base64'), originalname: s(card.name || f.name, 180) || 'card' }, this.o.workspace, this.o.userId, ['image', 'document'], this.tx).catch((e) => { this.warn(`Visiting card ${card.name}: ${e.message}`); return null; });
          if (file) { await this.tx.document.create({ data: { workspace: this.o.workspace, category: 'VISITING_CARD', title: file.originalName, fileId: file.id, visitId: x.id, clientId, uploadedById: this.o.userId } }); this.count('visitingCard', 'created'); }
        }
        if (v.handover) await this.crmLead(v, x.id, clientId, userId, date);
        return { id: x.id };
      });
    }

    for (const f of list(d.followups)) {
      if (this.skipSample(f)) { this.count('followUp', 'skipped'); continue; }
      const clientId = this.id('CRM_V2', 'company', f.companyId);
      if (!clientId) { this.count('followUp', 'skipped'); continue; }
      await this.once('CRM_V2', 'followUp', f.id, 'follow_ups', async () => {
        const due = ymd(f.due);
        const x = await this.tx.followUp.create({ data: {
          workspace: this.o.workspace, clientId, visitId: this.id('CRM_V2', 'visit', f.visitId) ?? null, assignedToId: users.get(f.staff) ?? this.o.userId, createdById: this.o.userId,
          scheduleType: FOLLOW[f.type] ?? 'CUSTOM', dueAt: due ? localToUtc(due, '10:00') : null, note: s(f.note, 2000),
          status: f.status === 'Done' ? 'COMPLETED' : 'PENDING', completedAt: f.status === 'Done' ? when(f.doneAt) ?? new Date() : null,
          notifiedAt: f.status === 'Done' || (due && due < new Date().toISOString().slice(0, 10)) ? new Date() : null, // no burst of reminders for old dates
        } });
        return { id: x.id };
      });
    }
  }
  /** CRM V2 "Order Confirmed → handover to Recruitment" becomes a lead (sent when V2 had sent it). */
  private async crmLead(v: Any, visitId: number, clientId: number, executiveId: number, date: string) {
    await this.once('CRM_V2', 'lead', v.id, 'leads', async () => {
      const sent = v.handover?.status === 'Sent';
      const code = await nextCode(this.tx, this.o.workspace, 'lead', 'LD', (c) => this.tx.lead.findUnique({ where: { workspace_code: { workspace: this.o.workspace, code: c } } }));
      const l = await this.tx.lead.create({ data: {
        workspace: this.o.workspace, code, clientId, visitId, executiveId, title: `${s(v.qty, 10) || '?'} × ${s(v.trades, 150) || 'manpower'}`.slice(0, 190), notes: s(v.remarks, 5000) || null,
        transferStatus: sent ? 'PENDING' : 'NOT_SENT', sentAt: sent ? when(v.handover.at) ?? localToUtc(date, '12:00') : null,
      } });
      await this.tx.leadRequirement.updateMany({ where: { visitId, leadId: null }, data: { leadId: l.id } });
      await this.tx.leadTransferEvent.create({ data: { leadId: l.id, userId: this.o.userId, action: 'IMPORTED', status: 'OK', message: `Imported from Marketing CRM V2 (handover ${sent ? 'sent' : 'not sent'})` } });
      return { id: l.id };
    });
  }

  // ── Recruitment ERP V4 ──
  async erp(d: Any) {
    const ws = this.o.workspace;
    const none = new Map<string, number>();
    for (const k of ['domestic', 'corporate', 'attachments', 'history']) this.report.notImported[`ERP V4 ${k}`] = list(d[k]).length;
    this.report.notImported['CV / document files kept in the old browser (re-upload in the new ERP)'] = list(d.cvs).reduce((t, c) => t + list(c.files).length, 0) + list(d.candidates).reduce((t, c) => t + Object.keys(c.documents || {}).length, 0);

    const companies = new Map<string, Any>(list(d.companies).map((c) => [c.id, c]));
    const usedCompanies = new Set(list(d.orders).map((o) => o.company));
    for (const c of companies.values()) if (!this.skipSample(c)) await this.company('ERP_V4', c, usedCompanies.has(c.id), none);

    // agencies (by name)
    const agencyId = async (name: unknown, country: unknown) => {
      const nm = s(name); if (!nm) return null;
      return this.once('ERP_V4', 'agency', norm(nm), 'agencies', async () => {
        const ex = await this.tx.agency.findUnique({ where: { workspace_nameKey: { workspace: ws, nameKey: norm(nm) } } });
        if (ex) return { id: ex.id, linked: true };
        return { id: (await this.tx.agency.create({ data: { workspace: ws, name: nm, nameKey: norm(nm), country: s(country, 60) } })).id };
      });
    };

    // V4 leads (handover records) → shared leads; converted ones are linked to their orders below
    for (const l of list(d.leads)) {
      if (this.skipSample(l)) continue;
      const fromCrm = this.id('CRM_V2', 'lead', l.leadId);
      if (fromCrm) { this.map.set(`ERP_V4:lead:${l.leadId}`, fromCrm); continue; }
      await this.once('ERP_V4', 'lead', l.leadId || l.id, 'leads', async () => {
        const name = s(l.companyName); if (!name) return null;
        const clientId = await this.company('ERP_V4', { id: `lead:${l.leadId || l.id}`, name, category: l.category, city: l.city, address: l.address, phone: l.phone, email: l.email || l.contactEmail, contactPerson: l.contactName, designation: l.designation, source: 'Marketing' }, false, none);
        if (!clientId) return null;
        const exec = l.executive ? await this.tx.user.findFirst({ where: { name: s(l.executive, 120), role: { in: ['mkt_exec', 'mkt_admin'] } }, select: { id: true } }) : null;
        const code = await nextCode(this.tx, ws, 'lead', 'LD', (c) => this.tx.lead.findUnique({ where: { workspace_code: { workspace: ws, code: c } } }));
        const x = await this.tx.lead.create({ data: { workspace: ws, code, clientId, executiveId: exec?.id ?? null, title: `${s(l.qty, 10) || '?'} × ${s(l.trades, 150) || 'manpower'}`.slice(0, 190),
          notes: [s(l.remarks, 4000), l.executive && !exec ? `Marketing executive (V4): ${s(l.executive, 120)}` : ''].filter(Boolean).join('\n') || null, transferStatus: 'PENDING', sentAt: when(l.received) ?? (ymd(l.date) ? localToUtc(ymd(l.date)!, '12:00') : new Date()) } });
        const qty = Math.max(0, Math.round(n(l.qty) ?? 0));
        if (qty || l.trades) await this.tx.leadRequirement.create({ data: { workspace: ws, leadId: x.id, clientId, trade: s(l.trades) || 'Not specified', quantity: qty, nationality: s(l.nationality, 80) } });
        await this.tx.leadTransferEvent.create({ data: { leadId: x.id, userId: this.o.userId, action: 'IMPORTED', status: 'OK', message: 'Imported from Recruitment ERP V4' } });
        return { id: x.id };
      });
    }

    // orders
    for (const o of list(d.orders)) {
      if (this.skipSample(o)) { this.count('order', 'skipped'); continue; }
      const clientId = this.id('ERP_V4', 'company', o.company);
      if (!clientId) { this.warn(`Order ${o.project || o.id}: company not imported – skipped`); this.count('order', 'skipped'); continue; }
      await this.once('ERP_V4', 'order', o.id, 'orders', async () => {
        const qty = Math.round(n(o.qty) ?? 0);
        if (qty < 1 || !s(o.trade)) { this.warn(`Order ${o.project || o.id}: missing trade or quantity – skipped`); return null; }
        const agency = await agencyId(o.agency, o.nationality);
        const food = n(o.food);
        const leadId = o.leadId ? this.id('ERP_V4', 'lead', o.leadId) ?? this.id('CRM_V2', 'lead', o.leadId) ?? null : null;
        const code = await nextCode(this.tx, ws, 'order', 'ORD', (c) => this.tx.order.findUnique({ where: { workspace_code: { workspace: ws, code: c } } }));
        const notes = [s(o.notes, 8000), o.status && !ORDER_STATUS[o.status] ? `V4 status: ${o.status}` : o.status && o.status !== 'Open' ? `V4 status: ${o.status}` : '', o.payer ? `Fee paid by (V4): ${s(o.payer, 40)}` : ''].filter(Boolean).join('\n');
        await this.tx.client.update({ where: { id: clientId }, data: { isRecruitmentClient: true } }); // same as creating an order in the app
        const x = await this.tx.order.create({ data: {
          workspace: ws, code, clientId, leadId, country: canonicalCountry(s(o.nationality, 60) || 'Other'), trade: s(o.trade), qty, status: ORDER_STATUS[o.status] ?? 'New Order', agency: s(o.agency), agencyId: agency,
          title: s(o.project) || `${qty} × ${s(o.trade)}`.slice(0, 190), workCountry: 'Qatar', gender: s(o.gender, 10), ageRange: s(o.ageRange, 20), experience: s(o.experience, 160),
          salary: n(o.salary), foodAllowance: food, accommodation: s(o.accommodation, 120), transport: s(o.transport, 120), otherAllowances: [s(o.otherAllow), food === null && o.food ? `Food: ${s(o.food, 60)}` : ''].filter(Boolean).join('; ').slice(0, 190),
          contractYears: n(o.contractYears), workingHours: s(o.hours, 60), interviewMode: MODE[o.interviewMode] ?? '', ratePerHead: n(o.rate), revenueTrigger: TRIGGER[o.trigger] ?? 'DEPLOYED',
          qvcFee: n(o.qvcFee), visaFee: n(o.visaFee), qvcPayer: PAYER[o.qvcPayer] ?? '', visaPayer: PAYER[o.visaPayer] ?? '', orderDate: day(o.date), notes: notes || null, importKey: `legacy-v4:${s(o.id, 60)}`, sourceFile: 'ERP V4 backup',
        } });
        if (leadId) await this.markLeadConverted(leadId, clientId, x.id);
        return { id: x.id };
      });
    }

    // visa quotas (block visas)
    for (const v of list(d.visas)) {
      if (this.skipSample(v)) continue;
      const clientId = this.id('ERP_V4', 'company', v.company);
      if (!clientId) { this.count('visaQuota', 'skipped'); continue; }
      await this.once('ERP_V4', 'visaQuota', v.id, 'visa_quotas', async () => {
        const used = list(d.candidates).filter((c) => c.visaBatch === v.id && c.visa === 'Printed').length;
        return { id: (await this.tx.visaQuota.create({ data: { workspace: ws, clientId, orderId: this.id('ERP_V4', 'order', v.order) ?? null, visaNo: s(v.visaRef, 60), nationality: s(v.nationality, 80), trade: s(v.profession), gender: s(v.gender, 10), quantity: Math.max(1, Math.round(n(v.qty) ?? 1)), used, issueDate: day(v.approvalDate), expiryDate: day(v.expiry), notes: s(v.notes, 1000) } })).id };
      });
    }

    // CV intake
    const cvToCandidate = new Map<string, string>();
    for (const cv of list(d.cvs)) {
      if (cv.candidateId) cvToCandidate.set(cv.id, cv.candidateId);
      if (this.skipSample(cv)) { this.count('cv', 'skipped'); continue; }
      await this.once('ERP_V4', 'cv', cv.id, 'cv_intake_items', async () => {
        const f = list(cv.files)[0];
        const order = list(d.orders).find((o) => o.id === cv.order);
        return { id: (await this.tx.cvIntakeItem.create({ data: {
          workspace: ws, filename: s(f?.name, 190) || `${s(cv.name, 150) || 'CV'} (from ERP V4)`, size: Math.round(n(f?.size) ?? 0), type: s(f?.name?.split('.').pop(), 10).toLowerCase(), source: s(cv.source, 30) || 'ERP V4',
          client: order ? s(companies.get(order.company)?.name) : '', agency: s(cv.agency), country: s(cv.nationality, 60), status: CV_STATUS(cv.status), note: [s(cv.notes, 150), cv.status ? `V4: ${cv.status}` : ''].filter(Boolean).join(' · ').slice(0, 190),
          extractedEmail: s(cv.email), extractedPhone: s(cv.phone, 40), receivedAt: day(cv.receivedDate) ?? new Date(), emailFrom: s(cv.emailFrom), emailSubject: s(cv.emailSubject),
          fullName: s(cv.name, 160), passportNo: s(cv.passport, 30), nationality: s(cv.nationality, 80), position: s(cv.position, 120), experience: s(cv.experience, 160), importedById: this.o.userId,
        } })).id };
      });
    }

    // candidates + nine-step tracker
    const interviews = new Map<string, Any>(list(d.interviews).map((i) => [i.id, i]));
    for (const c of list(d.candidates)) {
      if (this.skipSample(c)) { this.count('candidate', 'skipped'); continue; }
      const orderId = this.id('ERP_V4', 'order', c.order);
      const o = list(d.orders).find((x) => x.id === c.order);
      const clientId = o ? this.id('ERP_V4', 'company', o.company) : undefined;
      if (!orderId || !clientId) { this.warn(`Candidate ${c.name || c.id}: no imported order – skipped (every candidate needs an order)`); this.count('candidate', 'skipped'); continue; }
      await this.once('ERP_V4', 'candidate', c.id, 'candidates', async () => {
        const name = s(c.name, 160); if (!name) return null;
        const client = await this.tx.client.findUnique({ where: { id: clientId }, select: { name: true } });
        const dupKey = candidateKey({ passport: s(c.passport, 30), name, client: client!.name });
        const dup = await this.tx.candidate.findUnique({ where: { workspace_dupKey: { workspace: ws, dupKey } } });
        if (dup) { this.warn(`Candidate ${name}: already exists as ${dup.code} – linked, not changed`); return { id: dup.id, linked: true }; }
        const country = canonicalCountry(s(c.nationality, 60) || s(o?.nationality, 60) || 'Other');
        const status = STAGE[c.stage] ?? 'CV Submitted';
        if (c.stage === 'Withdrawn') this.warn(`Candidate ${name}: V4 stage "Withdrawn" imported as Rejected`);
        const code = await nextCode(this.tx, ws, 'candidate', candidatePrefix(country), (k) => this.tx.candidate.findUnique({ where: { workspace_code: { workspace: ws, code: k } } }));
        const x = await this.tx.candidate.create({ data: {
          workspace: ws, code, name, passport: s(c.passport, 30), dupKey, clientId, orderId, country, agency: s(o?.agency), trade: s(c.trade) || s(o?.trade), status, phone: s(c.phone, 40), email: s(c.email),
          nationality: s(c.nationality, 80), dateOfBirth: day(c.dob), experience: '', visaNumber: s(c.visaNo, 60), qvcDate: day(c.qvcDate), flightDate: day(c.departureDate), cvIntakeId: this.id('ERP_V4', 'cv', c.cvId) ?? null, sourceFile: 'ERP V4 backup',
        } });
        await this.tx.candidateStage.create({ data: { candidateId: x.id, stage: status, byRole: 'import', userId: this.o.userId, detail: `Imported from Recruitment ERP V4 (stage ${s(c.stage, 40) || '—'})` } });
        const iv = interviews.get(c.interviewId);
        await this.tx.candidateProcess.create({ data: { workspace: ws, candidateId: x.id, ...processFromV4(c, day(iv?.date)) } });
        if (c.cvId && this.id('ERP_V4', 'cv', c.cvId)) await this.tx.cvIntakeItem.update({ where: { id: this.id('ERP_V4', 'cv', c.cvId)! }, data: { status: 'Candidate created' } });
        return { id: x.id };
      });
    }
    const candOf = (ref: string) => this.id('ERP_V4', 'candidate', cvToCandidate.get(ref) ?? ref);

    // CV submissions to clients
    for (const sb of list(d.submissions)) {
      if (this.skipSample(sb)) continue;
      const orderId = this.id('ERP_V4', 'order', sb.order); const clientId = this.id('ERP_V4', 'company', sb.company);
      const items: [string, number][] = (Array.isArray(sb.cvIds) ? sb.cvIds : []).flatMap((k: string) => { const id = candOf(k); return id ? [[k, id] as [string, number]] : []; });
      if (!orderId || !clientId || !items.length) { this.count('submission', 'skipped'); continue; }
      await this.once('ERP_V4', 'submission', sb.id, 'cv_submissions', async () => {
        const fb = sb.feedback || {};
        const code = await nextCode(this.tx, ws, 'cvsubmission', 'CS', (c) => this.tx.cvSubmission.findUnique({ where: { workspace_code: { workspace: ws, code: c } } }));
        const decisions = items.map(([k]) => (fb[k] === 'Shortlisted' || fb[k] === 'Selected' ? 'SHORTLISTED' : fb[k] === 'Rejected' ? 'REJECTED' : 'PENDING'));
        const x = await this.tx.cvSubmission.create({ data: { workspace: ws, code, orderId, clientId, method: s(sb.method, 20) || 'Email', status: decisions.some((v: string) => v !== 'PENDING') ? 'FEEDBACK' : 'SUBMITTED', notes: [s(sb.notes, 1500), sb.sentTo ? `Sent to ${s(sb.sentTo, 190)}` : ''].filter(Boolean).join('\n'), submittedAt: day(sb.date) ?? new Date(), createdById: this.o.userId } });
        for (const [i, [, candidateId]] of items.entries()) await this.tx.cvSubmissionItem.upsert({ where: { submissionId_candidateId: { submissionId: x.id, candidateId } }, create: { submissionId: x.id, candidateId, decision: decisions[i] }, update: {} });
        return { id: x.id };
      });
    }

    // interviews
    for (const iv of list(d.interviews)) {
      if (this.skipSample(iv)) continue;
      const clientId = this.id('ERP_V4', 'company', iv.company);
      if (!clientId) { this.count('interview', 'skipped'); continue; }
      const type = MODE[iv.mode];
      if (type !== 'ONLINE' && type !== 'DIRECT') { this.warn(`Interview ${iv.id} (${iv.mode || 'no mode'}) is not an online/direct interview – skipped`); this.count('interview', 'skipped'); continue; }
      await this.once('ERP_V4', 'interview', iv.id, 'interviews', async () => {
        const refs: string[] = Array.isArray(iv.candidates) ? iv.candidates : [];
        const entries = refs.flatMap((k) => { const id = candOf(k); return id ? [[k, id] as [string, number]] : []; });
        const x = await this.tx.interview.create({ data: {
          workspace: ws, clientId, orderId: this.id('ERP_V4', 'order', iv.order) ?? null, type, method: type === 'ONLINE' ? 'Zoom' : 'Overseas Drive', country: s(iv.country, 60), date: day(iv.date), time: hhmm(iv.time) ?? '',
          status: ['Scheduled', 'Completed', 'Cancelled'].includes(iv.status) ? iv.status : 'Scheduled', platform: s(iv.platform, 60), meetingLink: s(iv.link, 500), interviewer: s(iv.interviewer, 160), city: s(iv.city, 80), venue: s(iv.venue),
          assignedPerson: s(iv.coordinator, 120), travelFrom: day(iv.travelFrom), travelTo: day(iv.travelTo), notes: s(iv.notes, 10000) || null, candidates: entries.length,
        } });
        for (const [k, candidateId] of entries) {
          const r = (iv.results || {})[k] || {};
          await this.tx.interviewEntry.upsert({ where: { interviewId_candidateId: { interviewId: x.id, candidateId } }, create: { workspace: ws, interviewId: x.id, candidateId, attended: r.result ? 'Yes' : '', decision: r.result === 'Selected' ? 'Selected' : r.result === 'Rejected' ? 'Rejected' : 'Pending', salaryOffered: n(r.salary), note: s(r.remarks) }, update: {} });
        }
        return { id: x.id };
      });
    }

    // agency orders + payments (payments are Outgoing ledger rows, exactly as the ERP records them)
    const account = (m: unknown) => (/cash/i.test(String(m)) ? 'Cash' : C.financeAccounts.includes('Other bank') ? 'Other bank' : C.financeAccounts[0]);
    for (const ao of list(d.agencyOrders)) {
      if (this.skipSample(ao)) continue;
      const agency = await agencyId(ao.agency, ao.country);
      if (!agency) { this.count('agencyOrder', 'skipped'); continue; }
      const id = await this.once('ERP_V4', 'agencyOrder', ao.id, 'agency_orders', async () => {
        const qty = Math.max(1, Math.round(n(ao.qty) ?? 1)); const fee = n(ao.feePerHead) ?? 0; const other = n(ao.otherCharges) ?? 0;
        const paid = list(d.agencyPayments).filter((p) => p.agencyOrder === ao.id).reduce((t, p) => t + (n(p.amount) ?? 0), 0);
        const total = qty * fee + other;
        const code = await nextCode(this.tx, ws, 'agencyorder', 'AO', (c) => this.tx.agencyOrder.findUnique({ where: { workspace_code: { workspace: ws, code: c } } }));
        const orderId = this.id('ERP_V4', 'order', ao.order) ?? null;
        return { id: (await this.tx.agencyOrder.create({ data: {
          workspace: ws, code, agencyId: agency, orderId, clientId: this.id('ERP_V4', 'company', ao.company) ?? null, quantity: qty, feePerHead: fee, otherCharges: other, currency: C.app.currency,
          status: ao.status === 'Cancelled' ? 'CANCELLED' : paid <= 0 ? 'OPEN' : paid + 0.005 >= total ? 'PAID' : 'PARTLY_PAID', orderDate: day(ao.date),
          notes: [s(ao.notes, 3000), ao.terms ? `Terms: ${s(ao.terms, 500)}` : '', ymd(ao.dueDate) ? `Due: ${ymd(ao.dueDate)}` : ''].filter(Boolean).join('\n') || null, createdById: this.o.userId,
        } })).id };
      });
      if (!id) continue;
      const ao2 = await this.tx.agencyOrder.findUnique({ where: { id }, include: { agency: true, order: { select: { code: true, client: { select: { name: true } } } } } });
      for (const p of list(d.agencyPayments).filter((x) => x.agencyOrder === ao.id)) {
        await this.once('ERP_V4', 'agencyPayment', p.id, 'finance_entries', async () => {
          const amount = n(p.amount); const date = day(p.date);
          if (!amount || amount <= 0 || !date) { this.warn(`Agency payment ${p.id}: no amount or date – skipped`); return null; }
          return { id: (await this.tx.financeEntry.create({ data: { workspace: ws, date, division: 'labour', direction: 'Outgoing', account: account(p.method), party: ao2!.agency.name, client: ao2!.order?.client.name ?? '', country: ao2!.agency.country, orderRef: ao2!.order?.code ?? ao2!.code,
            category: 'Agency payment', amount, ref: s(p.reference), note: [s(p.notes, 150), `Agency order ${ao2!.code}`].filter(Boolean).join(' · ').slice(0, 190), agencyOrderId: id, orderId: ao2!.orderId, method: s(p.method, 30), status: 'COMPLETED', importKey: `legacy-v4:ap:${s(p.id, 50)}`, createdById: this.o.userId } })).id };
        });
      }
    }
    // V4 "payments" are money RECEIVED (V4 form "Record agent / client payment" → "Payment received", counted as
    // Collections and exported as type "receipt"). They become Incoming client receipts in the existing receipt
    // category "Other" (no new category is invented – the client has not chosen one yet); the original V4 payer,
    // method, reference and notes are kept. Money paid to agents is V4 "agencyPayments" (handled above).
    for (const p of list(d.payments)) {
      if (this.skipSample(p)) continue;
      await this.once('ERP_V4', 'payment', p.id, 'finance_entries', async () => {
        const amount = n(p.amount); const date = day(p.date);
        if (!amount || amount <= 0 || !date) { this.warn(`Payment received ${s(p.id, 40)}: no amount or date – skipped`); return null; }
        const order = await this.orderRef(this.id('ERP_V4', 'order', p.order));
        const companyId = this.id('ERP_V4', 'company', p.company);
        const company = order?.client ?? (companyId ? (await this.tx.client.findUnique({ where: { id: companyId }, select: { name: true } }))?.name : undefined) ?? s(companies.get(p.company)?.name);
        const payer = s(p.agent, 190) || company || 'Client';
        const note = ['V4 receipt', payer !== company && company ? `paid by ${payer}` : '', s(p.notes, 150)].filter(Boolean).join(' · ').slice(0, 190);
        return { id: (await this.tx.financeEntry.create({ data: { workspace: ws, date, division: 'labour', direction: 'Incoming', account: account(p.method), party: payer, client: company ?? '', country: order?.country ?? '', orderRef: order?.code ?? '',
          category: 'Other', amount, ref: s(p.reference), note, orderId: order?.id ?? null, method: s(p.method, 30), status: 'COMPLETED', importKey: `legacy-v4:p:${s(p.id, 50)}`, sourceFile: 'ERP V4 backup', createdById: this.o.userId } })).id };
      });
    }
    // Leads Global expenses → Outgoing ledger rows (expenses paid by the client / an agent are not Leads Global costs)
    for (const e of list(d.expenses)) {
      if (this.skipSample(e)) continue;
      if (e.payer && e.payer !== 'Leads Global') { this.warn(`Expense ${e.id} (${s(e.category, 60)}) was paid by ${s(e.payer, 40)}, not Leads Global – not imported as a Leads Global cost`); this.count('expense', 'skipped'); continue; }
      await this.once('ERP_V4', 'expense', e.id, 'finance_entries', async () => {
        const amount = n(e.amount); const date = day(e.date);
        if (!amount || amount <= 0 || !date) return null;
        const order = await this.orderRef(this.id('ERP_V4', 'order', e.order));
        const cat = C.financeCategories.includes(e.category) ? e.category : /qvc/i.test(e.category) ? 'QVC charge' : /visa/i.test(e.category) ? 'Visa investment' : 'Other';
        return { id: (await this.tx.financeEntry.create({ data: { workspace: ws, date, division: 'labour', direction: 'Outgoing', account: C.financeAccounts[0], party: s(companies.get(e.company)?.name) || 'Leads Global', client: order?.client ?? s(companies.get(e.company)?.name), country: order?.country ?? '', orderRef: order?.code ?? '',
          category: cat, amount, ref: s(e.reference), note: [cat !== e.category ? `V4 category: ${s(e.category, 60)}` : '', s(e.notes, 120)].filter(Boolean).join(' · ').slice(0, 190), orderId: order?.id ?? null, status: 'COMPLETED', importKey: `legacy-v4:e:${s(e.id, 50)}`, createdById: this.o.userId } })).id };
      });
    }
  }
  private async orderRef(id: number | undefined) {
    if (!id) return null;
    const o = await this.tx.order.findUnique({ where: { id }, select: { id: true, code: true, country: true, client: { select: { name: true } } } });
    return o ? { id: o.id, code: o.code, country: o.country, client: o.client.name } : null;
  }
  private async markLeadConverted(leadId: number, clientId: number, orderId: number) {
    const l = await this.tx.lead.findUnique({ where: { id: leadId }, include: { conversion: true, requirements: true } });
    if (!l) return;
    if (l.transferStatus !== 'TRANSFERRED') await this.tx.lead.update({ where: { id: l.id }, data: { transferStatus: 'TRANSFERRED', transferredAt: new Date(), sentAt: l.sentAt ?? new Date() } });
    if (!l.conversion) await this.tx.leadConversion.create({ data: { leadId: l.id, clientId, convertedById: this.o.userId, status: 'SUCCESS' } });
    const req = l.requirements.find((r) => !r.orderId);
    if (req) await this.tx.leadRequirement.update({ where: { id: req.id }, data: { orderId } }).catch(() => undefined); // one requirement ↔ one order
    await this.tx.leadTransferEvent.create({ data: { leadId: l.id, userId: this.o.userId, action: 'CONVERTED', status: 'OK', message: 'Converted in Recruitment ERP V4 (imported)' } });
  }
}

/** Throws with a readable message when a file is not one of the expected backups. */
export function checkShape(kind: 'crm' | 'erp' | 'cards', x: any) {
  if (!x || typeof x !== 'object') throw new Error(`${kind}: not a JSON object`);
  if (kind === 'crm' && !(Array.isArray(x.visits) && Array.isArray(x.companies))) throw new Error('crm: not a Marketing CRM V2 backup (needs companies and visits)');
  if (kind === 'erp' && !(Array.isArray(x.orders) && Array.isArray(x.companies) && Array.isArray(x.candidates))) throw new Error('erp: not a Recruitment ERP V4 backup (needs companies, orders and candidates)');
  if (kind === 'cards' && !(x.type === 'lgm-crm-cards' && Array.isArray(x.files))) throw new Error('cards: not a CRM visiting-card export (type lgm-crm-cards)');
}

class DryRun extends Error { constructor(public report: LegacyReport) { super('dry run'); } }
/** Imports CRM first (so V4 leads link to CRM visits), then ERP. With apply=false everything is rolled back and only the report is returned. */
export async function importLegacy(input: LegacyInput, o: LegacyOptions & { apply: boolean }): Promise<LegacyReport> {
  if (input.crm) checkShape('crm', input.crm);
  if (input.erp) checkShape('erp', input.erp);
  if (input.cards) checkShape('cards', input.cards);
  try {
    return await prisma.$transaction(async (tx) => {
      const im = new Importer(tx, { ...o, writeFiles: o.apply && o.writeFiles !== false });
      if (input.crm) await im.crm(input.crm, input.cards ?? null);
      if (input.erp) await im.erp(input.erp);
      const total = Object.values(im.report.counts).reduce((t, c) => t + c.created, 0);
      if (!o.apply) throw new DryRun(im.report);
      await tx.activityLog.create({ data: { workspace: o.workspace, userId: o.userId, text: `Legacy import: ${total} record(s) copied from ${[input.crm && 'Marketing CRM V2', input.erp && 'Recruitment ERP V4'].filter(Boolean).join(' and ')}`, action: 'LEGACY_IMPORT', app: '' } });
      return im.report;
    }, { timeout: 10 * 60_000, maxWait: 30_000 });
  } catch (e) {
    if (e instanceof DryRun) return e.report;
    throw e;
  }
}
export { PROCESS_STEPS };
