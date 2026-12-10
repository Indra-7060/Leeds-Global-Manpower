import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { prisma } from '../db';
import { C } from '../../../src/lib/config';
import { decryptBuffer, encryptBuffer, sha256 } from '../lib/crypto';
import { AppError, badRequest, conflict, notFound } from '../lib/errors';

/**
 * Contract files — exact port of the Next.js storage (src/lib/repo/contracts.ts) so BOTH applications read and write the
 * same files: a new upload is always a NEW version (never overwritten); bytes are stored ENCRYPTED (AES-256-GCM, same
 * DATA_KEY via lib/crypto.ts) under the same storage key `<workspace>/<contract code>/v<n>-<uuid>.bin`; the SHA-256 of the
 * exact original bytes is kept and re-checked on every download / ZIP.
 *
 * Storage folder: STORAGE_DIR. Next.js runs with cwd = repo root and defaults to `<repo root>/storage`; this API runs with
 * cwd = server/, so the default (and any RELATIVE STORAGE_DIR) is resolved against the repo root, never `server/storage`.
 * Driver: STORAGE_DRIVER = disk | db (MySQL table stored_files); default db on Vercel, otherwise disk — same as Next.js.
 */
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const storageRoot = () => path.resolve(REPO_ROOT, process.env.STORAGE_DIR || 'storage');
export const storageDriver = (): 'disk' | 'db' => (process.env.STORAGE_DRIVER === 'db' || process.env.STORAGE_DRIVER === 'disk' ? process.env.STORAGE_DRIVER : process.env.VERCEL ? 'db' : 'disk');
/** Vercel rejects request bodies above ~4.5 MB, so the practical upload limit there is 4 MB (same rule as Next.js). */
export const uploadLimitMB = () => (process.env.VERCEL ? Math.min(C.v8.uploadMaxMB, 4) : C.v8.uploadMaxMB);
export const UPLOAD_EXTENSIONS: readonly string[] = C.v8.uploadExtensions;

function diskPath(key: string) {
  const root = storageRoot(), full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error('Invalid storage key');
  return full;
}
async function putFile(key: string, data: Buffer) {
  if (storageDriver() === 'db') { await prisma.storedFile.create({ data: { key, data: new Uint8Array(data), size: data.length } }); return; } // unique key: an existing file is never overwritten
  const full = diskPath(key); await mkdir(path.dirname(full), { recursive: true }); await writeFile(full, data, { flag: 'wx' });
}
async function getFile(key: string): Promise<Buffer> {
  if (storageDriver() === 'db') { const f = await prisma.storedFile.findUnique({ where: { key } }); if (!f) throw new Error('missing'); return Buffer.from(f.data); }
  return readFile(diskPath(key));
}
/** Only used to remove the file of a version whose database row could not be written (nothing references it). */
/** Raw (still encrypted) bytes of a stored file — used by the start-up configuration check. */
export const readStoredFile = (key: string) => getFile(key);
async function dropOrphan(key: string) {
  try { if (storageDriver() === 'db') await prisma.storedFile.deleteMany({ where: { key } }); else await unlink(diskPath(key)); } catch { /* already gone */ }
}

const MAGIC: Record<string, (b: Buffer) => boolean> = {
  pdf: (b) => b.subarray(0, 4).toString('latin1') === '%PDF',
  docx: (b) => b[0] === 0x50 && b[1] === 0x4b, xlsx: (b) => b[0] === 0x50 && b[1] === 0x4b,
  doc: (b) => b[0] === 0xd0 && b[1] === 0xcf,
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8, jpeg: (b) => b[0] === 0xff && b[1] === 0xd8,
  png: (b) => b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG',
};
const MIME: Record<string, string> = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
// eslint-disable-next-line no-control-regex
export const safeName = (n: string) => n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').slice(0, 150) || 'file';

/** Placeholder for a virus scanner (e.g. ClamAV), as in Next.js. Currently NO scanning is performed. Returning ok:false blocks the upload. */
async function scan(_buf: Buffer): Promise<{ ok: boolean; engine: string }> { return { ok: true, engine: 'none (not installed)' }; }

/** Validates, encrypts and stores one new version. Returns the created row. Messages are the Next.js ones. */
export async function addContractVersion(ws: string, userId: number, contract: { id: number; code: string }, file: { name: string; buf: Buffer }, note: string) {
  const name = safeName(file.name), ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (!UPLOAD_EXTENSIONS.includes(ext)) throw badRequest(`File type .${ext || '?'} is not allowed. Allowed: ${UPLOAD_EXTENSIONS.join(', ')}.`);
  if (!file.buf.length) throw badRequest('The file is empty.');
  if (file.buf.length > uploadLimitMB() * 1024 * 1024) throw badRequest(`File is larger than ${uploadLimitMB()} MB.`);
  if (!MAGIC[ext]?.(file.buf)) throw badRequest(`The content of “${name}” does not look like a real .${ext} file.`);
  const s = await scan(file.buf); if (!s.ok) throw badRequest('The file was blocked by the virus scan.');
  const max = await prisma.contractVersion.aggregate({ where: { contractId: contract.id }, _max: { version: true } });
  const version = (max._max.version ?? 0) + 1;
  const storageKey = `${ws}/${contract.code}/v${version}-${randomUUID()}.bin`;
  await putFile(storageKey, encryptBuffer(file.buf)); // never overwrites an existing file
  try {
    return await prisma.contractVersion.create({ data: { workspace: ws, contractId: contract.id, version, filename: name, mime: MIME[ext], size: file.buf.length, sha256: sha256(file.buf), storageKey, note: note.slice(0, 300), uploadedById: userId } });
  } catch {
    await dropOrphan(storageKey);
    throw conflict('Could not save this version (another upload may have run at the same moment). Please try again.');
  }
}

/** Decrypts one stored version of this workspace and verifies its checksum (the caller writes the audit row). */
export async function readContractVersion(ws: string, versionId: number) {
  const v = await prisma.contractVersion.findFirst({ where: { id: versionId, workspace: ws }, include: { contract: true } });
  if (!v) throw notFound('File not found.');
  let buf: Buffer;
  try { buf = decryptBuffer(await getFile(v.storageKey)); } catch { throw new AppError(500, 'The stored file could not be read or decrypted (missing file or wrong DATA_KEY).', 'STORAGE_ERROR'); }
  if (sha256(buf) !== v.sha256) throw new AppError(500, 'Integrity check failed — the stored file no longer matches its original checksum.', 'INTEGRITY_ERROR');
  return { buf, filename: v.filename, mime: v.mime || 'application/octet-stream', version: v.version, contract: v.contract };
}

/** ZIP of every version of every matching contract (one company, one sponsor, one division, or one contract). Archived ones included, as in Next.js. */
export async function zipContracts(ws: string, scope: { clientId?: number; caseId?: number; division?: string; contractId?: number }) {
  const where = { workspace: ws, ...(scope.clientId ? { clientId: scope.clientId } : {}), ...(scope.caseId ? { domesticCaseId: scope.caseId } : {}), ...(scope.division ? { division: scope.division } : {}), ...(scope.contractId ? { id: scope.contractId } : {}) };
  const contracts = await prisma.contract.findMany({ where, include: { versions: { orderBy: { version: 'asc' } }, client: true, domesticCase: true }, orderBy: { code: 'asc' } });
  const zip = new JSZip(); let files = 0;
  for (const c of contracts) {
    const folder = zip.folder(safeName(`${c.code}_${c.title}`))!;
    for (const v of c.versions) {
      let buf: Buffer;
      try { buf = decryptBuffer(await getFile(v.storageKey)); } catch { throw new AppError(500, `Could not read ${c.code} version ${v.version}.`, 'STORAGE_ERROR'); }
      if (sha256(buf) !== v.sha256) throw new AppError(500, `Integrity check failed for ${c.code} version ${v.version}.`, 'INTEGRITY_ERROR');
      folder.file(`v${v.version}_${safeName(v.filename)}`, buf); files++;
    }
  }
  if (!files) throw notFound('No uploaded contract files match.');
  const label = scope.contractId ? contracts[0]?.code : scope.clientId ? contracts[0]?.client?.name : scope.caseId ? contracts[0]?.domesticCase?.customer : scope.division ?? 'all';
  return { buf: await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }), name: safeName(`LGM_Contracts_${label ?? 'selection'}`) + '.zip', files, label: label ?? 'selection', code: scope.contractId ? contracts[0]?.code ?? '' : '' };
}
