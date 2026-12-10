import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';

/**
 * Port of src/lib/crypto.ts (Next.js) for the API server – SAME algorithm and SAME key, so sponsor QIDs and contract
 * files encrypted by either application can be read by the other. AES-256-GCM, blob = iv(12) | tag(16) | ciphertext.
 * Key: DATA_KEY (base64, 32 bytes) if set, otherwise scrypt(SESSION_SECRET, 'lgm-erp-data-key'). Never log either.
 */
let cached: Buffer | null = null;
function key(): Buffer {
  if (cached) return cached;
  const k = process.env.DATA_KEY;
  if (k) { const b = Buffer.from(k, 'base64'); if (b.length !== 32) throw new Error('DATA_KEY must be 32 bytes, base64-encoded.'); return (cached = b); }
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('Set DATA_KEY (or SESSION_SECRET) to enable encryption.');
  return (cached = scryptSync(secret, 'lgm-erp-data-key', 32));
}
export function encryptBuffer(plain: Buffer): Buffer {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
}
export function decryptBuffer(blob: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key(), blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}
export const encryptText = (s: string) => encryptBuffer(Buffer.from(s, 'utf8')).toString('base64');
export const decryptText = (b64: string) => decryptBuffer(Buffer.from(b64, 'base64')).toString('utf8');
export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
export const mask = (last: string) => (last ? '••••••' + last : '—');
