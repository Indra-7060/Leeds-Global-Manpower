/**
 * Roles. The three existing roles (md | nitija | staff) keep their meaning in the Next.js app and also work here.
 * Four new roles are for the CRM / ERP websites only; the Next.js app refuses them at login (see src/app/login/actions.ts).
 */
import { loginAllowedNow } from '../../../src/lib/login-scope';

export type Role = 'md' | 'nitija' | 'staff' | 'mkt_admin' | 'mkt_exec' | 'rec_admin' | 'rec_team' | 'dom_team' | 'fin_team';
export type App = 'CRM' | 'ERP';

/** User-facing names: the five V6.14 roles (Management, Sales, Corporate, Domestic, Finance); the internal codes are kept. */
export const ROLE_LABELS: Record<Role, string> = {
  md: 'Management',
  nitija: 'Management',
  staff: 'Corporate',
  mkt_admin: 'Sales — Admin',
  mkt_exec: 'Sales',
  rec_admin: 'Corporate — Admin',
  rec_team: 'Corporate',
  dom_team: 'Domestic',
  fin_team: 'Finance',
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
  // V6.14 roles (approved mapping): only the V6.14 screens, see server/src/services/v6Access.ts
  dom_team: [],
  fin_team: [],
};
export const APP_ROLES: Record<App, Role[]> = {
  CRM: ['md', 'nitija', 'mkt_admin', 'mkt_exec'],
  ERP: ['md', 'nitija', 'staff', 'rec_admin', 'rec_team'],
};
/** Roles that only use the V6.14 screens on the ERP website (no earlier ERP pages or data); see services/v6Access.ts. */
export const V6_ONLY_ROLES: Role[] = ['mkt_admin', 'mkt_exec', 'dom_team', 'fin_team'];
/**
 * Who may sign in to each website. One common sign-in leads everyone to the V6.14 screens on the ERP website, so the ERP also
 * accepts the V6-only roles (their access there is limited to /api/erp/v6, see routes/erp/index.ts). APP_ROLES still decides
 * the user lists and the earlier pages of each website.
 */
export const SIGN_IN_ROLES: Record<App, Role[]> = { CRM: APP_ROLES.CRM, ERP: [...APP_ROLES.ERP, ...V6_ONLY_ROLES] };
/** + for now only Management may sign in on Production (src/lib/login-scope.ts); every other account is kept as it is. */
export const canSignIn = (app: App, role: string) => SIGN_IN_ROLES[app].includes(role as Role) && loginAllowedNow(role);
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
