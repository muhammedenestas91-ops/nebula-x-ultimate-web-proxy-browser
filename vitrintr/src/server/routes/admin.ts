// Yönetim API'si: her rota yetki tablosundan izin ister; personel için MFA (üretimde) zorunlu.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError } from '../errors.ts';
import { requirePerm } from './api.ts';
import type { Permission } from '../../shared/permissions.ts';
import { categoryInputSchema, dealInputSchema, dealStatusSchema, factUpdateSchema, storeInputSchema, storeStatusSchema } from '../../shared/schemas.ts';
import {
  adminGetDeal, adminGetStore, adminListCategories, adminListDeals, adminListReviews, adminListStores, adminListSubmissions, adminListUsers, adminOverview,
  auditList, exportCatalog, importCatalog, IMPORT_MAX_BYTES, moderateReview, rollbackStore, saveCategory, saveDeal, saveStore, setDealStatus, setStoreStatus,
  setUserRole, updateFact, updateSubmission,
} from '../repo/admin.ts';
import { audit } from '../audit.ts';
import { z } from 'zod';

export function registerAdminApi(app: FastifyInstance) {
  const db = app.db;
  const guard = (req: FastifyRequest, perm: Permission) => {
    try {
      requirePerm(req, 'admin.access');
      requirePerm(req, perm);
    } catch (e) {
      if (req.ctx.user) audit(db, req.ctx.now, { id: req.ctx.user.id, role: req.ctx.user.role }, `denied:${perm}`, { type: 'route', id: req.routeOptions.url }, 'denied');
      throw e;
    }
    if (app.cfg.requireStaffMfa && !req.ctx.user!.mfaPassed) throw new ApiError(403, 'mfa_required', 'Yönetim paneli için çok faktörlü doğrulama gerekli.');
    return { id: req.ctx.user!.id, role: req.ctx.user!.role };
  };
  const P = (req: FastifyRequest) => req.params as Record<string, string>;
  const Q = (req: FastifyRequest) => req.query as Record<string, string>;

  app.get('/api/v1/admin/overview', async (req) => { guard(req, 'analytics.read'); return adminOverview(db, req.ctx.now); });

  // Mağazalar
  app.get('/api/v1/admin/stores', async (req) => { guard(req, 'store.edit'); return { items: adminListStores(db, req.ctx.now, Q(req)) }; });
  app.get('/api/v1/admin/stores/:id', async (req) => { guard(req, 'store.edit'); return adminGetStore(db, P(req).id); });
  app.post('/api/v1/admin/stores', async (req, reply) => { const a = guard(req, 'store.edit'); return reply.code(201).send(saveStore(db, a, req.ctx.now, storeInputSchema.parse(req.body))); });
  app.put('/api/v1/admin/stores/:id', async (req) => { const a = guard(req, 'store.edit'); return saveStore(db, a, req.ctx.now, storeInputSchema.parse(req.body), P(req).id); });
  app.post('/api/v1/admin/stores/:id/status', async (req) => {
    const b = storeStatusSchema.parse(req.body);
    const a = guard(req, b.status === 'published' || b.status === 'paused' || b.status === 'archived' ? 'store.publish' : 'store.edit');
    return setStoreStatus(db, a, req.ctx.now, P(req).id, b.status, b.version);
  });
  app.put('/api/v1/admin/stores/:id/facts', async (req) => { const a = guard(req, 'fact.verify'); return updateFact(db, a, req.ctx.now, P(req).id, factUpdateSchema.parse(req.body) as any); });
  app.post('/api/v1/admin/stores/:id/rollback', async (req) => {
    const a = guard(req, 'store.publish');
    const b = z.object({ toVersion: z.number().int().min(1), version: z.number().int().min(1) }).parse(req.body);
    return rollbackStore(db, a, req.ctx.now, P(req).id, b.toVersion, b.version);
  });

  // Kategoriler
  app.get('/api/v1/admin/categories', async (req) => { guard(req, 'category.edit'); return { items: adminListCategories(db) }; });
  app.post('/api/v1/admin/categories', async (req) => { const a = guard(req, 'category.edit'); return { items: saveCategory(db, a, req.ctx.now, categoryInputSchema.parse(req.body)) }; });
  app.put('/api/v1/admin/categories/:id', async (req) => { const a = guard(req, 'category.edit'); return { items: saveCategory(db, a, req.ctx.now, categoryInputSchema.parse(req.body), P(req).id) }; });

  // Kampanyalar
  app.get('/api/v1/admin/deals', async (req) => { guard(req, 'deal.edit'); return { items: adminListDeals(db, req.ctx.now, Q(req)) }; });
  app.get('/api/v1/admin/deals/:id', async (req) => { guard(req, 'deal.edit'); return adminGetDeal(db, req.ctx.now, P(req).id); });
  app.post('/api/v1/admin/deals', async (req, reply) => { const a = guard(req, 'deal.edit'); return reply.code(201).send(saveDeal(db, a, req.ctx.now, dealInputSchema.parse(req.body), app.cfg.approvedPartnerDomains)); });
  app.put('/api/v1/admin/deals/:id', async (req) => { const a = guard(req, 'deal.edit'); return saveDeal(db, a, req.ctx.now, dealInputSchema.parse(req.body), app.cfg.approvedPartnerDomains, P(req).id); });
  app.post('/api/v1/admin/deals/:id/status', async (req) => {
    const b = dealStatusSchema.parse(req.body);
    const a = guard(req, ['published', 'scheduled', 'paused', 'expired', 'rejected'].includes(b.status) ? 'deal.publish' : 'deal.edit');
    return setDealStatus(db, a, req.ctx.now, P(req).id, b.status, b.version);
  });

  // Yorumlar
  app.get('/api/v1/admin/reviews', async (req) => { guard(req, 'review.moderate'); return { items: adminListReviews(db, Q(req).status) }; });
  app.post('/api/v1/admin/reviews/:id/moderate', async (req) => {
    const a = guard(req, 'review.moderate');
    const b = z.object({ status: z.enum(['published', 'hidden']), reason: z.string().max(300).default('') }).parse(req.body);
    return moderateReview(db, a, req.ctx.now, P(req).id, b.status, b.reason);
  });

  // Gelen kutusu
  app.get('/api/v1/admin/submissions', async (req) => { guard(req, 'submission.handle'); return { items: adminListSubmissions(db, Q(req).status) }; });
  app.post('/api/v1/admin/submissions/:id', async (req) => {
    const a = guard(req, 'submission.handle');
    const b = z.object({ status: z.enum(['new', 'in_progress', 'resolved', 'rejected']), note: z.string().max(1000).default('') }).parse(req.body);
    return updateSubmission(db, a, req.ctx.now, P(req).id, b.status, b.note);
  });

  // Kullanıcılar ve denetim
  app.get('/api/v1/admin/users', async (req) => { guard(req, 'user.manage'); return { items: adminListUsers(db) }; });
  app.post('/api/v1/admin/users/:id', async (req) => {
    const a = guard(req, 'user.manage');
    const b = z.object({ role: z.string(), status: z.string() }).parse(req.body);
    return setUserRole(db, a, req.ctx.now, P(req).id, b.role, b.status);
  });
  app.get('/api/v1/admin/audit', async (req) => { guard(req, 'audit.read'); return { items: auditList(db) }; });

  // Katalog dışa/içe aktarım
  app.get('/api/v1/admin/catalog/export', async (req, reply) => {
    const a = guard(req, 'catalog.export');
    audit(db, req.ctx.now, a, 'catalog.export', { type: 'catalog' }, 'ok');
    reply.header('Content-Disposition', `attachment; filename="vitrintr-katalog-${req.ctx.now.slice(0, 10)}.json"`);
    return exportCatalog(db, req.ctx.now);
  });
  app.post('/api/v1/admin/catalog/import', { bodyLimit: IMPORT_MAX_BYTES }, async (req) => {
    const a = guard(req, 'catalog.import');
    const apply = Q(req).apply === 'true';
    return importCatalog(db, a, req.ctx.now, req.body, apply);
  });
}
