import { dailyJobs } from '../../../../../server/src/embedded';

/**
 * Daily Vercel cron (vercel.json): CRM follow-up reminders that no user activity triggered, and removal of abandoned
 * temporary uploads. Vercel sends "Authorization: Bearer <CRON_SECRET>"; anything else is refused.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return new Response('Unauthorized', { status: 401 });
  return Response.json({ ok: true, ...(await dailyJobs()) });
}
