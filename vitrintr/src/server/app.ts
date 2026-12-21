import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { constants } from 'node:zlib';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import compress from '@fastify/compress';
import fstatic from '@fastify/static';
import { mailEnabled, ROOT, type Config } from './config.ts';
import { Db, migrate, openRaw } from './db.ts';
import { makeAuth, type SessionUser } from './auth.ts';
import { makeMailer } from './mail.ts';
import { Catalog, type DealQuery, type StoreQuery } from './catalog.ts';
import { Content, ContentError } from './content.ts';
import { can, isStaff } from './permissions.ts';
import { registerAdmin } from './admin.ts';
import { layout, makeCtx, type Ctx, type Page } from './views/layout.ts';
import * as V from './views/pages.ts';
import { safeJson, spa } from './views/spa.ts';
import type { CatalogPayload, Lang, PaymentCode, Store } from '../shared/types.ts';
import { PAYMENT_CODES } from '../shared/types.ts';
import { parseTry } from '../shared/money.ts';
import { basket } from '../shared/basket.ts';
import { search, makeDoc } from '../shared/search.ts';
import { problems, reviewSchema, ticketSchema } from '../shared/schema.ts';
import { successRate, validUntil } from '../shared/deals.ts';
import { istanbulDate, DAY } from '../shared/time.ts';

export interface Services { app: FastifyInstance; config: Config; db: Db; catalog: Catalog; content: Content; auth: ReturnType<typeof makeAuth>; user(req: FastifyRequest): Promise<SessionUser | null>; ctx(req: FastifyRequest): Ctx; page(reply: FastifyReply, c: Ctx, p: Page, status?: number): FastifyReply; limit(req: FastifyRequest, bucket: string, max: number, windowMs: number): void }

const EVENTS = ['search', 'search_empty', 'compare_add', 'coupon_copy', 'store_out'];

export async function buildApp(config: Config): Promise<Services> {
  const db = new Db(config.dbPath), authDb = openRaw(config.dbPath), auth = makeAuth(config, authDb, makeMailer(config));
  await auth.migrate();
  migrate(db);
  const catalog = new Catalog(db, () => config.now()), content = new Content(db, catalog);
  const dist = path.join(ROOT, 'dist/public'), manifestFile = path.join(ROOT, 'dist/assets.json');
  if (!existsSync(manifestFile)) throw new Error('Önce derleyin: npm run build');
  const built = JSON.parse(readFileSync(manifestFile, 'utf8')) as { version: string; assets: Record<string, string> };

  const app = Fastify({ trustProxy: config.trustProxy, bodyLimit: 2_200_000, logger: config.env === 'production' && !process.env.NODE_TEST_CONTEXT ? { level: 'info', serializers: { req: (r) => ({ method: r.method, url: r.url?.split('?')[0] }) } } : false, routerOptions: { ignoreTrailingSlash: true } });
  app.addHook('onClose', async () => { db.close(); authDb.close(); });
  await app.register(cookie); await app.register(formbody); await app.register(compress, { global: true, threshold: 1024, brotliOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } } });

  // --- Güvenlik başlıkları ve CSRF -------------------------------------------------
  const https = config.baseUrl.startsWith('https://');
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:${catalog.data.site.photos ? ' https://images.unsplash.com https://t2.gstatic.com' : ''}; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'${https ? '; upgrade-insecure-requests' : ''}`,
      'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()', 'cross-origin-opener-policy': 'same-origin',
      ...(https ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin !== new URL(config.baseUrl).origin) {
      return reply.code(403).send({ error: { code: 'bad_origin', message: 'İstek bu siteden gelmiyor.' } });
    }
  });

  const hits = new Map<string, { n: number; reset: number }>();
  const limit: Services['limit'] = (req, bucket, max, windowMs) => {
    if (!config.rateLimits) return;
    const now = Date.now(), key = `${bucket}:${req.ip}`;
    if (hits.size > 20_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    const h = hits.get(key);
    if (!h || h.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return; }
    if (++h.n > max) throw Object.assign(new ContentError(429, 'rate_limited', `Çok fazla istek. ${Math.ceil((h.reset - now) / 60_000)} dakika sonra yeniden deneyin.`), { retryAfter: Math.ceil((h.reset - now) / 1000) });
  };

  const headersOf = (req: FastifyRequest) => { const h = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (v != null) h.set(k, Array.isArray(v) ? v.join(', ') : String(v)); h.set('x-vitrintr-ip', req.ip); return h; };
  const user = (req: FastifyRequest) => (req.headers.cookie?.includes('vitrintr') ? auth.user(headersOf(req)) : Promise.resolve(null));
  const ctx = (req: FastifyRequest): Ctx => {
    const en = /^\/en(\/|\?|$)/.test(req.url), p = en ? req.url.slice(3) : req.url;
    return makeCtx(config, en ? 'en' : 'tr', p.startsWith('/') ? p : `/${p}`, catalog.now, built.assets, built.version);
  };
  const page: Services['page'] = (reply, c, p, status = 200) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', p.admin ? 'private, no-store' : 'no-cache');
    return reply.code(status).type('text/html; charset=utf-8').send(layout(c, p));
  };
  const publicStore = (s: Store) => { const { status: _s, version: _v, ...x } = s; return { ...x, rating: catalog.rating(s.id) }; };
  const publicDeal = (d: ReturnType<Catalog['liveDeals']>[number]) => { const { status: _s, version: _v, ...x } = d; return { ...x, votes: catalog.votes(d.id), validUntil: validUntil(d), expired: false }; };
  /** Son 45 günde bitenler "süresi dolanlar" düğmesi için gider; kodları gönderilmez. */
  const recentlyExpired = () => catalog.data.deals.filter((d) => catalog.phase(d) === 'expired' && catalog.storeStatus(d.storeId) === 'published' && d.endsAt! > catalog.now - 45 * DAY).map((d) => ({ ...publicDeal(d), code: '', expired: true }));
  const payload = (): CatalogPayload => ({ now: catalog.now, version: built.version, env: config.env, site: catalog.data.site, categories: catalog.visibleCategories, stores: catalog.data.published.map(publicStore), deals: [...catalog.liveDeals().map(publicDeal), ...recentlyExpired()] });
  let cached: { snap: unknown; live: string; json: string } | null = null;
  /** Katalog ve yayındaki fırsatlar değişmedikçe aynı metin kullanılır; saat ayrı yazılır. */
  const payloadJson = () => {
    const snap = catalog.data, live = catalog.liveDeals().map((d) => d.id).join();
    if (cached?.snap !== snap || cached.live !== live) { const { now: _n, ...rest } = payload(); cached = { snap, live, json: safeJson(rest) }; }
    return `{"now":${catalog.now},${cached.json.slice(1)}`;
  };
  /** Keşif sayfaları: özgün arayüz + aynı içeriğin betiksiz hâli. */
  const spaPage = (reply: FastifyReply, c: Ctx, p: Page) => {
    if (!reply.hasHeader('cache-control')) reply.header('cache-control', 'no-cache');
    if (!catalog.data.site.maintenanceMode) return reply.type('text/html; charset=utf-8').send(spa(c, p, payloadJson()));
    const { L } = c;
    return page(reply.header('retry-after', '3600').header('cache-control', 'no-store'), c, V.errorPage(c, 503, L('Kısa süreli bakımdayız', 'Under maintenance'), L('Kısa süre içinde yeniden yayındayız.', 'We will be back shortly.')), 503);
  };
  const S: Services = { app, config, db, catalog, content, auth, user, ctx, page, limit };

  app.setErrorHandler((err: any, req, reply) => {
    const known = err instanceof ContentError, status = known ? err.status : err.statusCode && err.statusCode < 500 ? err.statusCode : 500;
    if (status >= 500) req.log.error(err);
    if (err.retryAfter) reply.header('retry-after', err.retryAfter);
    const message = known ? err.message : status === 500 ? 'Beklenmeyen bir hata oluştu.' : 'İstek işlenemedi.';
    reply.header('cache-control', 'no-store');
    if (req.url.startsWith('/api/')) return reply.code(status).send({ error: { code: known ? err.code : status === 500 ? 'internal' : 'bad_request', message, ...(known && err.issues.length ? { issues: err.issues } : {}) } });
    const c = ctx(req);
    return page(reply, c, V.errorPage(c, status, c.L('Bir sorun oluştu', 'Something went wrong'), c.L(message, status === 429 ? 'Too many requests. Try again later.' : 'The request could not be completed.')), status);
  });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: { code: 'not_found', message: 'Adres bulunamadı.' } });
    if (/\.[a-z0-9]{2,12}(\?|$)/i.test(req.url)) return reply.code(404).type('text/plain; charset=utf-8').send('Bulunamadı');
    const c = ctx(req);
    return page(reply, c, V.errorPage(c, 404, c.L('Sayfa bulunamadı', 'Page not found'), c.L('Adres değişmiş veya yanlış yazılmış olabilir.', 'The address may have changed or been mistyped.')), 404);
  });

  // --- Statik dosyalar --------------------------------------------------------------
  await app.register(fstatic, { root: dist, serve: false });
  app.get('/assets/*', (req, reply) => reply.header('cache-control', 'public, max-age=31536000, immutable').sendFile(`assets/${(req.params as Record<string, string>)['*']}`, { cacheControl: false }));
  app.get('/icons/*', (req, reply) => reply.header('cache-control', 'public, max-age=86400').sendFile(`icons/${(req.params as Record<string, string>)['*']}`, { cacheControl: false }));
  app.get('/sw.js', (_q, reply) => reply.header('cache-control', 'no-cache').sendFile('sw.js', { cacheControl: false }));
  app.get('/manifest.webmanifest', (_q, reply) => reply.type('application/manifest+json').header('cache-control', 'public, max-age=3600').send({
    id: '/', name: 'VitrinTR', short_name: 'VitrinTR', description: 'Mağazaların kargo, iade ve ödeme koşullarını karşılaştırın.', lang: 'tr', dir: 'ltr', start_url: '/?kaynak=uygulama', scope: '/', display: 'standalone', background_color: '#ffffff', theme_color: '#ffffff', categories: ['shopping'],
    icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' }, { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
    shortcuts: [{ name: 'Mağazalar', url: '/magazalar', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }, { name: 'Fırsatlar', url: '/firsatlar', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }, { name: 'Karşılaştır', url: '/karsilastir', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }],
  }));
  app.get('/robots.txt', (_q, reply) => reply.type('text/plain').send(config.env === 'production' ? `User-agent: *\nDisallow: /api/\nDisallow: /yonetim\nDisallow: /hesap\nDisallow: /en/hesap\nSitemap: ${config.baseUrl}/sitemap.xml\n` : 'User-agent: *\nDisallow: /\n'));
  app.get('/sitemap.xml', (_q, reply) => {
    const paths: [string, number?][] = [['/'], ['/nasil-calisir'], ['/gizlilik'], ...(catalog.data.published.length ? [['/magazalar'] as [string]] : []), ...(catalog.liveDeals().length ? [['/firsatlar'] as [string]] : []),
      ...catalog.visibleCategories.filter((k) => catalog.data.published.some((s) => s.categories.includes(k.id))).map((k) => [`/kategori/${k.slug}`] as [string]), ...catalog.data.published.map((s) => [`/magaza/${s.slug}`, s.updatedAt] as [string, number]), ...catalog.liveDeals().map((d) => [`/firsat/${d.slug}`, d.updatedAt] as [string, number])];
    const u = (p: string, l: Lang) => config.baseUrl + (l === 'en' ? (p === '/' ? '/en' : `/en${p}`) : p);
    return reply.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${paths.flatMap(([p, at]) => (['tr', 'en'] as const).map((l) => `<url><loc>${u(p, l)}</loc>${at ? `<lastmod>${new Date(at).toISOString()}</lastmod>` : ''}<xhtml:link rel="alternate" hreflang="tr" href="${u(p, 'tr')}"/><xhtml:link rel="alternate" hreflang="en" href="${u(p, 'en')}"/></url>`)).join('\n')}\n</urlset>`);
  });
  app.get('/.well-known/assetlinks.json', (_q, reply) => (config.androidPackage && config.androidFingerprints.length ? reply.send([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: config.androidPackage, sha256_cert_fingerprints: config.androidFingerprints } }]) : reply.code(404).send({ error: { code: 'not_configured', message: 'Android kimliği yapılandırılmadı.' } })));

  // --- Sayfalar -----------------------------------------------------------------------
  const paramsOf = (req: FastifyRequest) => { const i = req.url.indexOf('?'), p = new URLSearchParams(i < 0 ? '' : req.url.slice(i)); for (const [k, v] of [...p]) if (!v) p.delete(k); p.delete('kaynak'); return p; };
  const pick = <T extends string>(v: string | null, all: readonly T[]) => (v && (all as readonly string[]).includes(v) ? (v as T) : null);
  function storeQuery(p: URLSearchParams, category: string | null): StoreQuery {
    const q = (p.get('q') ?? '').slice(0, 120);
    return { q, category: category ?? catalog.category(p.get('kat') ?? '')?.id ?? null, hasDeal: p.get('firsat') === '1', ids: p.has('ids') ? p.get('ids')!.split(',').slice(0, 200) : null,
      sort: pick(p.get('sirala'), ['az', 'rating', 'returns', 'reviews'] as const) ?? (q ? 'relevance' : 'recommended'),
      filters: { payments: p.getAll('odeme').filter((x): x is PaymentCode => (PAYMENT_CODES as readonly string[]).includes(x)), minReturns: /^\d{1,3}$/.test(p.get('iade') ?? '') ? Number(p.get('iade')) : null, delivery: pick(p.get('teslimat'), ['same-day', 'fast'] as const), shipping: pick(p.get('kargo'), ['free', 'lte500'] as const), minRating: pick(p.get('puan'), ['3', '4', '4.5'] as const) ? Number(p.get('puan')) : null } };
  }
  const dealQuery = (p: URLSearchParams): DealQuery => ({ storeId: catalog.bySlug(p.get('magaza') ?? '')?.id ?? null, category: catalog.category(p.get('kat') ?? '')?.id ?? null, kind: pick(p.get('tur'), ['code', 'nocode'] as const), today: p.get('bugun') === '1', favs: p.has('fav') ? p.get('fav')!.split(',').slice(0, 200) : null });
  /** Yorumda soyadın yalnızca baş harfi görünür. */
  const shortName = (n: string) => { const w = n.trim().split(/\s+/); return w.length > 1 ? `${w.slice(0, -1).join(' ')} ${w.at(-1)![0]!.toLocaleUpperCase('tr')}.` : w[0]!; };
  const reviewsOf = (id: string): V.PublicReview[] => (db.all(`SELECT r.id, r.rating, r.body, r.updated_at at, u.name author, (SELECT count(*) FROM review_helpful h WHERE h.review_id = r.id) helpful FROM review r JOIN "user" u ON u.id = r.user_id WHERE r.store_id = ? AND r.status = 'published' ORDER BY r.updated_at DESC LIMIT 50`, id) as V.PublicReview[]).map((r) => ({ ...r, author: shortName(r.author) }));
  const nextOf = (req: FastifyRequest) => { const n = (req.query as Record<string, string>).sonra ?? ''; return /^\/(?![/\\])[^\s\\]*$/.test(n) ? n : ''; };

  type H = (req: FastifyRequest, reply: FastifyReply, c: Ctx) => unknown;
  const get = (p: string, h: H) => { for (const pre of ['', '/en']) app.get(p === '/' ? pre || '/' : pre + p, (req, reply) => h(req, reply, ctx(req))); };
  get('/', (_q, r, c) => spaPage(r, c, V.home(c, catalog)));
  const listPage = (req: FastifyRequest, r: FastifyReply, c: Ctx, base: string, category: string | null, title: string) => {
    const params = paramsOf(req), query = storeQuery(params, category), list = catalog.listStores(query);
    const n = Number(params.get('sayfa')), pageNo = Number.isInteger(n) && n > 0 && n <= 500 ? n : 1;
    return spaPage(r, c, V.storeList(c, catalog, { query, params, base: c.url(base), page: pageNo }, list, title, list.fuzzy ? (list.stores[0] ?? null) : null));
  };
  get('/magazalar', (q, r, c) => listPage(q, r, c, '/magazalar', null, c.L('Mağazalar', 'Stores')));
  get('/kategori/:slug', (q, r, c) => { const k = catalog.category((q.params as { slug: string }).slug); return k ? listPage(q, r, c, `/kategori/${k.slug}`, k.id, k.name[c.lang]) : r.callNotFound(); });
  get('/magaza/:slug', (q, r, c) => {
    const s = catalog.bySlug((q.params as { slug: string }).slug);
    if (!s || s.status === 'review') return r.callNotFound();
    if (s.status === 'archived') return page(r, c, V.errorPage(c, 410, c.L('Bu mağaza artık listelenmiyor', 'This store is no longer listed'), c.L('Kayıt yayından kaldırıldı.', 'The record has been removed.')), 410);
    const raw = (paramsOf(q).get('sepet') ?? '').slice(0, 16);
    return spaPage(r, c, V.storePage(c, catalog, s, reviewsOf(s.id), raw, raw ? parseTry(raw) || null : null));
  });
  get('/firsatlar', (q, r, c) => { const p = paramsOf(q); return spaPage(r, c, V.dealsPage(c, catalog, dealQuery(p), p)); });
  get('/firsat/:slug', (q, r, c) => {
    const d = catalog.data.deals.find((x) => x.slug === (q.params as { slug: string }).slug), ph = d && catalog.phase(d);
    if (!d || !['live', 'expired', 'scheduled'].includes(ph!)) return r.callNotFound();
    return ph === 'live' ? spaPage(r, c, V.dealPage(c, catalog, d)) : page(r, c, V.dealPage(c, catalog, d), ph === 'expired' ? 410 : 200);
  });
  get('/karsilastir', (q, r, c) => {
    const p = paramsOf(q), ids = [...new Set((p.get('m') ?? '').split(',').filter(Boolean))].slice(0, 12), add = p.get('ekle'), cut = p.get('cikar');
    if (p.has('ekle') || cut) {
      const next = cut && add ? ids.map((x) => (x === cut ? add : x)) : add ? [...ids, add] : ids;
      return r.redirect(c.url(`/karsilastir?m=${[...new Set(next)].slice(0, 4).map(encodeURIComponent).join(',')}${p.get('fark') === '1' ? '&fark=1' : ''}`), 303);
    }
    return spaPage(r, c, V.comparePage(c, catalog, ids.slice(0, 4), p.get('fark') === '1'));
  });
  get('/favoriler', (_q, r, c) => spaPage(r, c, V.shell(c, 'favorites', c.L('Favoriler', 'Favourites'), 'favs')));
  get('/hesap', (_q, r, c) => page(r, c, V.shell(c, 'account', c.L('Profil', 'Profile'), 'account')));
  for (const m of ['giris', 'kayit', 'parola', 'yeni-parola'] as const) get(`/${m}`, (q, r, c) => page(r, c, V.authPage(c, m, mailEnabled(config), nextOf(q))));
  get('/iletisim', (q, r, c) => page(r, c, V.contactPage(c, catalog, paramsOf(q))));
  const ticketRow = (ref: string) => db.get('SELECT ref, status, outcome, updated_at FROM ticket WHERE ref = ?', ref.trim().toUpperCase()) as { status: string; outcome: string; updated_at: number } | undefined;
  get('/takip', (q, r, c) => { limit(q, 'track', 30, 600_000); const no = (paramsOf(q).get('no') ?? '').slice(0, 20); r.header('cache-control', 'private, no-store'); return page(r, c, V.trackPage(c, no.toUpperCase(), ticketRow(no))); });
  get('/nasil-calisir', (_q, r, c) => page(r, c, V.howPage(c)));
  get('/gizlilik', (_q, r, c) => page(r, c, V.privacyPage(c)));
  get('/cevrimdisi', (_q, r, c) => page(r, c, V.errorPage(c, 200, c.L('Bağlantı yok', 'You are offline'), c.L('Bu sayfa daha önce açılmadığı için çevrimdışı gösterilemiyor.', 'This page has not been opened before, so it is not available offline.'))));

  // --- API ------------------------------------------------------------------------------
  const API = '/api/v1';
  app.addHook('onSend', async (req, reply) => { if (req.url.startsWith('/api/') && !reply.hasHeader('cache-control')) reply.header('cache-control', 'no-store'); });
  const paged = <T>(p: URLSearchParams, items: T[]) => { const size = Math.min(Math.max(Number(p.get('limit')) || 24, 1), 100), no = Math.max(Math.floor(Number(p.get('sayfa')) || 1), 1); return { items: items.slice((no - 1) * size, no * size), page: no, pageSize: size, total: items.length }; };
  const need = async (req: FastifyRequest) => { const u = await user(req); if (!u) throw new ContentError(401, 'unauthenticated', 'Giriş yapmanız gerekiyor.'); return u; };

  app.get('/healthz', () => { db.get('SELECT 1'); return { ok: true, version: built.version }; });
  app.get(`${API}/time`, () => ({ now: catalog.now, version: built.version }));
  app.get(`${API}/catalog`, (_q, reply) => { if (catalog.data.site.maintenanceMode) throw new ContentError(503, 'maintenance', 'Bakım çalışması sürüyor.'); return reply.type('application/json; charset=utf-8').send(payloadJson()); });
  app.get(`${API}/stores`, (req) => { const p = paramsOf(req), r = catalog.listStores(storeQuery(p, null)), x = paged(p, r.stores); return { ...x, items: x.items.map((s) => ({ ...publicStore(s), liveDeals: catalog.liveDeals(s.id).length })), fuzzy: r.fuzzy, unknownExcluded: r.unknownExcluded }; });
  app.get(`${API}/stores/:slug`, (req) => { const s = catalog.bySlug((req.params as { slug: string }).slug); if (s?.status !== 'published') throw new ContentError(404, 'not_found', 'Mağaza bulunamadı.'); return { ...publicStore(s), deals: catalog.liveDeals(s.id).map(publicDeal), reviews: reviewsOf(s.id) }; });
  app.get(`${API}/deals`, (req) => { const p = paramsOf(req), x = paged(p, catalog.listDeals(dealQuery(p))); return { ...x, items: x.items.map(publicDeal) }; });
  app.get(`${API}/suggest`, (req) => {
    const p = paramsOf(req), q = (p.get('q') ?? '').slice(0, 120), en = p.get('dil') === 'en';
    if (!q.trim()) return { items: [] };
    const cats = catalog.visibleCategories.filter((k) => catalog.data.published.some((s) => s.categories.includes(k.id)));
    const cm = search(cats.map((k) => makeDoc(k.id, en ? k.name.en : k.name.tr, '', [k.name.tr, k.name.en, k.keywords])), q);
    const sm = catalog.listStores({ ...storeQuery(new URLSearchParams(), null), q, sort: 'relevance' });
    const pre = en ? '/en' : '';
    return { items: [...sm.stores.slice(0, 5).map((s) => ({ type: 'store', label: s.name, hint: s.domain, url: `${pre}/magaza/${s.slug}` })), ...(sm.fuzzy && cm.fuzzy ? [] : cats.filter((k) => cm.scores.has(k.id) && !cm.fuzzy).slice(0, 2).map((k) => ({ type: 'category', label: en ? k.name.en : k.name.tr, hint: en ? 'Category' : 'Kategori', url: `${pre}/kategori/${k.slug}` })))] };
  });
  app.get(`${API}/basket`, (req) => {
    const p = paramsOf(req), s = catalog.store(p.get('storeId') ?? ''), amount = Number(p.get('amount'));
    if (s?.status !== 'published') throw new ContentError(404, 'not_found', 'Mağaza bulunamadı.');
    if (!Number.isSafeInteger(amount) || amount <= 0) throw new ContentError(422, 'invalid', 'Tutar kuruş cinsinden pozitif tam sayı olmalı.');
    const t = s.terms.shipping;
    return basket(catalog.liveDeals(s.id), amount, t && catalog.now < t.recheckAt ? t.value : null);
  });
  const hash = (s: string) => createHash('sha256').update(config.secret).update(s).digest('base64url');
  const guestId = (req: FastifyRequest) => (/^[0-9a-f-]{36}$/.test(req.cookies.vt_oy ?? '') ? req.cookies.vt_oy! : null);
  /** Oy sahibi: üyede hesap, misafirde rastgele çerez. Veritabanına yalnızca özeti yazılır. */
  const voterOf = async (req: FastifyRequest, reply: FastifyReply) => {
    const u = await user(req); if (u) return hash(`u:${u.id}`);
    let id = guestId(req);
    if (!id) { id = randomUUID(); reply.setCookie('vt_oy', id, { httpOnly: true, sameSite: 'lax', secure: https, path: '/api/v1', maxAge: 180 * 86_400 }); }
    return hash(`g:${id}`);
  };
  app.post(`${API}/deals/:id/vote`, async (req, reply) => {
    limit(req, 'vote', 30, 3_600_000);
    const d = catalog.data.deals.find((x) => x.id === (req.params as { id: string }).id), worked = (req.body as { worked?: unknown } | null)?.worked;
    if (!d || catalog.phase(d) !== 'live') throw new ContentError(404, 'not_found', 'Fırsat yayında değil.');
    if (typeof worked !== 'boolean' && worked !== null) throw new ContentError(422, 'invalid', 'worked alanı true, false veya null olmalı.');
    const voter = await voterOf(req, reply);
    if (worked === null) db.run('DELETE FROM deal_vote WHERE deal_id = ? AND voter = ?', d.id, voter);
    else db.run('INSERT INTO deal_vote (deal_id, voter, worked, at) VALUES (?,?,?,?) ON CONFLICT DO UPDATE SET worked = excluded.worked, at = excluded.at', d.id, voter, worked ? 1 : 0, catalog.now);
    catalog.invalidate();
    const v = catalog.votes(d.id);
    const en = (req.query as Record<string, string>).dil === 'en', L = (a: string, b: string) => (en ? b : a);
    return { ...v, yourVote: worked, text: V.voteText({ L, lang: en ? 'en' : 'tr' }, v.worked + v.failed, v.worked, v.failed, successRate(v), v.lastAt) };
  });
  app.post(`${API}/tickets`, async (req, reply) => {
    limit(req, 'ticket', 10, 3_600_000);
    const r = ticketSchema.safeParse(req.body);
    if (!r.success) throw new ContentError(422, 'invalid', 'Alanları kontrol edin.', problems(r.error));
    const t = r.data, old = db.get('SELECT ref, status FROM ticket WHERE idempotency_key = ?', t.key);
    if (old) return reply.code(200).send({ ref: old.ref, status: old.status });
    const u = await user(req), ref = `VT-${[...randomBytes(8)].map((b) => 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'[b % 31]).join('')}`;
    const fk = (table: string, id: string) => (id && db.get(`SELECT 1 FROM ${table} WHERE id = ?`, id) ? id : null);
    db.run('INSERT INTO ticket (id, ref, idempotency_key, type, name, email, message, store_id, deal_id, review_id, user_id, url, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (idempotency_key) DO NOTHING',
      randomUUID(), ref, t.key, t.type, t.name, t.email, t.message, fk('store', t.storeId), fk('deal', t.dealId), fk('review', t.reviewId), u?.id ?? null, t.url, catalog.now, catalog.now);
    const saved = db.get('SELECT ref, status FROM ticket WHERE idempotency_key = ?', t.key)!;
    return reply.code(201).send({ ref: saved.ref, status: saved.status });
  });
  app.get(`${API}/tickets/:ref`, (req) => { limit(req, 'track', 30, 600_000); const t = ticketRow((req.params as { ref: string }).ref); if (!t) throw new ContentError(404, 'not_found', 'Başvuru bulunamadı.'); return t; });
  app.post(`${API}/reviews`, async (req, reply) => {
    const u = await need(req); limit(req, 'review', 10, 3_600_000);
    const r = reviewSchema.safeParse(req.body);
    if (!r.success) throw new ContentError(422, 'invalid', 'Alanları kontrol edin.', problems(r.error));
    if (catalog.storeStatus(r.data.storeId) !== 'published') throw new ContentError(404, 'not_found', 'Mağaza bulunamadı.');
    const { rating, body, storeId } = r.data;
    db.run(`INSERT INTO review (id, store_id, user_id, rating, body, created_at, updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT (store_id, user_id) DO UPDATE SET rating = excluded.rating, body = excluded.body, status = 'pending', reason = '', updated_at = excluded.updated_at`, randomUUID(), storeId, u.id, rating, body, catalog.now, catalog.now);
    catalog.invalidate();
    return reply.code(201).send({ status: 'pending' });
  });
  app.post(`${API}/reviews/:id/helpful`, async (req, reply) => {
    limit(req, 'vote', 30, 3_600_000);
    const id = (req.params as { id: string }).id, r = db.get("SELECT user_id FROM review WHERE id = ? AND status = 'published'", id), u = await user(req);
    if (!r) throw new ContentError(404, 'not_found', 'Yorum bulunamadı.');
    if (u?.id === r.user_id) throw new ContentError(422, 'own_review', 'Kendi yorumunuzu işaretleyemezsiniz.');
    const voter = await voterOf(req, reply), on = !db.run('DELETE FROM review_helpful WHERE review_id = ? AND voter = ?', id, voter);
    if (on) db.run('INSERT INTO review_helpful (review_id, voter) VALUES (?,?)', id, voter);
    return { helpful: on, count: db.get('SELECT count(*) n FROM review_helpful WHERE review_id = ?', id)!.n };
  });
  app.delete(`${API}/reviews/:id`, async (req, reply) => { const u = await need(req); const n = db.run('DELETE FROM review WHERE id = ? AND user_id = ?', (req.params as { id: string }).id, u.id); catalog.invalidate(); if (!n) throw new ContentError(404, 'not_found', 'Yorum bulunamadı.'); return reply.code(204).send(); });

  const favs = (id: string) => db.all("SELECT f.store_id FROM favorite f JOIN store s ON s.id = f.store_id WHERE f.user_id = ? AND s.status = 'published' ORDER BY f.at DESC", id).map((r) => r.store_id as string);
  const mine = (id: string) => db.all('SELECT r.id, r.store_id storeId, s.name store, s.slug, r.rating, r.body, r.status, r.reason, r.updated_at updatedAt FROM review r JOIN store s ON s.id = r.store_id WHERE r.user_id = ? ORDER BY r.updated_at DESC', id);
  app.get(`${API}/me`, async (req) => { const u = await user(req), g = guestId(req), voter = u ? hash(`u:${u.id}`) : g ? hash(`g:${g}`) : null; return {
    votes: voter ? Object.fromEntries(db.all('SELECT deal_id, worked FROM deal_vote WHERE voter = ?', voter).map((r) => [r.deal_id, !!r.worked])) : {}, helpful: voter ? db.all('SELECT review_id FROM review_helpful WHERE voter = ?', voter).map((r) => r.review_id) : [], signUp: mailEnabled(config), user: u && { id: u.id, name: u.name, email: u.email, role: u.role, twoFactorEnabled: u.twoFactorEnabled, staff: isStaff(u.role) }, favorites: u ? favs(u.id) : [], reviews: u ? mine(u.id) : [] }; });
  app.post(`${API}/me/favorites/merge`, async (req) => {
    const u = await need(req), ids = (req.body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || ids.length > 500 || ids.some((x) => typeof x !== 'string')) throw new ContentError(422, 'invalid', 'ids bir liste olmalı.');
    db.tx(() => { for (const id of new Set(ids as string[])) if (catalog.store(id)) db.run('INSERT OR IGNORE INTO favorite (user_id, store_id, at) VALUES (?,?,?)', u.id, id, catalog.now); });
    return { favorites: favs(u.id) };
  });
  app.put(`${API}/me/favorites/:id`, async (req) => { const u = await need(req), id = (req.params as { id: string }).id; if (catalog.storeStatus(id) !== 'published') throw new ContentError(404, 'not_found', 'Mağaza bulunamadı.'); db.run('INSERT OR IGNORE INTO favorite (user_id, store_id, at) VALUES (?,?,?)', u.id, id, catalog.now); return { favorites: favs(u.id) }; });
  app.delete(`${API}/me/favorites/:id`, async (req) => { const u = await need(req); db.run('DELETE FROM favorite WHERE user_id = ? AND store_id = ?', u.id, (req.params as { id: string }).id); return { favorites: favs(u.id) }; });
  app.get(`${API}/me/export`, async (req, reply) => {
    const u = await need(req);
    return reply.header('content-disposition', 'attachment; filename="vitrintr-verilerim.json"').send({ account: { name: u.name, email: u.email, role: u.role }, favorites: favs(u.id), reviews: mine(u.id), requests: db.all('SELECT ref, type, message, name, email, url, status, outcome, created_at createdAt FROM ticket WHERE user_id = ?', u.id) });
  });
  app.post(`${API}/events`, (req, reply) => {
    limit(req, 'event', 300, 3_600_000);
    const b = req.body as { name?: string; storeId?: string } | null;
    if (!b || !EVENTS.includes(b.name ?? '')) throw new ContentError(422, 'invalid', 'Bilinmeyen olay.');
    const target = ['coupon_copy', 'store_out', 'compare_add'].includes(b.name!) && typeof b.storeId === 'string' && catalog.store(b.storeId) ? b.storeId : '';
    db.run('INSERT INTO event_daily (day, name, target, count) VALUES (?,?,?,1) ON CONFLICT DO UPDATE SET count = count + 1', istanbulDate(catalog.now), b.name!, target);
    return reply.code(204).send();
  });

  // --- Kimlik (Better Auth) ----------------------------------------------------------------
  app.route({ method: ['GET', 'POST'], url: '/api/auth/*', handler: async (req, reply) => {
    const body = req.method === 'POST' ? JSON.stringify(req.body ?? {}) : undefined, h = headersOf(req);
    if (body) { h.set('content-type', 'application/json'); h.delete('content-length'); }
    const r = await auth.handler(new Request(new URL(req.url, config.baseUrl), { method: req.method, headers: h, body }));
    reply.code(r.status);
    r.headers.forEach((v, k) => { if (!['set-cookie', 'content-length'].includes(k)) reply.header(k, v); });
    const cookies = r.headers.getSetCookie(); if (cookies.length) reply.header('set-cookie', cookies);
    reply.header('cache-control', 'no-store');
    return reply.send(Buffer.from(await r.arrayBuffer()));
  } });

  registerAdmin(S);
 void can;
  return S;
}

/** Saklama süreleri: sunucu açılışında ve günde bir çalışır. */
export function purge(db: Db, now: number) {
  return {
    tickets: db.run("DELETE FROM ticket WHERE status IN ('resolved','rejected') AND updated_at < ?", now - 365 * DAY),
    votes: db.run('DELETE FROM deal_vote WHERE at < ?', now - 365 * DAY),
    audit: db.run('DELETE FROM audit_log WHERE at < ?', now - 730 * DAY),
    events: db.run('DELETE FROM event_daily WHERE day < ?', istanbulDate(now - 400 * DAY)),
    sessions: db.run('DELETE FROM session WHERE expiresAt < ?', new Date(now).toISOString()),
  };
}
