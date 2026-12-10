import { describe, it, expect, afterAll } from 'vitest';
import { prisma } from '../src/db';
import { clearWorkspaceData } from '../../src/lib/repo/seed';
import { makeUser, login, uid } from './helpers';

/** Regression: the Next.js "Clear workspace / Reset demo" action must also clear the CRM/ERP website tables (RESTRICT foreign keys). */
describe('Next.js clear-workspace with CRM/ERP website data', () => {
  afterAll(async () => { await prisma.$disconnect(); });
  it('removes the new records of that workspace and leaves the other workspace alone', async () => {
    const md = await makeUser('md');
    const LIVE = { 'X-Workspace': 'live' };
    const crm = await login('crm', md.username!); const erp = await login('erp', md.username!);
    const ci = await crm.post('/visits/check-in', { company: { name: `Clear Test ${uid()}` } }, LIVE);
    expect(ci.status).toBe(201);
    const co = await crm.agent.post(`/api/crm/visits/${ci.body.id}/check-out`).set('Authorization', `Bearer ${crm.token}`).set(LIVE)
      .send({ outcome: 'Requirement Received', contact: { name: 'HR Person' }, followUp: { type: 'WEEK_1' }, createLead: true, requirements: [{ trade: 'Cleaner', quantity: 2 }] });
    expect(co.status).toBe(200);
    const leadId = co.body.leads[0].id;
    await crm.post(`/leads/${leadId}/send`, {}, LIVE);
    const lead = (await erp.get(`/leads/${leadId}`, LIVE)).body;
    const conv = await erp.post(`/leads/${leadId}/convert`, { orders: [{ requirementId: lead.requirements[0].id, trade: 'Cleaner', qty: 2, country: 'Nepal' }] }, LIVE);
    expect(conv.status).toBe(201);
    const orderId = conv.body.orders[0].id;
    const ag = (await erp.post('/agencies', { name: `Clear Agency ${uid()}`, country: 'Nepal' }, LIVE)).body;
    const ao = (await erp.post('/finance/agency-orders', { agencyId: ag.id, orderId, quantity: 2, feePerHead: 100, orderDate: '2026-12-01' }, LIVE)).body;
    expect((await erp.post(`/finance/agency-orders/${ao.id}/payments`, { date: '2026-12-02', amount: 50, account: 'Cash' }, LIVE)).status).toBeLessThan(300);
    expect((await erp.post('/candidates', { orderId, name: 'Clear Candidate', passport: `C${uid()}`, country: 'Nepal' }, LIVE)).status).toBe(201);
    await prisma.legacyImport.create({ data: { workspace: 'live', source: 'ERP_V4', kind: 'order', legacyId: `clear-${uid()}`, entity: 'orders', entityId: orderId } });
    const demoBefore = await prisma.lead.count({ where: { workspace: 'demo' } });

    await clearWorkspaceData(prisma as any, 'live');

    const w = { workspace: 'live' };
    const left = await Promise.all([prisma.lead.count({ where: w }), prisma.leadRequirement.count({ where: w }), prisma.followUp.count({ where: w }), prisma.clientContact.count({ where: w }),
      prisma.agencyOrder.count({ where: w }), prisma.candidateProcess.count({ where: w }), prisma.order.count({ where: w }), prisma.client.count({ where: w }), prisma.agency.count({ where: w })]);
    expect(left).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await prisma.legacyImport.count({ where: w })).toBe(0);
    expect(await prisma.lead.count({ where: { workspace: 'demo' } })).toBe(demoBefore);
  });
});
