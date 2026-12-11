// Vercel previews (client demos): demo database and demo-only secrets before anything else runs (src/lib/preview-demo.ts).
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') (await import('./lib/preview-demo')).applyPreviewDemoEnv();
}
