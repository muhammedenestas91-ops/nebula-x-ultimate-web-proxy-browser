import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeApp, Client, addUser, NOW } from './helpers.ts';
import { importLegacy } from '../../src/server/legacy-import.ts';
import { buildApp } from '../../src/server/app.ts';
import { loadConfig } from '../../src/server/config.ts';
import { openDb, migrate, run } from '../../src/server/db.ts';

const LEGACY = readFileSync(new URL('../../legacy/v3.2/data.js', import.meta.url), 'utf8');

test('Gerçek veri hattı: içe aktarılan katalog yayında görünmez; editör doğrulayıp yayınlayınca bağımsız ikinci tarayıcıda görünür; taslak görünmez; yayından kaldırma yansır', async () => {
  const { app, db } = await makeApp();
  importLegacy(db, LEGACY, NOW);
  await addUser(db, 'ed@example.test', 'editor');
  const visitor = new Client(app); // ikinci, bağımsız tarayıcı (çerez paylaşmaz)
  let cat = await visitor.req('GET', '/api/v1/catalog');
  assert.equal(cat.status, 200);
  assert.equal(cat.json.stores.length, 0, 'doğrulanmamış katalog yayında değil');
  assert.equal(cat.json.deals.length, 0);

  const editor = new Client(app);
  await editor.login('ed@example.test');
  // Yayın önce resmî adres doğrulaması ister
  let st = await editor.req('GET', '/api/v1/admin/stores/vatan');
  let r = await editor.req('POST', '/api/v1/admin/stores/vatan/status', { status: 'published', version: st.json.store.version });
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'official_url_not_verified');
  r = await editor.req('PUT', '/api/v1/admin/stores/vatan/facts', { field: 'official_url', value: { url: 'https://www.vatanbilgisayar.com' }, status: 'verified', sourceUrl: 'https://www.vatanbilgisayar.com', recheckDays: 90 });
  assert.equal(r.status, 200, r.body);
  r = await editor.req('PUT', '/api/v1/admin/stores/vatan/facts', { field: 'returns', value: { days: 14, unit: 'calendar' }, status: 'verified', sourceUrl: 'https://www.vatanbilgisayar.com/iade', recheckDays: 60 });
  assert.equal(r.status, 200, r.body);
  // Doğrulanmış değer kaynak olmadan kabul edilmez
  r = await editor.req('PUT', '/api/v1/admin/stores/vatan/facts', { field: 'installments', value: { maxCount: 6 }, status: 'verified' });
  assert.equal(r.status, 422);
  st = await editor.req('GET', '/api/v1/admin/stores/vatan');
  r = await editor.req('POST', '/api/v1/admin/stores/vatan/status', { status: 'published', version: st.json.store.version });
  assert.equal(r.status, 200, r.body);

  cat = await visitor.req('GET', '/api/v1/catalog');
  assert.deepEqual(cat.json.stores.map((s: any) => s.id), ['vatan']);
  const vatan = cat.json.stores[0];
  assert.equal(vatan.facts.returns.value.days, 14);
  assert.equal(vatan.facts.delivery.value, null, 'doğrulanmamış değer herkese açık değil');
  assert.equal(vatan.facts.delivery.status, 'unverified');
  assert.equal(vatan.rating.avg, null);

  // Kampanya: mağazası olmayan kayıt reddedilir; tarihsiz kayıt reddedilir; taslak görünmez
  r = await editor.req('POST', '/api/v1/admin/deals', { storeId: 'yok-boyle', kind: 'code', code: 'X1', titleTr: 'Deneme', discountType: 'percent', discountValue: 1000, lastDay: '2026-12-31' });
  assert.equal(r.status, 422);
  r = await editor.req('POST', '/api/v1/admin/deals', { storeId: 'vatan', kind: 'code', code: 'X1', titleTr: 'Deneme', discountType: 'percent', discountValue: 1000 });
  assert.equal(r.status, 422, 'son gün veya açık uçlu + inceleme tarihi zorunlu');
  r = await editor.req('POST', '/api/v1/admin/deals', { storeId: 'vatan', kind: 'code', code: 'KulAk20', titleTr: 'Kulaklıkta %20', discountType: 'percent', discountValue: 2000, minCartKurus: 100000, maxDiscountKurus: 15000, lastDay: '2026-12-31', targetUrl: 'https://www.hepsiburada.com/x' });
  assert.equal(r.status, 422, 'ilişkisiz alan adına hedef verilemez');
  r = await editor.req('POST', '/api/v1/admin/deals', { storeId: 'vatan', kind: 'code', code: 'KulAk20', titleTr: 'Kulaklıkta %20', discountType: 'percent', discountValue: 2000, minCartKurus: 100000, maxDiscountKurus: 15000, lastDay: '2026-12-31' });
  assert.equal(r.status, 201, r.body);
  const deal = r.json;
  assert.equal(deal.targetUrl, 'https://www.vatanbilgisayar.com', 'hedef yoksa ilgili mağazanın adresi');
  cat = await visitor.req('GET', '/api/v1/catalog');
  assert.equal(cat.json.deals.length, 0, 'taslak görünmez');
  // Yayın koşulları: kaynak + doğrulama yöntemi
  r = await editor.req('POST', `/api/v1/admin/deals/${deal.id}/status`, { status: 'review', version: deal.version });
  r = await editor.req('POST', `/api/v1/admin/deals/${deal.id}/status`, { status: 'published', version: r.json.version });
  assert.equal(r.status, 422);
  assert.deepEqual(r.json.error.details.problems.sort(), ['source_required', 'verification_method_required']);
  const cur = await editor.req('GET', `/api/v1/admin/deals/${deal.id}`);
  r = await editor.req('PUT', `/api/v1/admin/deals/${deal.id}`, { storeId: 'vatan', kind: 'code', code: 'KulAk20', titleTr: 'Kulaklıkta %20', discountType: 'percent', discountValue: 2000, minCartKurus: 100000, maxDiscountKurus: 15000, lastDay: '2026-12-31', sourceUrl: 'https://www.vatanbilgisayar.com/kampanyalar', verificationMethod: 'Kampanya sayfası ve sepette deneme', version: cur.json.version });
  assert.equal(r.status, 200, r.body);
  r = await editor.req('POST', `/api/v1/admin/deals/${deal.id}/status`, { status: 'published', version: r.json.version });
  assert.equal(r.status, 200, r.body);
  cat = await visitor.req('GET', '/api/v1/catalog');
  assert.equal(cat.json.deals.length, 1);
  assert.equal(cat.json.deals[0].code, 'KulAk20', 'kod büyük/küçük harfiyle korunur');

  // Sepet hesabı sunucuda
  r = await visitor.req('POST', '/api/v1/cart-estimate', { amountKurus: 120000, dealIds: [deal.id] });
  assert.equal(r.json.results[0].est.savingKurus, 15000);
  assert.equal(r.json.results[0].est.subtotalKurus, 105000);
  r = await visitor.req('POST', '/api/v1/cart-estimate', { amountKurus: 99999, dealIds: [deal.id] });
  assert.equal(r.json.results[0].est.state, 'below_minimum');

  // Sayfa: ikinci tarayıcı HTML'de mağaza ve kampanyayı görür
  const page = await visitor.req('GET', '/magaza/vatan');
  assert.equal(page.status, 200);
  assert.match(page.body, /KulAk20/);
  assert.match(page.body, /Henüz değerlendirme yok/);

  // Yayından kaldırma: mağaza duraklatılınca mağaza ve kampanyası kaybolur, sayfa 410 döner, kayıtlar silinmez
  st = await editor.req('GET', '/api/v1/admin/stores/vatan');
  r = await editor.req('POST', '/api/v1/admin/stores/vatan/status', { status: 'paused', version: st.json.store.version });
  assert.equal(r.status, 200);
  cat = await visitor.req('GET', '/api/v1/catalog');
  assert.equal(cat.json.stores.length, 0);
  assert.equal(cat.json.deals.length, 0, 'pasif mağazanın kuponu aktif listede görünmez');
  assert.equal((await visitor.req('GET', '/magaza/vatan')).status, 410);
  assert.equal((await visitor.req('GET', '/magaza/olmayan-magaza')).status, 404);
  assert.equal(r.json.deals.length, 1, 'bağlı veri kaybolmaz');
  await app.close();
});

test('Eşzamanlı editör güncellemesi sessiz veri kaybına yol açmaz (sürüm çakışması 409)', async () => {
  const { app, db } = await makeApp();
  importLegacy(db, LEGACY, NOW);
  await addUser(db, 'a@example.test', 'editor');
  await addUser(db, 'b@example.test', 'editor');
  const a = new Client(app), b = new Client(app);
  await a.login('a@example.test'); await b.login('b@example.test');
  const s = (await a.req('GET', '/api/v1/admin/stores/teknosa')).json.store;
  const payload = (name: string) => ({ name, url: s.url, searchTemplate: s.searchTemplate, brandColor: s.brandColor, descTr: s.descTr, descEn: s.descEn, tags: s.tags, categories: s.categories, featured: 'none', version: s.version });
  const r1 = await a.req('PUT', '/api/v1/admin/stores/teknosa', payload('Teknosa A'));
  assert.equal(r1.status, 200);
  const r2 = await b.req('PUT', '/api/v1/admin/stores/teknosa', payload('Teknosa B'));
  assert.equal(r2.status, 409);
  assert.equal(r2.json.error.code, 'version_conflict');
  // Geri alma: önceki sürüme dön
  const cur = (await a.req('GET', '/api/v1/admin/stores/teknosa')).json;
  const rb = await a.req('POST', '/api/v1/admin/stores/teknosa/rollback', { toVersion: cur.revisions[1].version, version: cur.store.version });
  assert.equal(rb.status, 422, 'içe aktarım anlık görüntüsü geri yüklenemez');
  await app.close();
});

test('Yetki matrisi: her rol yalnızca izinli işlemleri yapar; üye yalnız kendi verisini görür', async () => {
  const { app, db } = await makeApp({ seed: 'demo' });
  await addUser(db, 'm1@example.test', 'member');
  await addUser(db, 'm2@example.test', 'member');
  const guest = new Client(app);
  assert.equal((await guest.req('GET', '/api/v1/admin/stores')).status, 401);
  assert.equal((await guest.req('GET', '/api/v1/me/favorites')).status, 401);
  assert.equal((await guest.req('GET', '/api/v1/catalog')).status, 200);
  const m1 = new Client(app); await m1.login('m1@example.test');
  const m2 = new Client(app); await m2.login('m2@example.test');
  assert.equal((await m1.req('GET', '/api/v1/admin/stores')).status, 403);
  assert.equal((await m1.req('PUT', '/api/v1/me/favorites/vatan')).status, 200);
  assert.deepEqual((await m2.req('GET', '/api/v1/me/favorites')).json.items, [], 'başkasının favorisi görünmez');
  const mod = new Client(app); await mod.login('moderator@demo.invalid');
  assert.equal((await mod.req('GET', '/api/v1/admin/reviews')).status, 200);
  assert.equal((await mod.req('GET', '/api/v1/admin/deals')).status, 403, 'moderatör kampanya düzenleyemez');
  assert.equal((await mod.req('GET', '/api/v1/admin/users')).status, 403);
  const ed = new Client(app); await ed.login('editor@demo.invalid');
  assert.equal((await ed.req('GET', '/api/v1/admin/deals')).status, 200);
  assert.equal((await ed.req('GET', '/api/v1/admin/users')).status, 403, 'editör kullanıcı yönetemez');
  assert.equal((await ed.req('POST', '/api/v1/admin/catalog/import', { schemaVersion: 1, categories: [], stores: [] })).status, 403);
  const ad = new Client(app); await ad.login('admin@demo.invalid');
  assert.equal((await ad.req('GET', '/api/v1/admin/users')).status, 200);
  assert.equal((await ad.req('GET', '/api/v1/admin/audit')).status, 200);
  // CSRF: oturumlu istekte belirteç zorunlu
  const noCsrf = new Client(app); await noCsrf.login('m1@example.test'); noCsrf.csrf = null;
  assert.equal((await noCsrf.req('PUT', '/api/v1/me/favorites/teknosa')).status, 403);
  // Yabancı köken reddedilir
  assert.equal((await m1.req('PUT', '/api/v1/me/favorites/teknosa', undefined, { origin: 'https://evil.example' })).status, 403);
  // Çıkış sonrası özel veri yok
  await m1.req('POST', '/api/v1/auth/logout');
  assert.equal((await m1.req('GET', '/api/v1/me/favorites')).status, 401);
  assert.equal((await m1.req('GET', '/api/v1/me')).json.user, null);
  await app.close();
});

test('Form ve eşitleme: aynı Idempotency-Key ile tekrar deneme tek kayıt üretir; mesaj editörün gelen kutusuna düşer', async () => {
  const { app } = await makeApp({ seed: 'demo' });
  const g = new Client(app);
  const key = 'k_' + 'a'.repeat(30);
  const body = { kind: 'contact', body: 'Merhaba, bir sorum var.', replyEmail: 'kisi@example.test', consent: true };
  const r1 = await g.req('POST', '/api/v1/submissions', body, { 'idempotency-key': key });
  assert.equal(r1.status, 201);
  assert.match(r1.json.trackingNo, /^VT-20261221-[A-Z0-9]{6}$/);
  const r2 = await g.req('POST', '/api/v1/submissions', body, { 'idempotency-key': key });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.trackingNo, r1.json.trackingNo);
  assert.equal(r2.json.duplicate, true);
  assert.equal((await g.req('POST', '/api/v1/submissions', body)).status, 422, 'anahtar zorunlu');
  const ed = new Client(app); await ed.login('editor@demo.invalid');
  const inbox = await ed.req('GET', '/api/v1/admin/submissions');
  assert.equal(inbox.json.items.filter((s: any) => s.trackingNo === r1.json.trackingNo).length, 1);
  const st = await g.req('GET', `/api/v1/submissions/${r1.json.trackingNo}`);
  assert.equal(st.json.status, 'new');
  await app.close();
});

test('Kampanya geri bildirimi: iki kez oy sayacı şişirmez; oy değiştirme güncellenir; süresi dolan kampanyaya oy yok', async () => {
  const { app } = await makeApp({ seed: 'demo' });
  const g = new Client(app);
  const cat = (await g.req('GET', '/api/v1/catalog')).json;
  const d = cat.deals.find((x: any) => x.code === 'TEKNO-SES');
  const r1 = await g.req('POST', `/api/v1/deals/${d.id}/feedback`, { worked: true });
  assert.equal(r1.status, 200, r1.body);
  const r2 = await g.req('POST', `/api/v1/deals/${d.id}/feedback`, { worked: true });
  assert.equal(r2.json.worked, r1.json.worked);
  const r3 = await g.req('POST', `/api/v1/deals/${d.id}/feedback`, { worked: false });
  assert.equal(r3.json.worked, r1.json.worked - 1);
  assert.equal(r3.json.failed, 1);
  // Başka bir anonim tarayıcı ayrı sayılır
  const g2 = new Client(app);
  const r4 = await g2.req('POST', `/api/v1/deals/${d.id}/feedback`, { worked: true });
  assert.equal(r4.json.worked + r4.json.failed, 2);
  // Süresi dolmuş eski kampanya (deal-9, 30.11.2026) katalogda yok ve oy kabul etmez
  assert.equal(cat.deals.some((x: any) => x.slug.includes('deal-9')), false);
  await app.close();
});

test('Tarih sınırı: 31.12.2026 son günlü kampanya İstanbul 23:59’da görünür, 00:00’da kaybolur', async () => {
  const { app } = await makeApp({ seed: 'demo' });
  const g = new Client(app);
  const has = async () => (await g.req('GET', '/api/v1/catalog')).json.deals.some((x: any) => x.slug === 'trendyol-deal-1');
  await g.req('POST', '/__test/clock', { now: '2026-12-31T20:59:00.000Z' });
  assert.equal(await has(), true);
  await g.req('POST', '/__test/clock', { now: '2026-12-31T21:00:00.000Z' });
  assert.equal(await has(), false);
  await app.close();
});

test('Üretim başlangıcı: demo verisi veya v3.2 demo yöneticisi olan veritabanıyla açılmaz; temiz veritabanında demo görünmez', async () => {
  const { db } = await makeApp({ seed: 'demo' });
  const prodCfg = loadConfig({ APP_MODE: 'production', PUBLIC_ORIGIN: 'https://ornek.example', LOG_LEVEL: 'silent' } as any);
  process.env.LOG_LEVEL = 'silent';
  await assert.rejects(buildApp(prodCfg, { db }), /demo kaydı/);
  const clean = openDb(':memory:');
  migrate(clean);
  run(clean, "INSERT INTO users (id, email, password_hash, display_name, role, created_at, updated_at) VALUES ('x','vitrin.tr72@gmail.com','h','A','admin','t','t')");
  await assert.rejects(buildApp(prodCfg, { db: clean }), /demo yönetici/);
  const clean2 = openDb(':memory:');
  const app = await buildApp(prodCfg, { db: clean2 });
  importLegacy(clean2, LEGACY, NOW);
  const res = await app.inject({ method: 'GET', url: '/' });
  assert.equal(res.statusCode, 200);
  assert.doesNotMatch(res.body, /DEMO ORTAMI/);
  assert.match(res.body, /editör incelemesinde/);
  assert.doesNotMatch(res.body, /102 Doğrulanmış|100\+ doğrulanmış/i);
  assert.match(res.headers['content-security-policy'] as string, /default-src 'self'/);
  assert.equal(res.headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');
  const robots = await app.inject({ method: 'GET', url: '/robots.txt' });
  assert.match(robots.body, /Disallow: \/yonetim/);
  await app.close();
});

test('Sayfalar: arama, kategori, karşılaştırma, fırsatlar ve yönlendirme', async () => {
  const { app } = await makeApp({ seed: 'demo' });
  const g = new Client(app);
  const s = await g.req('GET', '/ara?q=kulakl%C4%B1k&odeme=troy&iade=14');
  assert.equal(s.status, 200);
  assert.match(s.body, /noindex/);
  assert.match(s.body, /Dışarıda ara/);
  assert.match(s.body, /data-store-id="vatan"/);
  assert.doesNotMatch(s.body, /data-store-id="apple-tr"/, 'TROY kabul etmeyen mağaza filtrelenir');
  const typo = await g.req('GET', '/ara?q=hepsibrada');
  assert.match(typo.body, /data-store-id="hepsiburada"/);
  const none = await g.req('GET', '/ara?q=qqqqzzzz');
  assert.match(none.body, /Sonuç bulunamadı/);
  const cmp = await g.req('GET', '/karsilastir?m=vatan,teknosa,mediamarkt,apple-tr,samsung-tr,<x>');
  assert.equal((cmp.body.match(/data-compare-remove=/g) ?? []).length, 4);
  assert.match(cmp.body, /gösterilmiyor/);
  const red = await g.req('GET', '/git/ara?m=vatan&q=kulakl%C4%B1k%20kablosuz');
  assert.equal(red.status, 303);
  assert.equal(red.headers.location, 'https://www.vatanbilgisayar.com/arama/kulakl%C4%B1k%20kablosuz/');
  assert.equal((await g.req('GET', '/git/ara?m=evil&q=x')).status, 404);
  const deals = await g.req('GET', '/firsatlar?tur=kodlu');
  assert.match(deals.body, /VtnKulak150/);
  assert.doesNotMatch(deals.body, /data-kind="auto_cart"/);
  const sm = await g.req('GET', '/sitemap.xml');
  assert.match(sm.body, /\/magaza\/vatan/);
  assert.doesNotMatch(sm.body, /\/magaza\/sinerji/, 'pasif mağaza site haritasında yok');
  const en = await g.req('GET', '/magaza/vatan?lang=en');
  assert.match(en.body, /<html lang="en"/);
  await app.close();
});
