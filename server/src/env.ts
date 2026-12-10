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
  console.error('Invalid environment configuration:');
  for (const i of parsed.error.issues) console.error(` - ${i.path.join('.')}: ${i.message}`);
  process.exit(1);
}
export const env = parsed.data;
export const corsOrigins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
export const imapConfigured = Boolean(env.IMAP_HOST && env.IMAP_USER && env.IMAP_PASSWORD);
