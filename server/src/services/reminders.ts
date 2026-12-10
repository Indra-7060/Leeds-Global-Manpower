import { prisma } from '../db';
import { env } from '../env';
import { notifyUser } from './notify';
import { emitApp } from './sockets';
import { followLabel } from './followups';

/** Persistent reminders: every interval, due follow-ups that were not yet notified raise a notification (survives restarts). */
export async function runReminders(now = new Date()) {
  const due = await prisma.followUp.findMany({ where: { status: { in: ['PENDING', 'SNOOZED'] }, dueAt: { lte: now }, notifiedAt: null }, include: { client: { select: { name: true } } }, take: 500 });
  for (const f of due) {
    const claimed = await prisma.followUp.updateMany({ where: { id: f.id, notifiedAt: null }, data: { notifiedAt: now } }); // one notification even with several API instances
    if (!claimed.count) continue;
    await notifyUser(f.assignedToId, 'CRM', { type: 'FOLLOW_UP_DUE', title: `Follow-up due: ${f.client.name}`, body: `${followLabel(f.scheduleType)}${f.note ? ' – ' + f.note : ''}`, link: `/follow-ups?focus=${f.id}` });
  }
  if (due.length) emitApp('CRM', 'followup:changed', {});
  return due.length;
}
let timer: NodeJS.Timeout | null = null;
export function startReminders() {
  if (timer || env.NODE_ENV === 'test') return;
  timer = setInterval(() => { runReminders().catch((e) => console.error('reminder job failed:', e.message)); }, env.REMINDER_INTERVAL_SECONDS * 1000);
  timer.unref();
}
export const stopReminders = () => { if (timer) clearInterval(timer); timer = null; };
