import { prisma, type Tx } from '../db';
import { saveUpload } from './files';
import { storage } from './storage';

/**
 * Versioned documents of a candidate, CV-intake item, domestic case, corporate placement, demand letter or warranty case. A new upload of a category becomes the current version;
 * earlier versions are kept (isCurrent = false) and are never deleted, so the document history stays complete.
 */
export type DocOwner =
  | { candidateId: number } | { cvIntakeId: number }
  | { domesticCaseId: number } | { placementId: number } | { demandLetterId: number } | { warrantyCaseId: number };
type Meta = { title?: string; expiryDate?: Date | null; note?: string };

/** Locks the owner row so two uploads at the same moment cannot both become "current" with the same version number. */
async function lockOwner(tx: Tx, owner: DocOwner) {
  if ('candidateId' in owner) await tx.$queryRaw`SELECT id FROM candidates WHERE id = ${owner.candidateId} FOR UPDATE`;
  else if ('cvIntakeId' in owner) await tx.$queryRaw`SELECT id FROM cv_intake_items WHERE id = ${owner.cvIntakeId} FOR UPDATE`;
  else if ('domesticCaseId' in owner) await tx.$queryRaw`SELECT id FROM domestic_cases WHERE id = ${owner.domesticCaseId} FOR UPDATE`;
  else if ('placementId' in owner) await tx.$queryRaw`SELECT id FROM corporate_placements WHERE id = ${owner.placementId} FOR UPDATE`;
  else if ('demandLetterId' in owner) await tx.$queryRaw`SELECT id FROM demand_letters WHERE id = ${owner.demandLetterId} FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM warranty_cases WHERE id = ${owner.warrantyCaseId} FOR UPDATE`;
}

/**
 * Validates and stores the uploaded file, then adds it as the next version of `category` for the owner – all in one
 * transaction. If anything fails after the bytes were written, the stored file is removed again (no orphans).
 * `inTx` runs extra work in the same transaction (e.g. updating the intake item) and receives the new document.
 */
export async function uploadDocumentVersion<T = void>(
  ws: string, userId: number, owner: DocOwner, category: string, upload: { buffer: Buffer; originalname: string }, meta: Meta = {},
  inTx?: (tx: Tx, doc: Awaited<ReturnType<typeof addVersion>>, file: { originalName: string; size: number; mime: string }) => Promise<T>,
) {
  let storedKey: string | undefined;
  try {
    return await prisma.$transaction(async (tx) => {
      await lockOwner(tx, owner);
      const file = await saveUpload(upload, ws, userId, ['image', 'document'], tx);
      storedKey = file.storageKey;
      const doc = await addVersion(tx, ws, owner, category, file, meta, userId);
      const extra = inTx ? await inTx(tx, doc, file) : (undefined as T);
      return { doc, file, extra };
    });
  } catch (e) {
    if (storedKey) await storage.remove(storedKey);
    throw e;
  }
}

async function addVersion(tx: Tx, ws: string, owner: DocOwner, category: string, file: { id: number; originalName: string }, meta: Meta, userId: number) {
  const last = await tx.document.findFirst({ where: { ...owner, category }, orderBy: { version: 'desc' } });
  await tx.document.updateMany({ where: { ...owner, category, isCurrent: true }, data: { isCurrent: false } });
  return tx.document.create({ data: {
    workspace: ws, ...owner, category, title: meta.title || file.originalName, fileId: file.id, version: (last?.version ?? 0) + 1,
    expiryDate: meta.expiryDate ?? null, note: meta.note ?? '', uploadedById: userId,
  } });
}

/**
 * Copies every document version of a CV-intake item to the new candidate. The candidate's rows point at the same
 * stored files (nothing is duplicated on disk) and keep version, current flag, status, verification, expiry, note,
 * original uploader and upload time, so the history reads the same on the candidate page.
 */
export async function copyIntakeDocuments(tx: Tx, ws: string, cvIntakeId: number, candidateId: number) {
  const docs = await tx.document.findMany({ where: { cvIntakeId }, orderBy: [{ category: 'asc' }, { version: 'asc' }] });
  for (const d of docs) {
    await tx.document.create({ data: {
      workspace: ws, candidateId, category: d.category, title: d.title, fileId: d.fileId, version: d.version, isCurrent: d.isCurrent, status: d.status,
      expiryDate: d.expiryDate, verifiedById: d.verifiedById, verifiedAt: d.verifiedAt, note: d.note, uploadedById: d.uploadedById, createdAt: d.createdAt,
    } });
  }
  return docs.length;
}
