import { prisma } from '../db';
import { decryptBuffer, decryptText, sha256 } from '../lib/crypto';
import { readStoredFile, storageDriver } from './contractStore';

/**
 * Start-up checks for the settings this API SHARES with the Next.js app (same database):
 *   • the encryption key (DATA_KEY, or SESSION_SECRET as fallback) that protects sponsor QIDs and contract files, and
 *   • where contract files live (STORAGE_DRIVER disk | db, STORAGE_DIR).
 * A wrong value does not fail loudly on its own — files would only be unreadable later — so the API refuses to start in
 * production when the settings are missing/invalid or do not match the data already written. Secret values are never logged.
 */
export type ConfigEnv = Record<string, string | undefined>;

/** Static checks of the variables themselves (no database access). */
export function encryptionConfigIssues(e: ConfigEnv): string[] {
  const out: string[] = [];
  const prod = e.NODE_ENV === 'production';
  if (e.DATA_KEY) {
    const b = Buffer.from(e.DATA_KEY, 'base64');
    if (b.length !== 32 || b.toString('base64').replace(/=+$/, '') !== e.DATA_KEY.trim().replace(/=+$/, ''))
      out.push('DATA_KEY must be exactly 32 bytes, base64-encoded (use the SAME value as the Next.js app).');
  } else if (!e.SESSION_SECRET) {
    out.push(prod
      ? 'DATA_KEY (or SESSION_SECRET) is required in production: use the SAME value as the Next.js app, otherwise sponsor QIDs and contract files cannot be read by both applications.'
      : 'Neither DATA_KEY nor SESSION_SECRET is set: sponsor QIDs and contract files cannot be encrypted or read.');
  }
  if (e.STORAGE_DRIVER && !['disk', 'db'].includes(e.STORAGE_DRIVER)) out.push('STORAGE_DRIVER must be "disk" or "db".');
  if (prod && !e.STORAGE_DRIVER)
    out.push('STORAGE_DRIVER is required in production ("db" when the Next.js app runs on Vercel, so both applications read the same contract files).');
  return out;
}

/** Checks the CURRENT key and storage settings against data that already exists (written by either application). */
export async function verifyAgainstStoredData(): Promise<string[]> {
  const out: string[] = [];
  const qid = await prisma.domesticCase.findFirst({ where: { qidCipher: { not: null } }, orderBy: { id: 'desc' }, select: { code: true, qidCipher: true } });
  if (qid?.qidCipher) {
    try { decryptText(qid.qidCipher); } catch {
      out.push(`The encryption key does not match the data: sponsor QID of ${qid.code} cannot be decrypted. Set DATA_KEY / SESSION_SECRET to the values the Next.js app uses.`);
    }
  }
  const v = await prisma.contractVersion.findFirst({ orderBy: { id: 'desc' }, select: { workspace: true, storageKey: true, sha256: true, version: true, contract: { select: { code: true } } } });
  if (v) {
    let bytes: Buffer | null = null;
    try { bytes = await readStoredFile(v.storageKey); } catch {
      out.push(`Contract file ${v.contract.code} v${v.version} is not in the configured storage (STORAGE_DRIVER=${storageDriver()}). Use the same STORAGE_DRIVER / STORAGE_DIR as the Next.js app.`);
    }
    if (bytes) {
      try { if (sha256(decryptBuffer(bytes)) !== v.sha256) throw new Error('checksum'); } catch {
        out.push(`Contract file ${v.contract.code} v${v.version} cannot be decrypted with the configured key. Set DATA_KEY / SESSION_SECRET to the values the Next.js app uses.`);
      }
    }
  }
  return out;
}

/** Runs both checks. Production: exits on any problem. Elsewhere: prints warnings and continues (local data may be partial). */
export async function checkSharedConfig(e: ConfigEnv = process.env, log: Pick<Console, 'error' | 'warn'> = console): Promise<boolean> {
  const issues = encryptionConfigIssues(e);
  if (!issues.length) {
    try { issues.push(...(await verifyAgainstStoredData())); } catch { issues.push('Could not verify the encryption key / storage settings against the database.'); }
  }
  if (!issues.length) return true;
  const prod = e.NODE_ENV === 'production';
  for (const i of issues) (prod ? log.error : log.warn)(`[config] ${i}`);
  return !prod;
}
