import type { Tx } from '../db';
import { PROCESS_STEPS } from '../lib/constants';
import { index as stageIndex } from '../../../src/lib/domain/lifecycle';
import { candidateKey, candidatePrefix, canonicalCountry } from '../../../src/lib/domain/rules';
import { conflict } from '../lib/errors';
import { nextCode } from './numbering';

/** Furthest V4 step marked DONE → the matching stage of the existing 14-stage pipeline (an interview that is DONE means "Selected"). */
export function stageFromProcess(p: Record<string, any>): string | null {
  let stage: string | null = p.interviewDate || p.interviewStatus === 'IN_PROGRESS' ? 'Interview' : null;
  for (const s of PROCESS_STEPS) if (p[s.status] === 'DONE') stage = s.key === 'INTERVIEW' ? 'Selected' : s.stage;
  return stage;
}
export function currentStep(p: Record<string, any>): string {
  for (const s of PROCESS_STEPS) if (p[s.status] !== 'DONE') return s.key;
  return 'COMPLETE';
}
/**
 * V4 deriveStage(): the candidate's stage only ever moves FORWARD. Rejected candidates are left alone.
 * Writes a candidate_stages history row (same as the Next.js app) when it moves.
 */
export async function syncStage(tx: Tx, candidate: { id: number; status: string }, target: string | null, role: string, userId: number, detail?: string) {
  if (!target || candidate.status === 'Rejected') return candidate.status;
  if (stageIndex(target) <= stageIndex(candidate.status)) return candidate.status;
  await tx.candidate.update({ where: { id: candidate.id }, data: { status: target } });
  await tx.candidateStage.create({ data: { candidateId: candidate.id, stage: target, byRole: role.slice(0, 20), userId, detail: detail ?? null } });
  return target;
}
/** Revenue earned for a candidate according to the order's trigger (V4 earned()). */
export function earned(c: { status: string }, order: { ratePerHead: any; revenueTrigger: string } | null) {
  if (!order?.ratePerHead || c.status === 'Rejected') return 0;
  const i = stageIndex(c.status);
  const ok = (order.revenueTrigger === 'SELECTED' && i >= stageIndex('Selected')) || (order.revenueTrigger === 'ARRIVED' && i >= stageIndex('Arrived')) || (order.revenueTrigger === 'DEPLOYED' && i >= stageIndex('Joined'));
  return ok ? Number(order.ratePerHead) : 0;
}

/** Creates a candidate exactly like the Next.js app does (country-prefixed code, duplicate key, first stage history row). */
export async function createCandidate(tx: Tx, ws: string, role: string, userId: number, x: { name: string; passport?: string; clientId: number; clientName: string; orderId?: number | null; country: string; trade: string; agency?: string; phone?: string; email?: string; nationality?: string; dateOfBirth?: Date | null; passportExpiry?: Date | null; experience?: string; cvIntakeId?: number | null; status?: string }) {
  const dupKey = candidateKey({ passport: x.passport, name: x.name, client: x.clientName });
  const dup = await tx.candidate.findUnique({ where: { workspace_dupKey: { workspace: ws, dupKey } } });
  if (dup) throw conflict(`Duplicate of candidate ${dup.code} (${x.passport ? 'same passport' : 'same name and company'})`, { id: dup.id });
  const country = canonicalCountry(x.country);
  const code = await nextCode(tx, ws, 'candidate', candidatePrefix(country), (c) => tx.candidate.findUnique({ where: { workspace_code: { workspace: ws, code: c } } }));
  const c = await tx.candidate.create({ data: {
    workspace: ws, code, name: x.name, passport: x.passport ?? '', dupKey, clientId: x.clientId, orderId: x.orderId ?? null, country, trade: x.trade, agency: x.agency ?? '', status: x.status ?? 'CV Submitted',
    phone: x.phone ?? '', email: x.email ?? '', nationality: x.nationality ?? '', dateOfBirth: x.dateOfBirth ?? null, passportExpiry: x.passportExpiry ?? null, experience: x.experience ?? '', cvIntakeId: x.cvIntakeId ?? null,
  } });
  await tx.candidateStage.create({ data: { candidateId: c.id, stage: c.status, byRole: role.slice(0, 20), userId } });
  await tx.candidateProcess.create({ data: { workspace: ws, candidateId: c.id } });
  return c;
}
