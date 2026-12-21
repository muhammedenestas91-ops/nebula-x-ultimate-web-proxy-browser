// Herkese açık API + hesap işlemleri. Sözleşme: docs/API.md
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import { get, run } from '../db.ts';
import { ApiError, forbidden, invalid, notFound } from '../errors.ts';
import { loadCatalog } from '../repo/catalog.ts';
import { castVote, createSubmission, deleteOwnReview, listFavorites, listStoreReviews, mergeFavorites, myVote, recordEvent, setFavorite, submissionStatus, upsertReview } from '../repo/public.ts';
import { cartSchema, favoritesMergeSchema, loginSchema, registerSchema, reviewSchema, submissionSchema, voteSchema } from '../../shared/schemas.ts';
import { can, requiresMfa, type Permission } from '../../shared/permissions.ts';
import { filterStores, searchStores, type StoreFilters } from '../../shared/catalog.ts';
import { bestCombination, estimateCart } from '../../shared/deals.ts';
import { dealRuleInput, storeIsPublished, type DealRow } from '../repo/catalog.ts';
import {
  burnPasswordCheck, consumeEmailToken, createSession, hashPassword, issueEmailToken, listSessions, newId, newTotpSecret, passwordProblem,
  revokeAllSessions, revokeSession, totpUri, verifyPassword, verifyTotp,
} from '../auth.ts';
import { SESSION_COOKIE, voterKey } from '../app.ts';
import { sendMail } from '../mail.ts';
import { audit } from '../audit.ts';
import { parseFilters } from './filters.ts';

export function requirePerm(req: FastifyRequest, perm: Permission) {
  const role = req.ctx.user?.role ?? 'guest';
  if (!can(role, perm)) {
    if (!req.ctx.user) throw new ApiError(401, 'auth_required', 'Bu işlem için giriş yapmalısınız');
    throw forbidden();
  }
}

const RL = {
  login: { rateLimit: { max: 10, timeWindow: '15 minutes' } },
  register: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  reset: { rateLimit: { max: 5, timeWindow: '1 hour' } },
  vote: { rateLimit: { max: 30, timeWindow: '1 minute' } },
  submit: { rateLimit: { max: 6, timeWindow: '10 minutes' } },
  review: { rateLimit: { max: 10, timeWindow: '1 hour' } },
  event: { rateLimit: { max: 120, timeWindow: '1 minute' } },
};

function setSessionCookie(app: FastifyInstance, reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE(app.cfg), token, { path: '/', httpOnly: true, sameSite: 'lax', secure: app.cfg.cookieSecure, maxAge: app.cfg.sessionTtlDays * 86400 });
}

function meOut(req: FastifyRequest) {
  const u = req.ctx.user;
  if (!u) return { user: null };
  return {
    user: { id: u.id, email: u.email, displayName: u.displayName, role: u.role, emailVerified: u.emailVerified, mfaEnabled: u.mfaEnabled, mfaPassed: u.mfaPassed, historyEnabled: u.historyEnabled },
    csrf: u.csrf,
  };
}

export function registerApi(app: FastifyInstance) {
  const db = app.db;

  // ---- Katalog (herkese açık, önbelleklenebilir)
  app.get('/api/v1/catalog', async (req, reply) => {
    const cat = loadCatalog(db, req.ctx.now, req.ctx.demo);
    const etag = `"${createHash('sha1').update(JSON.stringify([cat.generatedAt.slice(0, 16), cat.stores.length, cat.deals.length, cat.stores.map((s) => s.updatedAt).join(), cat.deals.map((d) => d.feedback.worked + d.feedback.failed).join()])).digest('base64url')}"`;
    reply.header('ETag', etag).header('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    return cat;
  });

  app.get('/api/v1/stores', async (req) => {
    const q = req.query as Record<string, string>;
    const cat = loadCatalog(db, req.ctx.now, req.ctx.demo);
    const f: StoreFilters = parseFilters(q);
    const searched = q.q ? searchStores(cat.stores, cat.categories, q.q).hits.map((h) => h.store) : cat.stores;
    const { items, excludedUnknown } = filterStores(searched, f, req.ctx.now);
    const page = Math.max(1, Number(q.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 24));
    return { items: items.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: items.length, excludedUnknown };
  });

  app.get('/api/v1/stores/:id', async (req) => {
    const { id } = req.params as { id: string };
    const cat = loadCatalog(db, req.ctx.now, req.ctx.demo);
    const s = cat.stores.find((x) => x.id === id);
    if (!s) throw notFound('Mağaza');
    return { store: s, deals: cat.deals.filter((d) => d.storeId === id), reviews: listStoreReviews(db, id) };
  });

  app.get('/api/v1/deals', async (req) => {
    const q = req.query as Record<string, string>;
    const cat = loadCatalog(db, req.ctx.now, req.ctx.demo);
    let items = cat.deals;
    if (q.store) items = items.filter((d) => d.storeId === q.store);
    if (q.category) { const ids = new Set(cat.stores.filter((s) => s.categories.includes(q.category)).map((s) => s.id)); items = items.filter((d) => ids.has(d.storeId)); }
    if (q.hasCode === 'true') items = items.filter((d) => d.kind === 'code');
    if (q.hasCode === 'false') items = items.filter((d) => d.kind !== 'code');
    return { items, total: items.length, serverNow: req.ctx.now };
  });

  app.post('/api/v1/deals/:id/feedback', { config: RL.vote }, async (req, reply) => {
    requirePerm(req, 'deal.feedback');
    const { worked } = voteSchema.parse(req.body);
    return castVote(db, req.ctx.now, (req.params as { id: string }).id, voterKey(req, reply, app.cfg), worked);
  });
  app.get('/api/v1/deals/:id/feedback/mine', async (req, reply) => ({ mine: myVote(db, (req.params as { id: string }).id, voterKey(req, reply, app.cfg)) }));

  /** Sepet tahmini: nihai hesap sunucuda; yalnızca aktif kampanyalar. */
  app.post('/api/v1/cart-estimate', async (req) => {
    const { amountKurus, dealIds } = cartSchema.parse(req.body);
    const rows = dealIds.map((id) => get<DealRow>(db, 'SELECT * FROM deals WHERE id = ?', id)).filter(Boolean) as DealRow[];
    const ests = rows.map((d) => {
      const input = dealRuleInput(d, storeIsPublished(db, d.store_id));
      return { dealId: d.id, stackable: input.conditions.stackable, est: estimateCart(input, amountKurus) };
    });
    return { amountKurus, results: ests, best: bestCombination(ests) };
  });

  app.post('/api/v1/events', { config: RL.event }, async (req, reply) => {
    const b = (req.body ?? {}) as { event?: string; dim?: string };
    recordEvent(db, req.ctx.now, String(b.event ?? ''), String(b.dim ?? ''));
    return reply.code(204).send();
  });

  // ---- Bildirim / iletişim
  app.post('/api/v1/submissions', { config: RL.submit }, async (req, reply) => {
    requirePerm(req, 'submission.create');
    const body = submissionSchema.parse(req.body);
    const key = String(req.headers['idempotency-key'] ?? '');
    const r = createSubmission(db, req.ctx.now, body, req.ctx.user?.id ?? null, key);
    return reply.code(r.duplicate ? 200 : 201).send(r);
  });
  app.get('/api/v1/submissions/:tracking', async (req) => submissionStatus(db, (req.params as { tracking: string }).tracking));

  // ---- Yorumlar
  app.get('/api/v1/stores/:id/reviews', async (req) => ({ items: listStoreReviews(db, (req.params as { id: string }).id) }));
  app.put('/api/v1/stores/:id/reviews/mine', { config: RL.review }, async (req) => {
    requirePerm(req, 'review.write_own');
    if (!req.ctx.user!.emailVerified) throw new ApiError(403, 'email_not_verified', 'Değerlendirme yazmak için e-posta adresinizi doğrulayın.');
    const { rating, body } = reviewSchema.parse(req.body);
    return upsertReview(db, req.ctx.now, req.ctx.user!.id, (req.params as { id: string }).id, rating, body);
  });
  app.delete('/api/v1/reviews/:id', async (req, reply) => {
    requirePerm(req, 'review.write_own');
    deleteOwnReview(db, req.ctx.user!.id, (req.params as { id: string }).id);
    return reply.code(204).send();
  });

  // ---- Hesap
  app.get('/api/v1/me', async (req) => meOut(req));

  app.post('/api/v1/auth/register', { config: RL.register }, async (req, reply) => {
    const b = registerSchema.parse(req.body);
    const prob = passwordProblem(b.password, b.email);
    if (prob) throw invalid({ password: prob });
    const now = req.ctx.now;
    if (get(db, 'SELECT 1 FROM users WHERE email = ?', b.email)) {
      // Hesap varlığını sızdırmamak için aynı yanıt; mevcut kullanıcıya bilgi e-postası
      sendMail(db, app.cfg, now, b.email, 'VitrinTR: kayıt denemesi', 'Bu e-posta ile zaten bir hesabınız var. Şifrenizi unuttuysanız "Şifremi unuttum" bağlantısını kullanın.');
      return reply.code(202).send({ status: 'verification_sent' });
    }
    const id = newId();
    run(db, 'INSERT INTO users (id, email, password_hash, display_name, role, marketing_opt_in, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
      id, b.email, await hashPassword(b.password), b.displayName, 'member', b.marketingOptIn ? 1 : 0, now, now);
    const token = issueEmailToken(db, id, 'verify_email', now, 60 * 24);
    sendMail(db, app.cfg, now, b.email, 'VitrinTR: e-posta doğrulama', `Hesabınızı doğrulamak için: ${app.cfg.publicOrigin}/hesap/dogrula?token=${token}`);
    const s = createSession(db, id, now, app.cfg.sessionTtlDays, false);
    setSessionCookie(app, reply, s.token);
    return reply.code(201).send({ status: 'verification_sent', csrf: s.csrf });
  });

  app.post('/api/v1/auth/verify-email', async (req) => {
    const token = String((req.body as { token?: string })?.token ?? '');
    const uid = consumeEmailToken(db, token, 'verify_email', req.ctx.now);
    if (!uid) throw new ApiError(400, 'token_invalid', 'Bağlantı geçersiz veya süresi dolmuş.');
    run(db, 'UPDATE users SET email_verified_at = ?, updated_at = ? WHERE id = ?', req.ctx.now, req.ctx.now, uid);
    return { status: 'verified' };
  });

  app.post('/api/v1/auth/login', { config: RL.login }, async (req, reply) => {
    const b = loginSchema.parse(req.body);
    const u = get<any>(db, 'SELECT * FROM users WHERE email = ?', b.email);
    if (!u || u.status !== 'active') { await burnPasswordCheck(b.password); throw new ApiError(401, 'invalid_credentials', 'E-posta veya şifre hatalı.'); }
    if (!(await verifyPassword(b.password, u.password_hash))) {
      audit(db, req.ctx.now, { id: u.id, role: u.role }, 'auth.login', { type: 'user', id: u.id }, 'denied');
      throw new ApiError(401, 'invalid_credentials', 'E-posta veya şifre hatalı.');
    }
    let mfaPassed = false;
    if (u.mfa_enabled) {
      if (!b.totp) return reply.code(401).send({ error: { code: 'mfa_required', message: 'Doğrulama uygulamanızdaki 6 haneli kodu girin.' } });
      if (!verifyTotp(u.mfa_secret, b.totp, Date.parse(req.ctx.now))) throw new ApiError(401, 'mfa_invalid', 'Doğrulama kodu hatalı.');
      mfaPassed = true;
    }
    if (req.ctx.user) revokeSession(db, req.ctx.user.sessionHash, req.ctx.now);
    const s = createSession(db, u.id, req.ctx.now, app.cfg.sessionTtlDays, mfaPassed);
    setSessionCookie(app, reply, s.token);
    if (u.role !== 'member') audit(db, req.ctx.now, { id: u.id, role: u.role }, 'auth.login', { type: 'user', id: u.id }, 'ok', { mfa: mfaPassed });
    return {
      csrf: s.csrf, role: u.role,
      mfaSetupRequired: requiresMfa(u.role) && app.cfg.requireStaffMfa && !u.mfa_enabled,
    };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    if (req.ctx.user) revokeSession(db, req.ctx.user.sessionHash, req.ctx.now);
    reply.clearCookie(SESSION_COOKIE(app.cfg), { path: '/' });
    return { status: 'logged_out' };
  });

  app.post('/api/v1/auth/password-reset/request', { config: RL.reset }, async (req, reply) => {
    const email = String((req.body as { email?: string })?.email ?? '').trim().toLowerCase();
    const u = get<{ id: string }>(db, "SELECT id FROM users WHERE email = ? AND status = 'active'", email);
    if (u) {
      const token = issueEmailToken(db, u.id, 'password_reset', req.ctx.now, 30);
      sendMail(db, app.cfg, req.ctx.now, email, 'VitrinTR: şifre yenileme', `Şifrenizi yenilemek için (30 dk geçerli): ${app.cfg.publicOrigin}/hesap/sifre-yenile?token=${token}`);
    }
    return reply.code(202).send({ status: 'if_exists_sent' });
  });

  app.post('/api/v1/auth/password-reset/confirm', { config: RL.reset }, async (req) => {
    const b = req.body as { token?: string; password?: string };
    const uid = consumeEmailToken(db, String(b?.token ?? ''), 'password_reset', req.ctx.now);
    if (!uid) throw new ApiError(400, 'token_invalid', 'Bağlantı geçersiz veya süresi dolmuş.');
    const u = get<{ email: string }>(db, 'SELECT email FROM users WHERE id = ?', uid)!;
    const prob = passwordProblem(String(b.password ?? ''), u.email);
    if (prob) throw invalid({ password: prob });
    run(db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', await hashPassword(String(b.password)), req.ctx.now, uid);
    revokeAllSessions(db, uid, req.ctx.now);
    audit(db, req.ctx.now, { id: uid, role: 'member' }, 'auth.password_reset', { type: 'user', id: uid }, 'ok');
    return { status: 'password_changed' };
  });

  // ---- MFA (TOTP)
  app.post('/api/v1/auth/mfa/setup', async (req) => {
    if (!req.ctx.user) throw new ApiError(401, 'auth_required', 'Giriş yapın');
    const secret = newTotpSecret();
    run(db, 'UPDATE users SET mfa_secret = ?, mfa_enabled = 0, updated_at = ? WHERE id = ? AND mfa_enabled = 0', secret, req.ctx.now, req.ctx.user.id);
    const cur = get<{ mfa_enabled: number }>(db, 'SELECT mfa_enabled FROM users WHERE id = ?', req.ctx.user.id)!;
    if (cur.mfa_enabled) throw new ApiError(409, 'mfa_already_enabled', 'Çok faktörlü doğrulama zaten açık.');
    return { secret, otpauthUri: totpUri(secret, req.ctx.user.email) };
  });
  app.post('/api/v1/auth/mfa/enable', async (req) => {
    if (!req.ctx.user) throw new ApiError(401, 'auth_required', 'Giriş yapın');
    const code = String((req.body as { code?: string })?.code ?? '');
    const u = get<{ mfa_secret: string | null }>(db, 'SELECT mfa_secret FROM users WHERE id = ?', req.ctx.user.id)!;
    if (!u.mfa_secret || !verifyTotp(u.mfa_secret, code, Date.parse(req.ctx.now))) throw new ApiError(422, 'mfa_invalid', 'Kod hatalı.');
    run(db, 'UPDATE users SET mfa_enabled = 1, updated_at = ? WHERE id = ?', req.ctx.now, req.ctx.user.id);
    run(db, 'UPDATE sessions SET mfa_passed = 1 WHERE id_hash = ?', req.ctx.user.sessionHash);
    revokeAllSessions(db, req.ctx.user.id, req.ctx.now, req.ctx.user.sessionHash);
    audit(db, req.ctx.now, { id: req.ctx.user.id, role: req.ctx.user.role }, 'auth.mfa_enable', { type: 'user', id: req.ctx.user.id }, 'ok');
    return { status: 'mfa_enabled' };
  });

  // ---- Kişisel veriler (yalnızca sahibi)
  app.get('/api/v1/me/favorites', async (req) => { requirePerm(req, 'favorites.own'); return { items: listFavorites(db, req.ctx.user!.id) }; });
  app.put('/api/v1/me/favorites/:storeId', async (req) => { requirePerm(req, 'favorites.own'); return { items: setFavorite(db, req.ctx.now, req.ctx.user!.id, (req.params as { storeId: string }).storeId, true) }; });
  app.delete('/api/v1/me/favorites/:storeId', async (req) => { requirePerm(req, 'favorites.own'); return { items: setFavorite(db, req.ctx.now, req.ctx.user!.id, (req.params as { storeId: string }).storeId, false) }; });
  app.post('/api/v1/me/favorites/merge', async (req) => {
    requirePerm(req, 'favorites.own');
    const { storeIds } = favoritesMergeSchema.parse(req.body);
    return mergeFavorites(db, req.ctx.now, req.ctx.user!.id, storeIds);
  });
  app.patch('/api/v1/me/preferences', async (req) => {
    requirePerm(req, 'favorites.own');
    const b = (req.body ?? {}) as { historyEnabled?: boolean; marketingOptIn?: boolean; notifyOptIn?: boolean };
    const sets: string[] = [], vals: number[] = [];
    if (typeof b.historyEnabled === 'boolean') { sets.push('history_enabled = ?'); vals.push(b.historyEnabled ? 1 : 0); }
    if (typeof b.marketingOptIn === 'boolean') { sets.push('marketing_opt_in = ?'); vals.push(b.marketingOptIn ? 1 : 0); }
    if (typeof b.notifyOptIn === 'boolean') { sets.push('notify_opt_in = ?'); vals.push(b.notifyOptIn ? 1 : 0); }
    if (sets.length) run(db, `UPDATE users SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...vals, req.ctx.now, req.ctx.user!.id);
    const u = get<any>(db, 'SELECT history_enabled, marketing_opt_in, notify_opt_in FROM users WHERE id = ?', req.ctx.user!.id)!;
    return { historyEnabled: !!u.history_enabled, marketingOptIn: !!u.marketing_opt_in, notifyOptIn: !!u.notify_opt_in };
  });
  app.get('/api/v1/me/sessions', async (req) => { requirePerm(req, 'favorites.own'); return { items: listSessions(db, req.ctx.user!.id, req.ctx.now) }; });
  app.post('/api/v1/me/sessions/revoke-others', async (req) => {
    requirePerm(req, 'favorites.own');
    revokeAllSessions(db, req.ctx.user!.id, req.ctx.now, req.ctx.user!.sessionHash);
    return { status: 'revoked' };
  });
  /** KVKK erişim talebi: kullanıcının kendi verisinin dökümü. */
  app.get('/api/v1/me/export', async (req, reply) => {
    requirePerm(req, 'favorites.own');
    const uid = req.ctx.user!.id;
    const user = get<any>(db, 'SELECT email, display_name, role, created_at, email_verified_at, marketing_opt_in, notify_opt_in, history_enabled FROM users WHERE id = ?', uid);
    reply.header('Content-Disposition', 'attachment; filename="vitrintr-verilerim.json"');
    return {
      exportedAt: req.ctx.now, user, favorites: listFavorites(db, uid),
      reviews: db.prepare('SELECT store_id, rating, body, status, created_at FROM reviews WHERE user_id = ?').all(uid),
      submissions: db.prepare('SELECT tracking_no, kind, body, status, created_at FROM submissions WHERE user_id = ?').all(uid),
    };
  });
  /** Hesap silme: kişisel veriler silinir; denetim kaydında yalnızca kimlik kalır. */
  app.post('/api/v1/me/delete', async (req, reply) => {
    requirePerm(req, 'favorites.own');
    const pw = String((req.body as { password?: string })?.password ?? '');
    const u = get<{ password_hash: string; role: string }>(db, 'SELECT password_hash, role FROM users WHERE id = ?', req.ctx.user!.id)!;
    if (!(await verifyPassword(pw, u.password_hash))) throw new ApiError(401, 'invalid_credentials', 'Şifre hatalı.');
    if (u.role === 'admin' && get<{ n: number }>(db, "SELECT COUNT(*) n FROM users WHERE role = 'admin' AND status = 'active'")!.n <= 1) throw new ApiError(409, 'last_admin', 'Son yönetici hesabı silinemez.');
    const uid = req.ctx.user!.id;
    db.prepare('DELETE FROM users WHERE id = ?').run(uid);
    audit(db, req.ctx.now, { id: uid, role: u.role }, 'user.delete_self', { type: 'user', id: uid }, 'ok');
    reply.clearCookie(SESSION_COOKIE(app.cfg), { path: '/' });
    return { status: 'deleted' };
  });
}
