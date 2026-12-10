/**
 * Roles. The three existing roles (md | nitija | staff) keep their meaning in the Next.js app and also work here.
 * Four new roles are for the CRM / ERP websites only; the Next.js app refuses them at login (see src/app/login/actions.ts).
 */
export type Role = 'md' | 'nitija' | 'staff' | 'mkt_admin' | 'mkt_exec' | 'rec_admin' | 'rec_team';
export type App = 'CRM' | 'ERP';

export const ROLE_LABELS: Record<Role, string> = {
  md: 'Managing Director (Super Admin)',
  nitija: 'Admin Manager',
  staff: 'Operations Staff (Recruitment)',
  mkt_admin: 'Marketing Admin',
  mkt_exec: 'Marketing Executive',
  rec_admin: 'Recruitment Admin',
  rec_team: 'Recruitment Team',
};
export const LEGACY_ROLES: Role[] = ['md', 'nitija', 'staff'];

// V4 modules: contracts = md + nitija (Next.js contracts.view/manage, V8-Q1; rec_admin pending client question G1/K1);
// refund decisions = md only ('erp.refund.approve', Next.js refund.approve); assigning tasks to others = ERP administrators.
const P: Record<Role, string[]> = {
  md: ['*'],
  nitija: ['crm.access', 'crm.admin', 'crm.reports', 'crm.users.manage', 'lead.send', 'erp.access', 'erp.admin', 'erp.finance', 'erp.users.manage', 'lead.convert', 'erp.delete', 'workspace.switch', 'erp.contracts.view', 'erp.contracts.manage', 'erp.tasks.assign'],
  staff: ['erp.access', 'lead.convert'],
  mkt_admin: ['crm.access', 'crm.admin', 'crm.reports', 'crm.users.manage', 'lead.send'],
  mkt_exec: ['crm.access', 'lead.send'],
  rec_admin: ['erp.access', 'erp.admin', 'erp.finance', 'erp.users.manage', 'lead.convert', 'erp.delete', 'erp.tasks.assign'],
  rec_team: ['erp.access', 'lead.convert'],
};
export const APP_ROLES: Record<App, Role[]> = {
  CRM: ['md', 'nitija', 'mkt_admin', 'mkt_exec'],
  ERP: ['md', 'nitija', 'staff', 'rec_admin', 'rec_team'],
};
/** Which roles an administrator may create or edit, per website. */
export const MANAGEABLE: Record<App, Partial<Record<Role, Role[]>>> = {
  CRM: { md: ['mkt_admin', 'mkt_exec'], nitija: ['mkt_admin', 'mkt_exec'], mkt_admin: ['mkt_exec'] },
  ERP: { md: ['rec_admin', 'rec_team', 'staff'], nitija: ['rec_admin', 'rec_team', 'staff'], rec_admin: ['rec_team'] },
};
export const isRole = (r: unknown): r is Role => typeof r === 'string' && r in P;
export function can(role: string | undefined, perm: string): boolean {
  if (!isRole(role)) return false;
  return P[role].includes('*') || P[role].includes(perm);
}
/** Permissions only the Managing Director ('*') holds; listed so they are reported to the websites too. */
const MD_ONLY = ['erp.refund.approve'];
export const permissionsFor = (role: string) => (isRole(role) ? (P[role].includes('*') ? [...Object.values(P).flat(), ...MD_ONLY].filter((v, i, a) => v !== '*' && a.indexOf(v) === i) : P[role]) : []);
