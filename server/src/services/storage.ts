import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../env';

// Storage driver: put / stream / remove. Local disk (outside the web root, never served statically).
// An S3-compatible driver can implement the same functions for production (see documentation/PROJECT_ARCHITECTURE.md).
const root = () => path.resolve(process.cwd(), env.UPLOAD_DIR);
function safePath(key: string) {
  const r = root(); const p = path.resolve(r, key);
  if (!p.startsWith(r + path.sep)) throw new Error('Invalid storage key');
  return p;
}
export const storage = {
  async put(buffer: Buffer, ext: string) {
    const now = new Date();
    const key = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}${ext ? '.' + ext : ''}`;
    const p = safePath(key);
    await fsp.mkdir(path.dirname(p), { recursive: true });
    await fsp.writeFile(p, buffer, { mode: 0o600 });
    return key;
  },
  stream: (key: string) => fs.createReadStream(safePath(key)),
  async exists(key: string) { try { await fsp.access(safePath(key)); return true; } catch { return false; } },
  async remove(key: string) { try { await fsp.unlink(safePath(key)); } catch { /* already gone */ } },
};
