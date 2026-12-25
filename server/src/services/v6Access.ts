import type { Role } from '../lib/roles';
import { can } from '../lib/roles';

/**
 * Who may see and change what in the client's V6.14 screens (approved role mapping, Preview first).
 *
 *   Management  md, nitija                 every module, Audit History, Recycle Bin, the "Preview role" selector
 *   Sales       mkt_admin, mkt_exec        Sales CRM pages
 *   Corporate   staff, rec_admin, rec_team Overseas, Professional and Visa pages
 *   Domestic    dom_team                   Domestic Recruitment pages
 *   Finance     fin_team                   Finance & Accounts pages and the Weekly Report
 *
 * Existing restrictions kept inside each role:
 *   • Removing an entry (to the Recycle Bin) needs the role's admin right: md, nitija, rec_admin, mkt_admin, and the
 *     Domestic / Finance users (one team each). Operations staff, recruitment team and marketing executives cannot remove.
 *   • Restoring from the Recycle Bin: Management with the delete permission (as in the ERP).
 *   • Marketing executives see and change only the Sales entries they created or that are assigned to them (by user id), and
 *     only their own Sales Team row (read-only). Conversion requests are approved / rejected by Management only.
 */
export type V6Role = 'Management' | 'Sales' | 'Corporate' | 'Domestic' | 'Finance';

const ROLE_OF: Record<Role, V6Role> = {
  md: 'Management', nitija: 'Management',
  staff: 'Corporate', rec_admin: 'Corporate', rec_team: 'Corporate',
  mkt_admin: 'Sales', mkt_exec: 'Sales',
  dom_team: 'Domestic', fin_team: 'Finance',
};
export const v6Role = (role: string): V6Role | null => ROLE_OF[role as Role] ?? null;

const SALES = ['Sales CRM', 'Follow-up Reminders', 'Converted Clients', 'Sales Contacts', 'Sales Team'];
const CORPORATE = ['Clients', 'Job Orders', 'Agencies', 'Visa Processing', 'Flight & Deployment', 'Warranty', 'Interview Register', 'Visa Approvals',
  'Client Submissions', 'QVC Appointments', 'Agency Allocations', 'Candidate Sourcing', 'Local Requirements', 'Local CV Bank', 'Local Interviews',
  'Local Placements', 'Local Collections', 'Visa Candidates', 'reminderDone'];
const DOMESTIC = ['Domestic Recruitment', 'Domestic CV Bank', 'Domestic Sponsors', 'Domestic Agencies', 'Domestic Visa', 'Domestic Flights', 'Domestic Warranty',
  'Domestic Complaints', 'Domestic Payments', 'Domestic Replacements', 'Domestic Refunds'];
const FINANCE = ['Financial Terms', 'Payments', 'Expenses', 'Beneficiaries', 'cash69', 'payables11', 'revisions13', 'rates69', 'tradeRates13'];
const MASTERS = ['Nationality Master', 'Trade Master', 'Fee Master'];

/** Registers a role may change (its own modules). Management: all. */
const WRITE: Record<Exclude<V6Role, 'Management'>, string[]> = { Sales: SALES, Corporate: CORPORATE, Domestic: DOMESTIC, Finance: FINANCE };
/** Registers a role may only add to, as part of its own workflow. */
const CREATE_ONLY: Partial<Record<V6Role, string[]>> = {}; // Change #4: recruitment clients come from Management approval, not from Convert
/** Registers a role may read: its own, the masters for the form choices, and what its screens calculate from. */
const READ_EXTRA: Record<Exclude<V6Role, 'Management'>, string[]> = {
  Sales: ['Clients', ...MASTERS],
  Corporate: [...MASTERS],
  Domestic: [...MASTERS],
  Finance: ['Clients', 'Agencies', 'Job Orders', 'Agency Allocations', 'Visa Processing', 'Flight & Deployment', ...MASTERS],
};

export type V6Access = {
  role: V6Role;
  canRead: (register: string) => boolean;
  canWrite: (register: string) => boolean;
  canCreate: (register: string) => boolean;
  canRemove: boolean;
  canRestore: boolean;
  /** null = every entry; otherwise only entries created by this user (in these registers). */
  ownOnly: { userId: number; registers: string[] } | null;
};

export function v6Access(user: { id: number; role: string }): V6Access | null {
  const role = v6Role(user.role);
  if (!role) return null;
  const management = role === 'Management';
  const write = management ? null : new Set(WRITE[role]);
  const read = management ? null : new Set([...WRITE[role], ...READ_EXTRA[role], ...(CREATE_ONLY[role] ?? [])]);
  const createOnly = new Set(CREATE_ONLY[role] ?? []);
  // Marketing executives see the Sales Team (targets, performance) but only the Sales Admin / Management change it.
  const exec = user.role === 'mkt_exec';
  const admin = ['md', 'nitija', 'rec_admin', 'mkt_admin', 'dom_team', 'fin_team'].includes(user.role);
  return {
    role,
    canRead: (r) => !read || read.has(r),
    canWrite: (r) => (!write || write.has(r)) && !(exec && r === 'Sales Team'),
    canCreate: (r) => ((!write || write.has(r)) && !(exec && r === 'Sales Team')) || createOnly.has(r),
    canRemove: admin,
    canRestore: management && can(user.role as Role, 'erp.delete'),
    ownOnly: exec ? { userId: user.id, registers: SALES.filter((r) => r !== 'Sales Team') } : null,
  };
}
