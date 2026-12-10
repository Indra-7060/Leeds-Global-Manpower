import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { createCipheriv, randomBytes } from 'node:crypto';
import { prisma } from '../src/db';
import { encryptText } from '../src/lib/crypto';
import { checkSharedConfig, encryptionConfigIssues, verifyAgainstStoredData } from '../src/services/configCheck';

const KEY = crypto.randomBytes(32).toString('base64');
const silent = { error: () => {}, warn: () => {} };

/** Same blob layout as lib/crypto.ts but with a DIFFERENT key — what a misconfigured second app would have written. */
function foreignCipher(text: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', randomBytes(32), iv);
  const body = Buffer.concat([c.update(Buffer.from(text, 'utf8')), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

describe('H2 · shared encryption / storage configuration', () => {
  it('production requires a key and an explicit storage driver', () => {
    expect(encryptionConfigIssues({ NODE_ENV: 'production' }).join(' ')).toMatch(/DATA_KEY .*required in production/);
    expect(encryptionConfigIssues({ NODE_ENV: 'production', DATA_KEY: KEY }).join(' ')).toMatch(/STORAGE_DRIVER is required/);
    expect(encryptionConfigIssues({ NODE_ENV: 'production', DATA_KEY: KEY, STORAGE_DRIVER: 'db' })).toEqual([]);
    expect(encryptionConfigIssues({ NODE_ENV: 'production', SESSION_SECRET: 'x'.repeat(40), STORAGE_DRIVER: 'disk' })).toEqual([]);
  });
  it('rejects a malformed DATA_KEY or driver, and never echoes the secret', () => {
    const bad = 'not-a-32-byte-key';
    const issues = encryptionConfigIssues({ NODE_ENV: 'development', DATA_KEY: bad, STORAGE_DRIVER: 'cloud' });
    expect(issues.join(' ')).toMatch(/32 bytes/);
    expect(issues.join(' ')).toMatch(/STORAGE_DRIVER must be/);
    expect(issues.join(' ')).not.toContain(bad);
  });
  it('detects a key that does not match data written by the other application, and passes with the right key', async () => {
    const ws = 'demo';
    const n = Date.now();
    const bad = await prisma.domesticCase.create({ data: { workspace: ws, code: `CFG-${n}-A`, customer: 'Config check', origin: 'Test', qidCipher: foreignCipher('12345678') } as any });
    const issues = await verifyAgainstStoredData();
    expect(issues.join(' ')).toMatch(/cannot be decrypted/);
    expect(issues.join(' ')).toContain(bad.code);
    let logged = '';
    expect(await checkSharedConfig({ ...process.env, NODE_ENV: 'production', STORAGE_DRIVER: process.env.STORAGE_DRIVER }, { error: (m: string) => { logged += m; }, warn: () => {} })).toBe(false);
    expect(logged).toMatch(/does not match/);
    expect(logged).not.toContain(process.env.DATA_KEY!);
    expect(await checkSharedConfig({ ...process.env, NODE_ENV: 'development' }, silent)).toBe(true); // development only warns
    const good = await prisma.domesticCase.create({ data: { workspace: ws, code: `CFG-${n}-B`, customer: 'Config check', origin: 'Test', qidCipher: encryptText('87654321') } as any });
    expect((await verifyAgainstStoredData()).filter((i) => i.includes('sponsor QID'))).toEqual([]);
    await prisma.domesticCase.deleteMany({ where: { id: { in: [bad.id, good.id] } } });
  });
});
