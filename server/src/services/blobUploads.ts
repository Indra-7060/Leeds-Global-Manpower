import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { env } from '../env';
import { badRequest, notFound } from '../lib/errors';

/**
 * Browser → Vercel Blob uploads (UPLOAD_DRIVER=blob only).
 *
 * Vercel limits a request body to 4.5 MB, so on Vercel the websites upload a selected file straight to PRIVATE Blob storage
 * under incoming/<their user id>/ (one short-lived token per file, issued by blobUploadToken after the normal sign-in check)
 * and then call the usual upload route with a reference instead of the bytes. blobRefs() turns the references back into
 * the same `req.file` / `req.files` objects multer produces, so every route keeps its own permission checks, file-type
 * detection and record logic unchanged. The temporary copy is deleted as soon as it has been read.
 */
export const INCOMING = 'incoming/';
export const incomingPrefix = (userId: number) => `${INCOMING}${userId}/`;
const blob = () => import('@vercel/blob');

/** True when the reference is a path this user was allowed to upload to (no other user's files, no traversal). */
export const ownIncoming = (pathname: unknown, userId: number) =>
  typeof pathname === 'string' && pathname.startsWith(incomingPrefix(userId)) && !pathname.includes('..') && pathname.length < 400;

/** POST /api/<app>/uploads/blob-token — issues a client upload token (signed-in users only; path restricted to their own folder). */
export async function blobUploadToken(req: Request, res: Response) {
  if (env.UPLOAD_DRIVER !== 'blob') throw notFound('Direct uploads are not enabled on this server');
  const { handleUpload } = await import('@vercel/blob/client');
  const userId = req.user.id;
  const out = await handleUpload({
    request: req,
    body: req.body,
    onBeforeGenerateToken: async (pathname) => {
      if (!ownIncoming(pathname, userId)) throw badRequest('Invalid upload path');
      return { maximumSizeInBytes: env.MAX_UPLOAD_MB * 1024 * 1024, addRandomSuffix: true, validUntil: Date.now() + 10 * 60_000 };
    },
  });
  res.json(out);
}

type UploadedFile = Express.Multer.File;
/**
 * Runs after multer. If the form carries `__blob` references (JSON: { field, pathname, name }), reads those temporary blobs
 * into memory and sets req.file (mode 'single') or req.files (mode 'array') exactly like multer's memory storage.
 */
export function blobRefs(field: string, max: number, mode: 'single' | 'array', limitBytes = env.MAX_UPLOAD_MB * 1024 * 1024): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const raw = req.body?.__blob;
      if (raw === undefined) return next();
      delete req.body.__blob;
      if (env.UPLOAD_DRIVER !== 'blob') throw badRequest('Direct uploads are not enabled on this server');
      let refs: { field?: unknown; pathname?: unknown; name?: unknown }[];
      try { refs = (Array.isArray(raw) ? raw : [raw]).map((r) => JSON.parse(String(r))); } catch { throw badRequest('Invalid upload reference'); }
      const mine = refs.filter((r) => r && r.field === field);
      if (mine.length > max) throw badRequest(`Too many files (at most ${max}).`);
      if (mine.some((r) => !ownIncoming(r.pathname, req.user.id))) throw badRequest('Invalid upload reference');
      const b = await blob();
      const paths = mine.map((r) => r.pathname as string);
      const files: UploadedFile[] = [];
      try {
        for (const r of mine) {
          const g = await b.get(r.pathname as string, { access: 'private', useCache: false });
          if (!g || g.statusCode !== 200) throw badRequest('The uploaded file was not found. Please choose it again.');
          const buffer = Buffer.from(await new Response(g.stream).arrayBuffer());
          if (buffer.length > limitBytes) throw badRequest(`File is larger than ${Math.floor(limitBytes / 1048576)} MB.`);
          const originalname = String(r.name ?? 'file').replace(/[\\/]/g, '_').slice(0, 200) || 'file';
          files.push({ fieldname: field, originalname, encoding: '7bit', mimetype: g.blob.contentType || 'application/octet-stream', size: buffer.length, buffer } as UploadedFile);
        }
      } finally {
        await b.del(paths).catch(() => {}); // temporary copies only; the route stores its own copy under uploads/
      }
      if (mode === 'single') req.file = files[0];
      else req.files = files;
      next();
    } catch (e) { next(e); }
  };
}

/** Removes temporary uploads older than a day (a browser that uploaded but never submitted the form). Daily cron job. */
export async function sweepIncoming(olderThanMs = 86_400_000) {
  if (env.UPLOAD_DRIVER !== 'blob' || process.env.VERCEL_ENV === 'preview') return 0;
  const b = await blob();
  let cursor: string | undefined; let removed = 0;
  do {
    const page = await b.list({ prefix: INCOMING, cursor, limit: 1000 });
    const old = page.blobs.filter((x) => Date.now() - new Date(x.uploadedAt).getTime() > olderThanMs).map((x) => x.url);
    if (old.length) { await b.del(old); removed += old.length; }
    cursor = page.hasMore ? page.cursor : undefined;
  } while (cursor);
  return removed;
}
