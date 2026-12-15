import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { Prisma } from '../db';
import { AppError } from './errors';

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route ${req.method} ${req.path}` } });
}
const isPrismaError = (err: any) =>
  err instanceof Prisma.PrismaClientKnownRequestError || err instanceof Prisma.PrismaClientUnknownRequestError || err instanceof Prisma.PrismaClientValidationError
  || err instanceof Prisma.PrismaClientRustPanicError || err instanceof Prisma.PrismaClientInitializationError || /^PrismaClient/.test(String(err?.name ?? ''));
/**
 * Logs an unexpected error. Prisma errors embed the query arguments in their message (password hashes, personal data, tokens),
 * so for them only name / code / the last message line (the actual reason, never the argument dump), truncated, are written.
 */
export function logUnexpected(err: any, req: { method?: string; originalUrl?: string }, label = '') {
  const where = `${req.method ?? ''} ${String(req.originalUrl ?? '').split('?')[0]}`.trim();
  if (isPrismaError(err)) {
    const reason = String(err?.message ?? '').split('\n').map((l) => l.trim()).filter(Boolean).pop() ?? '';
    console.error(`[${where}]${label ? ` ${label}` : ''} ${String(err?.name || 'PrismaError')}${err?.code ? ` ${err.code}` : ''}: ${reason.slice(0, 300)}`);
    return;
  }
  console.error(`[${where}]${label ? ` ${label}` : ''}`, err instanceof Error ? String(err.stack || `${err.name}: ${err.message}`).slice(0, 4000) : String(err).slice(0, 1000));
}
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
  if (err instanceof multer.MulterError) return res.status(400).json({ error: { code: 'UPLOAD_ERROR', message: err.code === 'LIMIT_FILE_SIZE' ? 'File is too large' : err.message } });
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') { // name the field when the unique index tells which one (e.g. a user's e-mail), so the form can mark it
      const where = `${JSON.stringify((err.meta as any)?.target ?? '')} ${err.message}`;
      const field = (['email', 'username', 'executiveNo'] as const).find((k) => where.includes(k));
      const label = { email: 'This e-mail', username: 'This username', executiveNo: 'This executive number' } as const;
      const message = field ? `${label[field]} is already used by another record.` : 'A record with the same unique value already exists';
      return res.status(409).json({ error: { code: 'DUPLICATE', message, ...(field ? { details: { [field]: message } } : {}) } });
    }
    if (err.code === 'P2025') return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Record not found' } });
    if (err.code === 'P2003') return res.status(409).json({ error: { code: 'IN_USE', message: 'This record is linked to other records and cannot be changed or deleted' } });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON' } });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: { code: 'TOO_LARGE', message: 'Request is too large' } });
  if (err instanceof Prisma.PrismaClientInitializationError) {
    logUnexpected(err, req, 'Database unavailable');
    return res.status(503).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database is temporarily unavailable. Please try again.' } });
  }
  logUnexpected(err, req);
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong. Please try again.' } });
}
