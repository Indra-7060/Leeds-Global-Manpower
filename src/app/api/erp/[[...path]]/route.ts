import { after } from 'next/server';
import { forward, remindersIfDue } from '../../../../../server/src/embedded';

/** ERP API (server/src, Express) served by this Next.js app on Vercel — see server/src/embedded.ts. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handle(req: Request) {
  after(() => remindersIfDue().catch((e: Error) => console.error('reminder job failed:', e.message)));
  return forward(req);
}
export { handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE, handle as OPTIONS };
