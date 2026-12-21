import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import type { Config } from './config.ts';
import { type DB, get, migrate, openDb } from './db.ts';
import { readSession, type SessionUser, randomToken, sha256 } from './auth.ts';
import { ApiError } from './errors.ts';
import { pickLang, type Lang } from '../shared/i18n.ts';
import { registerApi } from './routes/api.ts';
import { registerAdminApi } from './routes/admin.ts';
import { registerPages } from './routes/pages.ts';
import { registerStatic } from './routes/static.ts';
import { expireDeals } from './repo/admin.ts';

export interface Ctx {
  now: string;
  user: SessionUser | null;
  lang: Lang;
  demo: boolean;
  anonId: string | null;
  cspNonce: string;
}

declare module 'fastify' {
  interface FastifyRequest { ctx: Ctx }
  interface FastifyInstance { db: DB; cfg: Config; clock: Clock }
}

export interface Clock { now(): string; set(iso: string | null): void }

export function makeClock(cfg: Config): Clock {
  let fixed: string | null = cfg.fakeNow;
  return {
    now: () => fixed ?? new Date().toISOString(),
    set: (iso) => { if (cfg.mode !== 'test') throw new Error('Saat yalnızca test modunda ayarlanabilir'); fixed = iso; },
  };
}

export const SESSION_COOKIE = (cfg: Config) => (cfg.cookieSecure ? '__Host-vtr_sid' : 'vtr_sid');
export const ANON_COOKIE = 'vtr_anon';

export function isDemo(db: DB, cfg: Config): boolean {
  if (cfg.mode === 'demo' || cfg.mode === 'test') return true;
  return !!get(db, 'SELECT 1 FROM stores WHERE is_demo = 1 LIMIT 1');
}

/** Üretimde demo verisi varsa açılışı reddeder ("Üretim başlangıcı" kabul testi). */
export function assertProductionClean(db: DB, cfg: Config) {
  if (cfg.mode !== 'production') return;
  const demoRows = ['stores', 'deals', 'reviews', 'submissions'].map((t) => (get<{ n: number }>(db, `SELECT COUNT(*) n FROM ${t} WHERE is_demo = 1`)!.n)).reduce((a, b) => a + b, 0);
  if (demoRows > 0) throw new Error(`Üretim veritabanında ${demoRows} demo kaydı var. Demo verisi gerçek ortama taşınamaz; temiz bir veritabanı kullanın.`);
  const seedAdmin = get(db, "SELECT 1 FROM users WHERE email = 'vitrin.tr72@gmail.com'");
  if (seedAdmin) throw new Error('v3.2 demo yönetici hesabı üretim veritabanında bulundu. Kaldırın ve admin:create ile güvenli yönetici oluşturun.');
}

export async function buildApp(cfg: Config, opts: { db?: DB } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: cfg.mode === 'test' || process.env.LOG_LEVEL === 'silent' ? false : { level: process.env.LOG_LEVEL || (cfg.mode === 'production' ? 'info' : 'warn'), redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: cfg.trustProxy,
    bodyLimit: 64 * 1024,
  });
  const db = opts.db ?? openDb(cfg.databasePath);
  migrate(db);
  assertProductionClean(db, cfg);
  app.decorate('db', db);
  app.decorate('cfg', cfg);
  app.decorate('clock', makeClock(cfg));
  await app.register(cookie);
  await app.register(rateLimit, { global: false, keyGenerator: (req) => req.ip });

  app.decorateRequest('ctx', null as unknown as Ctx);
  app.addHook('onRequest', async (req, reply) => {
    const now = app.clock.now();
    const user = readSession(db, req.cookies[SESSION_COOKIE(cfg)], now);
    const qLang = (req.query as Record<string, string> | undefined)?.lang;
    const lang = pickLang(qLang ?? req.cookies.vtr_lang ?? 'tr');
    if (qLang && (qLang === 'tr' || qLang === 'en') && req.cookies.vtr_lang !== qLang) {
      reply.setCookie('vtr_lang', qLang, { path: '/', sameSite: 'lax', maxAge: 31536000, secure: cfg.cookieSecure });
    }
    req.ctx = { now, user, lang, demo: isDemo(db, cfg), anonId: req.cookies[ANON_COOKIE] ?? null, cspNonce: randomToken(16) };

    // Durum değiştiren isteklerde: aynı köken zorunlu; oturumlu istekte CSRF belirteci zorunlu
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      const origin = req.headers.origin;
      const host = req.headers.host;
      const allowed = new Set([cfg.publicOrigin, `http://${host}`, `https://${host}`]);
      if (origin && !allowed.has(origin)) return sendError(reply, new ApiError(403, 'bad_origin', 'İstek kaynağı reddedildi'));
      if (!origin && req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return sendError(reply, new ApiError(403, 'bad_origin', 'İstek kaynağı reddedildi'));
      if (req.url.startsWith('/api/') && !req.url.startsWith('/api/v1/auth/login') && !req.url.startsWith('/api/v1/auth/register') && !req.url.startsWith('/api/v1/auth/password-reset') && !req.url.startsWith('/api/v1/auth/verify-email') && !req.url.startsWith('/__test/')) {
        if (user && req.headers['x-csrf-token'] !== user.csrf) return sendError(reply, new ApiError(403, 'csrf_failed', 'Oturum doğrulaması başarısız. Sayfayı yenileyip tekrar deneyin.'));
      }
    }
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    if (cfg.publicOrigin.startsWith('https://')) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const ct = String(reply.getHeader('content-type') ?? '');
    if (ct.includes('text/html')) {
      reply.header('Content-Security-Policy', [
        "default-src 'self'", `script-src 'self' 'nonce-${req.ctx?.cspNonce ?? 'none'}'`, `style-src 'self' 'nonce-${req.ctx?.cspNonce ?? 'none'}'`, "img-src 'self' data:", "font-src 'self'",
        "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
      ].join('; '));
    }
    // Oturuma bağlı/özel yanıtlar paylaşılan önbelleğe girmez
    if (!reply.getHeader('cache-control')) reply.header('Cache-Control', req.ctx?.user || req.url.startsWith('/api/') ? 'private, no-store' : 'no-cache');
    if (req.ctx?.user) reply.header('Vary', 'Cookie');
    return payload;
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) return sendError(reply, err);
    if (err instanceof ZodError) return sendError(reply, new ApiError(422, 'validation_failed', 'Gönderilen veriler geçersiz', err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.statusCode === 429) return sendError(reply, new ApiError(429, 'rate_limited', 'Çok fazla deneme yapıldı. Lütfen biraz bekleyip tekrar deneyin.'));
    if (e.statusCode && e.statusCode < 500) return sendError(reply, new ApiError(e.statusCode, e.code ?? 'bad_request', e.message));
    req.log.error(err);
    return sendError(reply, new ApiError(500, 'internal_error', 'Beklenmeyen bir hata oluştu'));
  });

  registerStatic(app);
  registerApi(app);
  registerAdminApi(app);
  registerPages(app);

  if (cfg.mode === 'test') {
    app.post('/__test/clock', async (req) => { app.clock.set((req.body as { now: string | null }).now); return { now: app.clock.now() }; });
    app.get('/__test/outbox', async () => db.prepare('SELECT to_email, subject, body FROM mail_outbox ORDER BY id DESC LIMIT 20').all());
  }

  // Süresi dolan kampanyaları dakikada bir "expired" durumuna çek (görünürlük zaten zaman kuralına bağlı)
  const timer = setInterval(() => { try { expireDeals(db, app.clock.now()); } catch (e) { app.log.error(e); } }, 60_000);
  timer.unref();
  app.addHook('onClose', async () => { clearInterval(timer); if (!opts.db) db.close(); });
  return app;
}

export function sendError(reply: FastifyReply, e: ApiError) {
  return reply.code(e.status).header('content-type', 'application/json; charset=utf-8').send({ error: { code: e.code, message: e.message, ...(e.details !== undefined ? { details: e.details } : {}) } });
}

/** Anonim oy anahtarı: HttpOnly çerezdeki rastgele değerin özeti (kişiyle eşleşmez). */
export function voterKey(req: FastifyRequest, reply: FastifyReply, cfg: Config): string {
  if (req.ctx.user) return `u:${req.ctx.user.id}`;
  let anon = req.ctx.anonId;
  if (!anon || !/^[A-Za-z0-9_-]{20,60}$/.test(anon)) {
    anon = randomToken(18);
    reply.setCookie(ANON_COOKIE, anon, { path: '/', httpOnly: true, sameSite: 'lax', secure: cfg.cookieSecure, maxAge: 31536000 });
  }
  return `a:${sha256(anon).slice(0, 32)}`;
}
