import { z } from 'zod';
import { badRequest } from './errors';

// Form-friendly helpers. Optional text becomes '' (the existing tables use NOT NULL DEFAULT '' text columns).
const blank = (v: unknown) => (typeof v === 'string' && v.trim() === '' ? undefined : v);
export const optStr = (max = 255) => z.preprocess((v) => (v === null ? undefined : v), z.string().trim().max(max).optional());
export const reqStr = (max = 255) => z.string({ message: 'Required' }).trim().min(1, 'Required').max(max);
export const optEmail = () => z.preprocess(blank, z.string().trim().max(190).email('Invalid e-mail').optional());
export const optDate = () => z.preprocess((v) => (v === null ? undefined : blank(v)), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional());
export const nullDate = () => z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional());
export const reqDate = () => z.string({ message: 'Required' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));
export const optNum = (min = 0) => z.preprocess(num, z.number({ message: 'Must be a number' }).min(min).nullable().optional());
export const optInt = (min = 0) => z.preprocess(num, z.number({ message: 'Must be a number' }).int().min(min).nullable().optional());
export const reqInt = (min = 1) => z.coerce.number({ message: 'Required' }).int().min(min);
export const optId = () => optInt(1);
export const optCoord = () => z.preprocess(num, z.number().min(-180).max(180).nullable().optional());
export const time = () => z.string().regex(/^\d{2}:\d{2}$/, 'Use HH:MM');

/** zod's own wording ("Too small: expected number to be >=0") in plain words; messages written in the schemas are kept. */
function plain(i: z.core.$ZodIssue): string {
  const m = i.message; const x: any = i;
  if (i.code === 'too_small' && /^Too small/.test(m) && x.origin === 'number') return x.minimum === 0 ? 'Cannot be negative.' : `Must be at least ${x.minimum}.`;
  if (i.code === 'too_big' && /^Too big/.test(m) && x.origin === 'number') return `Must be at most ${x.maximum}.`;
  if (i.code === 'too_big' && /^Too big/.test(m) && x.origin === 'string') return `Too long (at most ${x.maximum} characters).`;
  if (i.code === 'invalid_type' && /^Invalid input: expected number/.test(m)) return 'Enter a number.';
  return m;
}
export function parse<T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const fields: Record<string, string> = {};
    for (const i of r.error.issues) fields[i.path.join('.') || '_'] = plain(i);
    throw badRequest('Please correct the highlighted fields', fields);
  }
  return r.data;
}
/** Drops undefined keys so Prisma updates only what was sent. */
export function defined<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
