import { ImapFlow } from 'imapflow';
import { env, imapConfigured } from '../env';
import { importEmail } from './emailImport';

/**
 * Optional mailbox sync. Only runs when IMAP_HOST / IMAP_USER / IMAP_PASSWORD are set in the server environment.
 * Reads unseen messages (read-only use of the mailbox: messages are only flagged \\Seen). NOT tested against a real mailbox yet.
 */
export async function mailboxStatus() {
  return { configured: imapConfigured, host: imapConfigured ? env.IMAP_HOST : null, mailbox: env.IMAP_MAILBOX };
}
export async function syncMailbox(ws: string, userId: number, limit = 50) {
  if (!imapConfigured) throw Object.assign(new Error('Mailbox is not configured on the server (IMAP_* settings).'), { status: 400 });
  const client = new ImapFlow({ host: env.IMAP_HOST, port: env.IMAP_PORT, secure: env.IMAP_SECURE, auth: { user: env.IMAP_USER, pass: env.IMAP_PASSWORD }, logger: false });
  const total = { messages: 0, created: 0, duplicates: 0, skipped: 0, errors: [] as string[] };
  await client.connect();
  const lock = await client.getMailboxLock(env.IMAP_MAILBOX);
  try {
    const uids = ((await client.search({ seen: false }, { uid: true })) || []).slice(0, limit);
    for (const uid of uids) {
      const msg = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!msg || !msg.source) continue;
      const r = await importEmail(msg.source as Buffer, ws, userId, 'Email attachment');
      total.messages++; total.created += r.created; total.duplicates += r.duplicates; total.skipped += r.skipped; total.errors.push(...r.errors);
      await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
    }
  } finally { lock.release(); await client.logout(); }
  return total;
}
