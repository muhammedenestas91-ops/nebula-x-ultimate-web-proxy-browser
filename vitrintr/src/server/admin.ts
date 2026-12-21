import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Services } from './app.ts';
import type { SessionUser } from './auth.ts';
import type { StoreContent, DealContent, DealStatus, Role, TermValues } from '../shared/types.ts';
import { DEAL_STATUSES, ROLES, TERM_FIELDS } from '../shared/types.ts';
import { can, isStaff, type Permission } from './permissions.ts';
import { ContentError, dealContent, slugify, storeContent } from './content.ts';
import { blankDeal, blankStore, dealFromForm, one, storeFromForm, type Form } from './forms.ts';
import { applyImport, exportCatalog, previewImport } from './transfer.ts';
import { suggestTerms } from './legacy.ts';
import * as A from './views/admin.ts';
import * as V from './views/pages.ts';
import { fold } from '../shared/search.ts';
import { photoSchema } from '../shared/schema.ts';
import { saveSite } from './site.ts';
import { needsAttention, type DealPhase } from '../shared/deals.ts';
import { freshness } from '../shared/terms.ts';
import { DAY, istanbulDate } from '../shared/time.ts';

const NOTICE: Record<string, string> = { kaydedildi: 'Kaydedildi.', yayinlandi: 'Yayınlandı.', guncellendi: 'Güncellendi.', aktarildi: 'İçe aktarıldı.', olusturuldu: 'Oluşturuldu.' };

export function registerAdmin(S: Services) {
  const { app, db, catalog, content, config } = S;
  type Args = { req: FastifyRequest; reply: FastifyReply; user: SessionUser; a: A.AdminCtx; id: string; f: Form; version: number; q: Record<string, string>; actor: string };
  type H = (x: Args) => unknown;

  const route = (method: 'GET' | 'POST', url: string, perm: Permission, h: H) => app.route({ method, url: `/yonetim${url}`, handler: async (req, reply) => {
    reply.header('cache-control', 'private, no-store');
    const user = await S.user(req), c = S.ctx(req);
    if (!user) return method === 'GET' ? reply.redirect(`/giris?sonra=${encodeURIComponent(req.url)}`, 303) : S.page(reply, c, V.errorPage(c, 401, 'Oturum kapanmış', 'Yeniden giriş yapın.'), 401);
    if (!isStaff(user.role) || !can(user.role, perm)) {
      content.audit(user.id, `denied:${perm}`, req.url.split('?')[0]!, 'denied');
      return S.page(reply, c, V.errorPage(c, 403, 'Bu sayfaya erişiminiz yok', 'Gerekirse yöneticinizden yetki isteyin.'), 403);
    }
    if (!user.twoFactorEnabled) return method === 'GET' ? reply.redirect('/hesap?kurulum=2fa', 303) : S.page(reply, c, V.errorPage(c, 403, 'İki adımlı doğrulama gerekli', 'Yönetim işlemleri için hesabınızda iki adımlı doğrulamayı açın.'), 403);
    const q = req.query as Record<string, string>, f = (req.body ?? {}) as Form;
    const a: A.AdminCtx = { c, user, cat: catalog, notice: NOTICE[q.ok ?? ''] };
    return h({ req, reply, user, a, id: (req.params as { id?: string }).id ?? '', f, version: Number(one(f, 'version')) || 0, q, actor: `${user.name} (${user.id.slice(0, 8)})` });
  } });
  const err = (a: A.AdminCtx, e: unknown) => { if (!(e instanceof ContentError)) throw e; a.error = e.message; a.errors = e.issues; return e.status; };
  const go = (reply: FastifyReply, url: string, ok: string) => reply.redirect(`/yonetim${url}?ok=${ok}`, 303);

  route('GET', '', 'admin.view', ({ reply, a }) => {
    const now = catalog.now, live = catalog.liveDeals();
    const stale = catalog.data.published.flatMap((store) => TERM_FIELDS.filter((f) => freshness(store.terms[f], now) === 'stale').map((field) => ({ store, field })));
    const failing = live.map((deal) => ({ deal, ...catalog.recentVotes(deal.id) })).filter(needsAttention).sort((x, y) => y.failed - x.failed);
    return S.page(reply, a.c, A.dashboard(a, { stale, failing, ending: live.filter((d) => (d.endsAt ?? d.reviewAt)! < now + 7 * DAY), issues: db.all('SELECT * FROM import_issue ORDER BY id DESC LIMIT 20'),
      tickets: db.get("SELECT count(*) n FROM ticket WHERE status IN ('new','in_progress')")!.n, reviews: db.get("SELECT count(*) n FROM review WHERE status = 'pending'")!.n,
      events: db.all('SELECT name, sum(count) count FROM event_daily WHERE day > ? GROUP BY name', istanbulDate(now - 30 * DAY)) }));
  });

  // Mağazalar
  route('GET', '/magazalar', 'content.edit', ({ reply, a, q }) => S.page(reply, a.c, A.storesPage(a, q.durum ?? '', q.q ?? '', [...catalog.data.stores.values()].filter((s) => (!q.durum || s.status === q.durum) && (!q.q || fold(`${s.name} ${s.domain}`).includes(fold(q.q)))))));
  const storeView = (a: A.AdminCtx, id: string, v?: StoreContent, version?: number) => {
    const s = id ? catalog.store(id) : null;
    if (id && !s) throw new ContentError(404, 'not_found', 'Mağaza bulunamadı.');
    const draft = s && content.draft('store', id), raw = s && db.get('SELECT legacy FROM store WHERE id = ?', id)?.legacy, legacy = raw ? JSON.parse(raw) : null;
    let sug: Partial<TermValues> = {}; try { if (legacy) sug = suggestTerms(legacy); } catch { /* öneri isteğe bağlıdır */ }
    return A.storeForm(a, s ?? null, v ?? (draft?.data as StoreContent | undefined) ?? (s ? storeContent(s) : blankStore()), { version: version ?? s?.version ?? 0, hasDraft: Boolean(draft), revisions: s ? content.revisions('store', id) : [], suggestions: sug, legacy });
  };
  const saveStore: H = ({ reply, a, id, f, version, actor }) => {
    const s = id ? catalog.store(id) : null, prev = s ? ((content.draft('store', id)?.data as StoreContent | undefined) ?? storeContent(s)) : null;
    const { value, issues } = storeFromForm(f, prev, a.user.name, catalog.now);
    try {
      if (issues.length) throw new ContentError(422, 'invalid', 'Alanları kontrol edin.', issues);
      if (id) { content.saveStore(id, value, version, actor); return go(reply, `/magazalar/${id}`, 'kaydedildi'); }
      return go(reply, `/magazalar/${content.createStore(value, actor)}`, 'olusturuldu');
    } catch (e) { const st = err(a, e); return S.page(reply, a.c, storeView(a, id, value, version), st); }
  };
  route('GET', '/magazalar/yeni', 'content.edit', ({ reply, a }) => S.page(reply, a.c, storeView(a, '')));
  route('POST', '/magazalar/yeni', 'content.edit', saveStore);
  route('GET', '/magazalar/:id', 'content.edit', ({ reply, a, id }) => S.page(reply, a.c, storeView(a, id)));
  route('POST', '/magazalar/:id', 'content.edit', saveStore);
  route('GET', '/magazalar/:id/onizle', 'content.edit', ({ reply, a, id }) => {
    const s = catalog.store(id); if (!s) throw new ContentError(404, 'not_found', 'Mağaza bulunamadı.');
    return S.page(reply, a.c, { ...V.storePage(a.c, catalog, { ...s, ...(content.draft('store', id)?.data ?? {}) }, [], '', null, true), title: 'Önizleme', admin: true });
  });
  const storeAct = (name: string, perm: Permission, ok: string, fn: (x: Args) => void) => route('POST', `/magazalar/:id/${name}`, perm, (x) => { try { fn(x); return go(x.reply, `/magazalar/${x.id}`, ok); } catch (e) { const st = err(x.a, e); return S.page(x.reply, x.a.c, storeView(x.a, x.id), st); } });
  storeAct('yayinla', 'content.publish', 'yayinlandi', ({ id, version, actor }) => content.publishStore(id, version, actor));
  storeAct('yayindan-kaldir', 'content.publish', 'guncellendi', ({ id, version, actor }) => content.setStoreStatus(id, 'review', version, actor));
  storeAct('arsivle', 'content.publish', 'guncellendi', ({ id, version, actor }) => content.setStoreStatus(id, 'archived', version, actor));
  storeAct('incelemeye-al', 'content.publish', 'guncellendi', ({ id, version, actor }) => content.setStoreStatus(id, 'review', version, actor));
  storeAct('taslak-sil', 'content.edit', 'guncellendi', ({ id, version, actor }) => content.discardDraft('store', id, version, actor));
  storeAct('geri-al', 'content.edit', 'kaydedildi', ({ id, version, actor, f }) => content.restore('store', id, Number(one(f, 'revision')), version, actor));

  // Kampanyalar
  route('GET', '/kampanyalar', 'content.edit', ({ reply, a, q }) => S.page(reply, a.c, A.dealsAdmin(a, q.durum ?? '', catalog.data.deals.filter((d) => !q.durum || catalog.phase(d) === (q.durum as DealPhase)))));
  const dealView = (a: A.AdminCtx, id: string, v?: DealContent, version?: number) => {
    const d = id ? content.deal(id) : null, draft = d && content.draft('deal', id);
    return A.dealForm(a, d, v ?? (draft?.data as DealContent | undefined) ?? (d ? dealContent(d) : blankDeal()), { version: version ?? d?.version ?? 0, hasDraft: Boolean(draft), revisions: d ? content.revisions('deal', id) : [] });
  };
  const saveDeal: H = ({ reply, a, id, f, version, actor }) => {
    const d = id ? content.deal(id) : null, { value, issues } = dealFromForm(f, d && ((content.draft('deal', id)?.data as DealContent | undefined) ?? dealContent(d)), a.user.name, catalog.now);
    try {
      if (issues.length) throw new ContentError(422, 'invalid', 'Alanları kontrol edin.', issues);
      if (id) { content.saveDeal(id, value, version, actor); return go(reply, `/kampanyalar/${id}`, 'kaydedildi'); }
      return go(reply, `/kampanyalar/${content.createDeal(value, actor)}`, 'olusturuldu');
    } catch (e) { const st = err(a, e); return S.page(reply, a.c, dealView(a, id, value, version), st); }
  };
  route('GET', '/kampanyalar/yeni', 'content.edit', ({ reply, a, q }) => S.page(reply, a.c, dealView(a, '', { ...blankDeal(), storeId: q.magaza ?? '' })));
  route('POST', '/kampanyalar/yeni', 'content.edit', saveDeal);
  route('GET', '/kampanyalar/:id', 'content.edit', ({ reply, a, id }) => S.page(reply, a.c, dealView(a, id)));
  route('POST', '/kampanyalar/:id', 'content.edit', saveDeal);
  route('GET', '/kampanyalar/:id/onizle', 'content.edit', ({ reply, a, id }) => S.page(reply, a.c, { ...V.dealPage(a.c, catalog, { ...content.deal(id), ...(content.draft('deal', id)?.data ?? {}) }, true), title: 'Önizleme', admin: true }));
  route('POST', '/kampanyalar/:id/durum', 'content.publish', ({ reply, a, id, f, version, actor }) => {
    try {
      const to = one(f, 'to') as DealStatus;
      if (!DEAL_STATUSES.includes(to)) throw new ContentError(422, 'invalid', 'Geçersiz durum.');
      content.transitionDeal(id, to, version, actor);
      return go(reply, `/kampanyalar/${id}`, to === 'approved' ? 'yayinlandi' : 'guncellendi');
    } catch (e) { const st = err(a, e); return S.page(reply, a.c, dealView(a, id), st); }
  });
  route('POST', '/kampanyalar/:id/geri-al', 'content.edit', ({ reply, a, id, f, version, actor }) => { try { content.restore('deal', id, Number(one(f, 'revision')), version, actor); return go(reply, `/kampanyalar/${id}`, 'kaydedildi'); } catch (e) { const st = err(a, e); return S.page(reply, a.c, dealView(a, id), st); } });

  route('GET', '/kategoriler', 'content.edit', ({ reply, a }) => S.page(reply, a.c, A.categoriesPage(a)));
  route('POST', '/kategoriler', 'content.edit', ({ reply, a, f, actor }) => {
    const id = one(f, 'id'), tr = one(f, 'tr').slice(0, 80), en = one(f, 'en').slice(0, 80), kw = one(f, 'keywords').slice(0, 1000), sort = Number(one(f, 'sort')), vis = one(f, 'visible') ? 1 : 0, photo = one(f, 'photo');
    if (!photoSchema.safeParse(photo).success) { a.error = 'Fotoğraf images.unsplash.com adresinde olmalı.'; return S.page(reply, a.c, A.categoriesPage(a), 422); }
    if (!tr || !en || !Number.isInteger(sort)) { a.error = 'Ad (TR), ad (EN) ve sıra gerekli.'; return S.page(reply, a.c, A.categoriesPage(a), 422); }
    const nid = id || slugify(tr);
    if (id) db.run('UPDATE category SET name_tr=?, name_en=?, keywords=?, visible=?, sort=?, photo=? WHERE id=?', tr, en, kw, vis, sort, photo, id);
    else if (!db.run('INSERT OR IGNORE INTO category (id, slug, name_tr, name_en, keywords, visible, sort, photo) VALUES (?,?,?,?,?,?,?,?)', nid, nid, tr, en, kw, vis, sort, photo)) { a.error = 'Bu kategori zaten var.'; return S.page(reply, a.c, A.categoriesPage(a), 409); }
    content.audit(actor, 'category.save', nid); catalog.invalidate();
    return go(reply, '/kategoriler', 'kaydedildi');
  });

  route('GET', '/site', 'site.edit', ({ reply, a }) => S.page(reply, a.c, A.sitePage(a, { ...catalog.data.site })));
  route('POST', '/site', 'site.edit', ({ reply, a, f, actor }) => {
    const bad = saveSite(db, (k) => one(f, k));
    if (bad.length) { a.error = bad.join(' '); return S.page(reply, a.c, A.sitePage(a, f), 422); }
    content.audit(actor, 'site.save', 'site'); catalog.invalidate();
    return go(reply, '/site', 'kaydedildi');
  });

  route('GET', '/yorumlar', 'review.moderate', ({ reply, a }) => S.page(reply, a.c, A.reviewsPage(a, db.all(`SELECT r.*, u.name author FROM review r JOIN "user" u ON u.id = r.user_id ORDER BY r.status = 'pending' DESC, r.updated_at DESC LIMIT 200`))));
  route('POST', '/yorumlar', 'review.moderate', ({ reply, a, f, actor }) => {
    const status = one(f, 'status'), reason = one(f, 'reason').slice(0, 300), again = (m: string, st: number) => { a.error = m; return S.page(reply, a.c, A.reviewsPage(a, db.all(`SELECT r.*, u.name author FROM review r JOIN "user" u ON u.id = r.user_id ORDER BY r.updated_at DESC LIMIT 200`)), st); };
    if (!['published', 'hidden'].includes(status)) return again('Geçersiz durum.', 422);
    if (status === 'hidden' && !reason) return again('Gizleme gerekçesi yazın.', 422);
    // Moderatörün gördüğü metin sonradan değiştiyse eski karar uygulanmaz.
    if (!db.run('UPDATE review SET status = ?, reason = ? WHERE id = ? AND updated_at = ?', status, reason, one(f, 'id'), Number(one(f, 'updated')))) return again('Yorum bu arada değişti veya silindi; yeniden inceleyin.', 409);
    content.audit(actor, `review.${status}`, one(f, 'id'), 'ok', reason); catalog.invalidate();
    return go(reply, '/yorumlar', 'guncellendi');
  });

  route('GET', '/basvurular', 'ticket.manage', ({ reply, a, user }) => S.page(reply, a.c, A.ticketsPage(a, db.all(`SELECT * FROM ticket ${user.role === 'admin' ? '' : "WHERE type <> 'privacy'"} ORDER BY status IN ('new','in_progress') DESC, created_at DESC LIMIT 200`))));
  route('POST', '/basvurular', 'ticket.manage', ({ reply, f, actor }) => {
    if (!['new', 'in_progress', 'resolved', 'rejected'].includes(one(f, 'status'))) throw new ContentError(422, 'invalid', 'Geçersiz durum.');
    db.run('UPDATE ticket SET status = ?, outcome = ?, updated_at = ? WHERE id = ?', one(f, 'status'), one(f, 'outcome').slice(0, 600), catalog.now, one(f, 'id'));
    content.audit(actor, `ticket.${one(f, 'status')}`, one(f, 'id'));
    return go(reply, '/basvurular', 'guncellendi');
  });

  const users = () => db.all('SELECT id, name, email, role, suspended, twoFactorEnabled FROM "user" ORDER BY role = \'member\', createdAt DESC LIMIT 500');
  route('GET', '/uyeler', 'user.manage', ({ reply, a }) => S.page(reply, a.c, A.usersPage(a, users())));
  route('POST', '/uyeler', 'user.manage', ({ reply, a, f, user, actor }) => {
    const id = one(f, 'id'), action = one(f, 'action'), role = one(f, 'role') as Role;
    if (id === user.id || !['role', 'suspend', 'restore'].includes(action) || (action === 'role' && !ROLES.includes(role))) { a.error = 'Bu işlem yapılamaz.'; return S.page(reply, a.c, A.usersPage(a, users()), 422); }
    db.tx(() => {
      if (action === 'role') db.run('UPDATE "user" SET role = ? WHERE id = ?', role, id); else db.run('UPDATE "user" SET suspended = ? WHERE id = ?', action === 'suspend' ? 1 : 0, id);
      db.run('DELETE FROM session WHERE userId = ?', id); // Yetki değişince açık oturumlar kapanır.
      content.audit(actor, action === 'role' ? `user.role.${role}` : `user.${action}`, id);
    });
    return go(reply, '/uyeler', 'guncellendi');
  });

  route('GET', '/aktarim', 'catalog.transfer', ({ reply, a }) => S.page(reply, a.c, A.transferPage(a, null)));
  route('GET', '/aktarim/katalog.json', 'catalog.transfer', ({ reply, actor }) => { content.audit(actor, 'catalog.export', 'katalog'); return reply.header('content-disposition', 'attachment; filename="vitrintr-katalog.json"').send(exportCatalog(catalog)); });
  route('POST', '/aktarim', 'catalog.transfer', ({ reply, a, f, actor }) => {
    const json = one(f, 'json');
    try {
      const p = previewImport(json, catalog);
      if (one(f, 'apply') && one(f, 'token') === p.token) { applyImport(p, catalog, content, actor); return go(reply, '/aktarim', 'aktarildi'); }
      if (one(f, 'apply')) a.error = 'Dosya veya katalog önizlemeden sonra değişti; yeniden önizleyin.';
      return S.page(reply, a.c, A.transferPage(a, p, json));
    } catch (e) { const st = err(a, e); return S.page(reply, a.c, A.transferPage(a, null, json), st); }
  });
  route('GET', '/kayitlar', 'audit.view', ({ reply, a }) => S.page(reply, a.c, A.auditPage(a, db.all('SELECT * FROM audit_log ORDER BY id DESC LIMIT 300'))));
  void config;
}
