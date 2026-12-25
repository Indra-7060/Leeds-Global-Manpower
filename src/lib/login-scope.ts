/**
 * Who may sign in right now (client decision, V6.14 production release): only the Management account, until the
 * independent employee logins are introduced. Other accounts are kept unchanged (not deleted, not deactivated): they are
 * refused at sign-in, and their open sessions end at the next request or refresh. Management previews the other four
 * roles inside the V6.14 interface ("Preview role").
 *
 * Applies to every sign-in path: the common sign-in page (ERP API), the Marketing CRM API and the Classic ERP (Next.js).
 * Active on Vercel Production; elsewhere only with LOGIN_MANAGEMENT_ONLY=1 (local testing). Preview (client demo) keeps
 * all roles. No 'server-only' import on purpose: the Express API imports it too.
 */
export const MANAGEMENT_LOGIN_ROLES = ['md'];

export const managementOnlyLogin = () => process.env.VERCEL_ENV === 'production' || process.env.LOGIN_MANAGEMENT_ONLY === '1';

export const loginAllowedNow = (role: string | null | undefined) => !managementOnlyLogin() || MANAGEMENT_LOGIN_ROLES.includes(String(role));

export const LOGIN_LIMITED_MESSAGE = 'Sign-in is currently limited to Management. Your account is kept and will be enabled when employee logins open.';
