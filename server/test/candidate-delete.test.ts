import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/db';
import { login, makeUser, uid } from './helpers';

const pdf = () => Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
describe('candidate hard delete never takes linked records with it', () => {
  let admin: any, team: any, orderId: number;
  beforeAll(async () => {
    const a = await makeUser('rec_admin'); admin = await login('erp', a.username!);
    const t = await makeUser('rec_team'); team = await login('erp', t.username!);
    const c = await admin.post('/companies', { name: `Del Co ${uid()}`, city: 'Doha' }); expect(c.status).toBe(201);
    const o = await admin.post('/orders', { clientId: c.body.id, trade: 'Mason', qty: 2, country: 'Nepal' }); expect(o.status).toBe(201);
    orderId = o.body.id;
  });
  const newCand = async () => { const r = await admin.post('/candidates', { orderId, name: `Del Cand ${uid()}`, country: 'Nepal' }); expect(r.status).toBe(201); return r.body; };

  it('only administrators may delete', async () => {
    const c = await newCand();
    expect((await team.del(`/candidates/${c.id}`)).status).toBe(403);
  });
  it('a clean candidate can still be deleted and the delete is audited', async () => {
    const c = await newCand();
    expect((await admin.del(`/candidates/${c.id}`)).status).toBe(200);
    expect(await prisma.candidate.count({ where: { id: c.id } })).toBe(0);
    expect(await prisma.activityLog.count({ where: { action: 'CANDIDATE_DELETED', entityId: String(c.id) } })).toBe(1);
  });
  it('is refused while documents exist, keeping every version', async () => {
    const c = await newCand();
    const up = await admin.agent.post(`/api/erp/candidates/${c.id}/documents`).set('Authorization', `Bearer ${admin.token}`).field('category', 'PASSPORT').attach('file', pdf(), 'passport.pdf');
    expect(up.status).toBe(201);
    const del = await admin.del(`/candidates/${c.id}`);
    expect(del.status).toBe(409);
    expect(del.body.error.message).toMatch(/document version/);
    expect(await prisma.document.count({ where: { candidateId: c.id } })).toBe(1);
  });
});
