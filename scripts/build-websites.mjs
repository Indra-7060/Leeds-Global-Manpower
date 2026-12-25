// Builds the Marketing CRM and Recruitment ERP websites (apps/crm, apps/erp) into public/crm and public/erp, so the same
// Vercel deployment serves them at /crm and /erp next to the Next.js app and their API (/api/crm, /api/erp). Same origin:
// the refresh cookie (SameSite=Strict) works without a separate domain. public/crm and public/erp are generated (git-ignored).
// On Vercel (VERCEL=1 or UPLOAD_DRIVER=blob) the sites poll for changes and upload files straight to Vercel Blob.
import { execSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const apps = join(root, 'apps');
const run = (cmd, env = {}) => execSync(cmd, { cwd: apps, stdio: 'inherit', env: { ...process.env, ...env } });

if (!existsSync(join(apps, 'node_modules')) || process.env.VERCEL) run('npm ci --include=dev --no-audit --no-fund');
const onVercel = !!process.env.VERCEL || process.env.UPLOAD_DRIVER === 'blob';
for (const site of ['crm', 'erp']) {
  const out = join(root, 'public', site);
  rmSync(out, { recursive: true, force: true });
  run(`npm run build -w ${site}`, {
    VITE_BASE: `/${site}/`,
    VITE_OUT_DIR: out,
    VITE_API_URL: '', // same origin
    VITE_REALTIME: onVercel ? 'poll' : (process.env.VITE_REALTIME ?? ''),
    VITE_UPLOAD_MODE: process.env.UPLOAD_DRIVER === 'blob' ? 'blob' : '',
    // Production keeps the earlier ERP reachable from the common sign-in page (next.config.ts: /login?classic=1)
    VITE_CLASSIC_ERP: process.env.VERCEL_ENV === 'production' ? '1' : (process.env.VITE_CLASSIC_ERP ?? ''),
    // Production: the V6.14 screens drop the prototype's demonstration notes (live data)
    VITE_PRODUCTION: process.env.VERCEL_ENV === 'production' ? '1' : (process.env.VITE_PRODUCTION ?? ''),
  });
}
