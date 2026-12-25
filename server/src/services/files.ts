import crypto from 'node:crypto';
import path from 'node:path';
import multer from 'multer';
import type { RequestHandler } from 'express';
import { fileTypeFromBuffer } from 'file-type';
import { prisma, type Tx } from '../db';
import { env } from '../env';
import { storage } from './storage';
import { badRequest } from '../lib/errors';
import { blobRefs } from './blobUploads';

const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 10 } });
/** multer (file in the request) followed by blobRefs (file uploaded to Vercel Blob first) — routes get req.file / req.files either way. */
const both = (first: RequestHandler, then: RequestHandler): RequestHandler => (req, res, next) =>
  first(req, res, (err?: unknown) => (err ? next(err) : then(req, res, next)));
export const upload = {
  single: (field: string) => both(parser.single(field), blobRefs(field, 1, 'single')),
  array: (field: string, max: number) => both(parser.array(field, max), blobRefs(field, max, 'array')),
};

// The real content type is detected from the file's bytes (magic numbers), not trusted from its name.
const KINDS: Record<string, Record<string, string>> = {
  image: { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' },
  cardImage: { 'image/jpeg': 'jpg', 'image/png': 'png' }, // V6 Daily Visits visiting cards: JPG / JPEG / PNG only
  jobOrderDoc: { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' }, // V6 Job Orders documents: PDF / JPG / JPEG / PNG
  document: { 'application/pdf': 'pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx', 'application/x-cfb': 'doc', 'application/rtf': 'rtf', 'application/vnd.oasis.opendocument.text': 'odt' },
};
const isText = (b: Buffer) => !b.subarray(0, 4096).includes(0);

export async function saveUpload(file: { buffer: Buffer; originalname: string }, ws: string, userId: number | null, kinds: string[] = ['image', 'document'], tx: Tx | typeof prisma = prisma) {
  if (!file?.buffer?.length) throw badRequest('Empty file');
  const allowed: Record<string, string> = Object.assign({}, ...kinds.map((k) => KINDS[k] || {}));
  const ft = await fileTypeFromBuffer(file.buffer);
  let mime: string; let ext: string;
  if (ft && allowed[ft.mime]) { mime = ft.mime === 'application/x-cfb' ? 'application/msword' : ft.mime; ext = allowed[ft.mime]; }
  else if (!ft && kinds.includes('document') && /\.txt$/i.test(file.originalname) && isText(file.buffer)) { mime = 'text/plain'; ext = 'txt'; }
  else throw badRequest(`File type not allowed: ${path.basename(file.originalname)}`);
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const storageKey = await storage.put(file.buffer, ext);
  const originalName = path.basename(file.originalname).replace(/[^\w.\- ()]/g, '_').slice(0, 180) || `file.${ext}`;
  return tx.fileObject.create({ data: { workspace: ws, storageKey, originalName, mime, size: file.buffer.length, sha256, uploadedById: userId } });
}

/**
 * Stores an upload and creates the records that reference it in ONE transaction. If the records cannot be written,
 * the transaction rolls back and the stored bytes are removed again, so no unreferenced file is left behind.
 */
export async function storeWithRecords<T>(
  upload: { buffer: Buffer; originalname: string }, ws: string, userId: number | null, kinds: string[],
  records: (tx: Tx, file: Awaited<ReturnType<typeof saveUpload>>) => Promise<T>,
): Promise<T> {
  let key: string | undefined;
  try {
    return await prisma.$transaction(async (tx) => {
      const file = await saveUpload(upload, ws, userId, kinds, tx);
      key = file.storageKey;
      return records(tx, file);
    }, { timeout: 30000 });
  } catch (e) {
    if (key) await storage.remove(key);
    throw e;
  }
}
