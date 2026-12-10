import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { env } from '../src/env';
import { storeWithRecords } from '../src/services/files';
import { makeUser } from './helpers';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const onDisk = (key: string) => path.resolve(process.cwd(), env.UPLOAD_DIR, key);

describe('upload + records are atomic (no orphan files)', () => {
  it('removes the stored bytes and the file row when the records cannot be written', async () => {
    const u = await makeUser('rec_team');
    const name = `orphan-${Date.now()}.png`;
    let key = '';
    await expect(storeWithRecords({ buffer: png, originalname: name }, 'demo', u.id, ['image'], async (_tx, file) => { key = file.storageKey; expect(fs.existsSync(onDisk(key))).toBe(true); throw new Error('record failed'); })).rejects.toThrow('record failed');
    expect(key).not.toBe('');
    expect(await prisma.fileObject.count({ where: { originalName: name } })).toBe(0);
    expect(fs.existsSync(onDisk(key))).toBe(false);
  });
  it('keeps the file when the records are written', async () => {
    const u = await makeUser('rec_team');
    const name = `kept-${Date.now()}.png`;
    const f = await storeWithRecords({ buffer: png, originalname: name }, 'demo', u.id, ['image'], async (_tx, file) => file);
    expect(f.originalName).toBe(name);
    expect(await prisma.fileObject.count({ where: { id: f.id } })).toBe(1);
  });
  it('rejects content that does not match an allowed type before anything is stored', async () => {
    const u = await makeUser('rec_team');
    let called = false;
    await expect(storeWithRecords({ buffer: Buffer.from('MZ\x90\x00not an image'), originalname: 'x.png' }, 'demo', u.id, ['image'], async (_t, f) => { called = true; return f; })).rejects.toThrow();
    expect(called).toBe(false);
  });
});
