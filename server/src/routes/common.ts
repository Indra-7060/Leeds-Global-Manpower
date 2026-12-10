import { Router } from 'express';
import { prisma } from '../db';
import { intId } from '../lib/http';
import { notFound, forbidden } from '../lib/errors';
import { isCrmAdmin } from '../lib/auth';
import { storage } from '../services/storage';
import type { App } from '../lib/roles';

/** Notifications + file download, shared by both websites. */
export function commonRouter(app: App) {
  const r = Router();
  r.get('/notifications', async (req, res) => {
    const items = await prisma.notification.findMany({ where: { userId: req.user.id, app }, orderBy: { createdAt: 'desc' }, take: 50 });
    const unread = await prisma.notification.count({ where: { userId: req.user.id, app, readAt: null } });
    res.json({ items, unread });
  });
  r.post('/notifications/read', async (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : null;
    await prisma.notification.updateMany({ where: { userId: req.user.id, app, readAt: null, ...(ids ? { id: { in: ids } } : {}) }, data: { readAt: new Date() } });
    res.json({ ok: true });
  });
  /** Streams a stored file after checking the user may see the document it belongs to. */
  r.get('/files/:id', async (req, res) => {
    const f = await prisma.fileObject.findFirst({ where: { id: intId(req.params.id), workspace: req.ws }, include: { documents: { include: { visit: { select: { userId: true } } } } } });
    if (!f) throw notFound('File not found');
    if (app === 'CRM' && !isCrmAdmin(req.user)) {
      const ok = f.uploadedById === req.user.id || f.documents.some((d) => d.visit?.userId === req.user.id || (d.clientId && !d.candidateId && !d.orderId));
      if (!ok) throw forbidden('You cannot open this file');
    }
    if (app === 'CRM' && f.documents.some((d) => d.candidateId)) throw forbidden('Candidate documents are only available in the Recruitment ERP');
    if (!(await storage.exists(f.storageKey))) throw notFound('The stored file is missing');
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${f.originalName.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=300');
    storage.stream(f.storageKey).pipe(res);
  });
  return r;
}
