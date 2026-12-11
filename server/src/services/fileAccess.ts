import type { App } from '../lib/roles';
import { isCrmAdmin } from '../lib/auth';
import { can } from '../lib/roles';

/**
 * Record-level rules for opening a stored file. A file is only ever opened through a document that links it to a record,
 * and the record decides which website (and which user) may see it. The workspace check is done before this.
 *
 *  • Recruitment ERP: candidate documents, CV-intake files, order documents, V4-module documents (domestic cases,
 *    placements, demand letters, warranty cases) and company documents that are not
 *    marketing visiting cards. Visiting cards of CRM visits belong to the Marketing CRM.
 *  • Marketing CRM: visiting cards and company documents only – never candidate, CV-intake or order files.
 *    Executives (non-admins) additionally see only their own visits' cards, files they uploaded, or company files
 *    (unchanged rule).
 *  • A file that is not attached to any document is not opened by either website.
 */
export type FileDoc = {
  category: string; clientId: number | null; visitId: number | null; orderId: number | null; candidateId: number | null; cvIntakeId: number | null;
  domesticCaseId?: number | null; placementId?: number | null; demandLetterId?: number | null; warrantyCaseId?: number | null;
  visit?: { userId: number | null } | null;
};
type User = { id: number; role: string };
/** Document categories that hold a signed client contract. */
export const CONTRACT_CATEGORIES = ['DOMESTIC_CONTRACT', 'CORPORATE_CONTRACT'];

const isVisitCard = (d: FileDoc) => d.visitId != null || d.category === 'VISITING_CARD';
/** Recruitment-ERP records: candidates, CV intake, orders and the V4 modules (domestic cases, placements, demand letters, warranty cases). */
const isRecruitment = (d: FileDoc) => d.candidateId != null || d.cvIntakeId != null || d.orderId != null
  || d.domesticCaseId != null || d.placementId != null || d.demandLetterId != null || d.warrantyCaseId != null;
export const isErpDocument = (d: FileDoc) => isRecruitment(d) || (d.clientId != null && !isVisitCard(d));
export const isCrmDocument = (d: FileDoc) => !isRecruitment(d) && (d.visitId != null || d.clientId != null);

/** Returns null when the user may open the file, otherwise the reason it is refused. */
export function fileRefusal(app: App, user: User, file: { uploadedById: number | null; documents: FileDoc[] }): string | null {
  const docs = file.documents;
  if (!docs.length) return 'This file is not attached to any record';
  if (app === 'ERP') {
    const erp = docs.filter(isErpDocument);
    if (!erp.length) return 'This file belongs to the Marketing CRM';
    // Signed contracts (domestic / corporate) follow the Contracts module rule: erp.contracts.view (MD + Admin Manager).
    if (erp.every((d) => CONTRACT_CATEGORIES.includes(d.category)) && !can(user.role as any, 'erp.contracts.view')) return 'Only users with access to Contracts can open signed contracts';
    return null;
  }
  if (docs.some((d) => d.candidateId != null)) return 'Candidate documents are only available in the Recruitment ERP';
  const crm = docs.filter(isCrmDocument);
  if (!crm.length) return 'This file is only available in the Recruitment ERP';
  if (isCrmAdmin(user)) return null;
  const own = file.uploadedById === user.id || crm.some((d) => d.visit?.userId === user.id || d.clientId != null);
  return own ? null : 'You cannot open this file';
}

/** Matrix module a document belongs to (ERP side); contracts by category first. */
export function documentModule(d: FileDoc): string | null {
  if (CONTRACT_CATEGORIES.includes(d.category)) return 'contracts';
  if (d.candidateId != null) return 'candidates';
  if (d.cvIntakeId != null) return 'cv_inbox';
  if (d.warrantyCaseId != null) return 'warranty';
  if (d.demandLetterId != null) return 'demands';
  if (d.domesticCaseId != null) return 'domestic';
  if (d.placementId != null) return 'corporate';
  if (d.orderId != null) return 'orders';
  if (d.clientId != null) return 'clients';
  return null;
}
/** CRM side: visit cards and visit documents → "Visits & Follow-ups"; company documents → "Client CRM". */
export const crmDocumentModule = (d: FileDoc): string | null => (d.visitId != null ? 'visits' : d.clientId != null ? 'clients' : null);
/**
 * md / nitija / staff: a file is refused when EVERY record of that app it is attached to belongs to a module the Managing Director
 * closed for the role (Roles & Access). Only restricts; fileRefusal above still applies first. View only may open files.
 */
export function matrixFileRefusal(matrix: Record<string, string> | null, docs: FileDoc[], app: App = 'ERP'): string | null {
  if (!matrix) return null;
  const mods = app === 'ERP' ? docs.filter(isErpDocument).map(documentModule) : docs.filter(isCrmDocument).map(crmDocumentModule);
  if (mods.length && mods.every((m) => m && (matrix[m] ?? 'none') === 'none')) return 'Your role has no access to the module this file belongs to.';
  return null;
}
