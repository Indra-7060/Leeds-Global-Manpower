import 'server-only';
import { redirect } from 'next/navigation';
import { can, type Workspace } from '@/lib/config';
import { prisma } from '@/lib/db';
import { createSession, getWorkspace, readSession, type Session } from './session';
import { verifiedUser } from './verify';

export { verifiedUser };

export interface Ctx { user: Session; ws: Workspace; mustChangePassword: boolean }

/** Every page and server action starts here. Re-checks the user in the database, so a disabled account loses access at once. */
export async function requireUser(): Promise<Ctx> {
  const u = await verifiedUser(await readSession());
  if (!u) redirect('/login');
  const { mustChangePassword, ...user } = u;
  return { user, ws: await getWorkspace(), mustChangePassword };
}

/** Server-side permission check (the UI also hides things, but THIS is what protects the data). */
export async function requirePermission(perm: string): Promise<Ctx> {
  const ctx = await requireUser();
  if (!can(ctx.user.role, perm)) redirect('/?denied=' + encodeURIComponent(perm));
  return ctx;
}

/** For route handlers: the verified, active user (or null → respond 401). Never redirects. */
export async function apiUser(): Promise<Ctx | null> {
  const u = await verifiedUser(await readSession());
  if (!u) return null;
  const { mustChangePassword, ...user } = u;
  return { user, ws: await getWorkspace(), mustChangePassword };
}

/** After the signed-in user changes their own password: issue a new cookie for the new password (all older cookies stop working). */
export async function renewSession(userId: number) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, name: true, email: true, passwordHash: true } });
  if (u) await createSession({ userId: u.id, role: u.role as Session['role'], name: u.name, email: u.email, passwordHash: u.passwordHash });
}
