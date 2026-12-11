import { z } from 'zod';

const blank = (v: unknown) => (v === '' ? undefined : v);
const bool = (d: string) => z.string().default(d).transform((v) => v !== 'false' && v !== '0');
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().default(4000),
  APP_TIMEZONE: z.string().default('Asia/Qatar'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().default(7),
  COOKIE_SECURE: bool('true'),
  CORS_ORIGINS: z.string().default('http://localhost:5173,http://localhost:5174'),
  /** Workspace used for users who may not switch ("live" in production; existing Next.js data model). */
  DEFAULT_WORKSPACE: z.enum(['demo', 'live']).default('live'),
  UPLOAD_DIR: z.string().default('./uploads'),
  /** Where uploads (visiting cards, CVs, documents) are kept: local disk, or private Vercel Blob storage (needs BLOB_READ_WRITE_TOKEN). */
  UPLOAD_DRIVER: z.preprocess(blank, z.enum(['disk', 'blob']).default('disk')),
  MAX_UPLOAD_MB: z.coerce.number().default(10),
  TRUST_PROXY: z.string().optional(),
  IMAP_HOST: z.string().default(''),
  IMAP_PORT: z.coerce.number().default(993),
  IMAP_SECURE: bool('true'),
  IMAP_USER: z.string().default(''),
  IMAP_PASSWORD: z.string().default(''),
  IMAP_MAILBOX: z.string().default('INBOX'),
  REMINDER_INTERVAL_SECONDS: z.coerce.number().default(60),
  // Shared with the Next.js app (validated in services/configCheck.ts at start-up; values are never logged):
  DATA_KEY: z.preprocess(blank, z.string().optional()),
  SESSION_SECRET: z.preprocess(blank, z.string().optional()),
  STORAGE_DRIVER: z.preprocess(blank, z.enum(['disk', 'db']).optional()),
  STORAGE_DIR: z.preprocess(blank, z.string().optional()),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => ` - ${i.path.join('.')}: ${i.message}`); // names and rules only, never values
  // Inside the Next.js app on Vercel the API runs embedded (LGM_API_EMBEDDED): fail the request, never the whole process.
  if (process.env.LGM_API_EMBEDDED) throw new Error(`Invalid CRM/ERP API configuration:\n${lines.join('\n')}`);
  console.error('Invalid environment configuration:');
  for (const l of lines) console.error(l);
  process.exit(1);
}
export const env = parsed.data;
/**
 * Allowed browser origins. On Vercel the CRM and ERP websites are served by the same deployment as the API (/crm, /erp), so
 * that deployment's own addresses are added from Vercel's system variables (production domain, branch and deployment URL).
 */
export const corsOrigins = [...new Set([
  ...env.CORS_ORIGINS.split(','),
  ...['VERCEL_PROJECT_PRODUCTION_URL', 'VERCEL_BRANCH_URL', 'VERCEL_URL'].map((k) => (process.env[k] ? `https://${process.env[k]}` : '')),
].map((s) => s.trim()).filter(Boolean))];
export const imapConfigured = Boolean(env.IMAP_HOST && env.IMAP_USER && env.IMAP_PASSWORD);
