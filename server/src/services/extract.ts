import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';

/** Plain text of a CV attachment (PDF / DOCX / TXT). Best effort — never throws. */
export async function attachmentText(buf: Buffer, mime: string): Promise<string> {
  try {
    if (mime === 'application/pdf') { const pdf = await getDocumentProxy(new Uint8Array(buf)); const { text } = await extractText(pdf, { mergePages: true }); return String(text).slice(0, 50000); }
    if (mime.includes('wordprocessingml')) return (await mammoth.extractRawText({ buffer: buf })).value.slice(0, 50000);
    if (mime.startsWith('text/')) return buf.toString('utf8').slice(0, 50000);
  } catch { /* unreadable / scanned file: fields stay blank for manual review */ }
  return '';
}
export function nameFromFile(filename: string) {
  return filename.replace(/\.[a-z0-9]+$/i, '').replace(/[_\-.]+/g, ' ').replace(/\b(cv|resume|curriculum vitae|biodata|bio data)\b/gi, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}
/** Heuristic field guesses — every value is shown to a person for review before a candidate is created. */
export function guessFields(text: string, filename: string) {
  const t = text.replace(/\r/g, '');
  const pick = (re: RegExp) => (t.match(re)?.[1] || '').trim();
  const email = (t.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) || [''])[0];
  const phone = (t.match(/(\+?\d[\d\s-]{7,16}\d)/)?.[1] ?? '').replace(/\s+/g, ' ');
  const passportNo = pick(/passport\s*(?:no\.?|number|#)?\s*[:\-]?\s*([A-Z]{1,2}\d{6,8})/i) || (t.match(/\b([A-Z]\d{7}|[A-Z]{2}\d{7})\b/)?.[1] ?? '');
  const name = pick(/(?:^|\n)\s*(?:full\s*)?name\s*[:\-]\s*([A-Za-z .'-]{3,80})/i) || nameFromFile(filename);
  const nationality = pick(/nationality\s*[:\-]\s*([A-Za-z ]{3,40})/i);
  const position = pick(/(?:position|post|applied\s*for|trade|designation)\s*(?:applied\s*for)?\s*[:\-]\s*([A-Za-z /&-]{2,80})/i);
  const experience = pick(/(\d{1,2}\+?\s*(?:years?|yrs?)(?:\s+of)?\s+experience[^\n]{0,60})/i);
  return { fullName: name.slice(0, 160), email: email.slice(0, 190), phone: phone.slice(0, 40), passportNo: passportNo.slice(0, 30), nationality: nationality.slice(0, 80), position: position.slice(0, 120), experience: experience.slice(0, 160) };
}
