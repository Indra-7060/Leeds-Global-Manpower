import { simpleParser } from 'mailparser';
import { prisma } from '../db';
import { storeWithRecords } from './files';
import { attachmentText, guessFields } from './extract';

const CV_MIME = /pdf|msword|wordprocessingml|rtf|opendocument\.text|text\/plain|image\/(jpeg|png|webp|heic)/i;

/** Splits an mbox file into individual RFC-822 messages. */
export function splitMbox(buf: Buffer): Buffer[] {
  const text = buf.toString('latin1');
  const parts = text.split(/\r?\n(?=From [^\r\n]*\r?\n)/);
  return parts.map((p) => p.replace(/^From [^\r\n]*\r?\n/, '')).filter((p) => p.trim()).map((p) => Buffer.from(p.replace(/^>(>*From )/gm, '$1'), 'latin1'));
}

/**
 * Imports one e-mail: every CV-like attachment becomes a CV intake item ("Needs review") with extracted fields.
 * Duplicate messages are skipped (unique messageId, per attachment). Nothing is sent; no candidate is created automatically.
 */
export async function importEmail(raw: Buffer, ws: string, userId: number | null, source = 'Email attachment') {
  const mail = await simpleParser(raw);
  const msgId = (mail.messageId || '').slice(0, 200);
  const from = (mail.from?.value?.[0]?.address || '').slice(0, 190);
  const subject = (mail.subject || '').slice(0, 190);
  const out = { created: 0, duplicates: 0, skipped: 0, errors: [] as string[] };
  const atts = (mail.attachments || []).filter((a) => CV_MIME.test(a.contentType || '') && a.content?.length);
  if (!atts.length) { out.skipped++; return out; }
  for (const [i, a] of atts.entries()) {
    const key = msgId ? `${msgId}#${i}`.slice(0, 255) : null;
    if (key && (await prisma.cvIntakeItem.findUnique({ where: { messageId: key } }))) { out.duplicates++; continue; }
    try {
      await storeWithRecords({ buffer: a.content, originalname: a.filename || `attachment-${i + 1}` }, ws, userId, ['image', 'document'], async (tx, file) => {
      const text = await attachmentText(a.content, file.mime);
      const g = guessFields(text + '\n' + (mail.text || ''), file.originalName);
      const item = await tx.cvIntakeItem.create({ data: {
        workspace: ws, filename: file.originalName, size: file.size, type: file.originalName.split('.').pop()!.slice(0, 10).toLowerCase(), source, status: 'Needs review',
        extractedEmail: g.email || from, extractedPhone: g.phone, preview: text.slice(0, 1900), receivedAt: mail.date ?? new Date(),
        messageId: key, emailFrom: from, emailSubject: subject, fullName: g.fullName, passportNo: g.passportNo, nationality: g.nationality, position: g.position, experience: g.experience,
        extracted: g, importedById: userId,
      } });
      await tx.document.create({ data: { workspace: ws, category: 'CV', title: file.originalName, fileId: file.id, cvIntakeId: item.id, uploadedById: userId } });
      });
      out.created++;
    } catch (e: any) { out.errors.push(`${a.filename || 'attachment'}: ${e.message}`); }
  }
  return out;
}
