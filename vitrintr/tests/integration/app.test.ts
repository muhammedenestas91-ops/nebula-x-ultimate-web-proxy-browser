import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { NOW, start, type Client, type T } from '../helpers.ts';
import { importLegacy } from '../../src/server/legacy.ts';
import { legacyFile } from '../../scripts/lib.ts';
import { purge } from '../../src/server/app.ts';
import { DAY } from '../../src/shared/time.ts';

const storeForm = (o = {}) => ({ name: 'Trendyol', url: 'https://www.trendyol.com', searchUrl: 'https://www.trendyol.com/sr?q={q}', categories: ['pazaryerleri'], 'desc.tr': 'Açıklama', 'desc.en': '', tags: 'Moda, Ev', brandColor: '#F27A1A', placement: 'none', 'address.on': '1', 'address.source': 'https://www.trendyol.com', 'address.checked': '1', 'address.days': '90', ...o });
const dealForm = (o = {}) => ({ storeId: 'trendyol', type: 'coupon', code: 'AbC20', 'title.tr': 'Deneme indirimi', 'title.en': '', targetUrl: 'https://www.trendyol.com/kampanya', sourceUrl: 'https://www.trendyol.com/kampanya', method: 'source_page', checked: '1', start: '', end: '2026-12-31', discountKind: 'percent', discountValue: '20', minBasketState: 'amount', minBasket: '1.000', capState: 'amount', cap: '150', newMember: 'no', appOnly: 'no', stackable: 'no', ...o });
const version = (h: string) => h.match(/name="version" value="(\d+)"/)![1]!;

describe('üretim başlangıcı', () => {
  let t: T; before(async () => { t = await start({ env: 'production', seed: 'import' }); }); after(() => t.close());
  test('102 mağaza ve 12 kategori iki kez aktarılınca kopya oluşmaz, hiçbiri yayında değildir', () => {
    const r = importLegacy(t.db, legacyFile(), NOW); assert.deepEqual([r.stores.existing, r.stores.created, r.categories.existing, r.published, r.issues.length], [102, 0, 12, 0, 0]);
    const n = (s: string) => t.db.get(s)!.n; assert.deepEqual([n('SELECT count(*) n FROM store'), n('SELECT count(*) n FROM category'), n('SELECT count(*) n FROM store_category')], [102, 12, 102]);
    for (const s of legacyFile().stores) assert.deepEqual(JSON.parse(t.db.get('SELECT legacy FROM store WHERE id = ?', s.id)!.legacy), s);
    for (const x of ['user', 'review', 'deal', 'deal_vote', 'ticket', 'event_daily', 'store_term']) assert.equal(n(`SELECT count(*) n FROM "${x}"`), 0, x);
  });
  test('sorunlu kayıtlar raporlanır', () => {
    const f = legacyFile(), s = f.stores[0]!, r = importLegacy(t.db, { ...f, categories: [], stores: [{ ...s, id: 'x1', category: 'yok' }, { ...s, id: 'x2', url: 'javascript:1' }, { ...s, id: 'Kötü Id' }, s, s] }, NOW);
    assert.equal(r.stores.rejected, 4); assert.equal(r.issues.length, 4);
  });
  test('boş ana sayfa, noindex yok, demo işareti yok, üyelik e-posta sağlayıcısı olmadan kapalı', async () => {
    const c = t.client(), h = await c.get('/'); assert.match(h.body, /Henüz yayında mağaza yok/); assert.doesNotMatch(h.body, /Demo ortamı|noindex/); assert.match(h.body, /rel="canonical" href="https:\/\/vitrin.test\/"/);
    assert.equal((await c.get('/magaza/trendyol')).status, 404); assert.equal((await c.get('/firsatlar')).body.includes('data-copy'), false);
    assert.match((await c.get('/kayit')).body, /geçici olarak kapalı/); assert.notEqual((await c.post('/api/auth/sign-up/email', { name: 'abc', email: 'a@b.co', password: '1234567890ab' })).status, 200);
  });
  test('güvenlik başlıkları', async () => { const h = (await t.client().get('/')).headers; assert.match(String(h['content-security-policy']), /script-src 'self';/); assert.ok(h['strict-transport-security']); assert.equal(h['x-content-type-options'], 'nosniff'); });
});

describe('yönetimden yayın', () => {
  let t: T, ed: Client, guest: Client;
  before(async () => { t = await start({ seed: 'import' }); await t.addUser('editor1', 'editor'); ed = await t.client().login('editor1', true); guest = t.client(); }); after(() => t.close());
  test('mağaza ve kampanya ikinci tarayıcıda görünür; taslak görünmez; yayından kaldırma yansır', async () => {
    const P = '/yonetim/magazalar/trendyol'; let v = version((await ed.get(P)).body);
    assert.equal((await ed.form(P, { ...storeForm(), version: v })).status, 303); assert.equal((await guest.get('/magaza/trendyol')).status, 404);
    v = version((await ed.get(P)).body); assert.equal((await ed.form(`${P}/yayinla`, { version: v })).status, 303); assert.equal((await guest.get('/magaza/trendyol')).status, 200);
    v = version((await ed.get(P)).body); await ed.form(P, { ...storeForm({ name: 'Trendyol Yeni' }), version: v }); assert.doesNotMatch((await guest.get('/magaza/trendyol')).body, /Trendyol Yeni/); assert.match((await ed.get(`${P}/onizle`)).body, /Trendyol Yeni/);
    v = version((await ed.get(P)).body); await ed.form(`${P}/yayinla`, { version: v }); assert.match((await guest.get('/magaza/trendyol')).body, /Trendyol Yeni/);
    // geri alma
    const rev = [...(await ed.get(P)).body.matchAll(/name="revision" value="(\d+)"/g)].map((m) => m[1]!); v = version((await ed.get(P)).body);
    await ed.form(`${P}/geri-al`, { version: v, revision: rev.at(-1)! }); v = version((await ed.get(P)).body); await ed.form(`${P}/yayinla`, { version: v }); assert.doesNotMatch((await guest.get('/magaza/trendyol')).body, /Trendyol Yeni/);

    const made = await ed.form('/yonetim/kampanyalar/yeni', dealForm()), D = String(made.headers.location).split('?')[0]!; assert.equal(made.status, 303);
    const move = async (to: string) => ed.form(`${D}/durum`, { version: version((await ed.get(D)).body), to });
    assert.equal((await move('approved')).status, 422); await move('in_review'); assert.doesNotMatch((await guest.get('/firsatlar')).body, /AbC20/);
    assert.equal((await move('approved')).status, 303); assert.match((await guest.get('/firsatlar')).body, /data-copy="AbC20"/);
    const b = (await guest.get('/api/v1/basket?storeId=trendyol&amount=120000')).json(); assert.deepEqual([b.best.saving, b.best.subtotal], [15000, 105000]); assert.equal((await guest.get('/api/v1/basket?storeId=trendyol&amount=99999')).json().best, null);
    // tarih sınırı
    t.clock.now = Date.parse('2026-12-31T23:59:00+03:00'); assert.match((await guest.get('/firsatlar')).body, /AbC20/); t.clock.now = Date.parse('2027-01-01T00:00:00+03:00'); assert.doesNotMatch((await guest.get('/firsatlar')).body, /AbC20/); assert.equal((await guest.get(`/firsat/${D.split('/').pop()}`)).status, 410); t.clock.now = NOW;
    // mağaza yayından kalkınca kupon da kalkar, veri kaybolmaz
    await ed.form(`${P}/arsivle`, { version: version((await ed.get(P)).body) }); assert.equal((await guest.get('/magaza/trendyol')).status, 410); assert.doesNotMatch((await guest.get('/firsatlar')).body, /AbC20/); assert.equal(t.db.get('SELECT count(*) n FROM deal')!.n, 1);
  });
  test('eşzamanlı düzenleme sessizce ezilmez ve girilenler korunur', async () => {
    const P = '/yonetim/magazalar/n11', v = version((await ed.get(P)).body), f = (d: string) => storeForm({ name: 'n11', url: 'https://www.n11.com', searchUrl: '', 'desc.tr': d, 'address.source': 'https://www.n11.com' });
    assert.equal((await ed.form(P, { ...f('Birinci'), version: v })).status, 303); const r = await ed.form(P, { ...f('İkinci metin'), version: v }); assert.equal(r.status, 409); assert.match(r.body, /İkinci metin/); assert.equal(t.db.get("SELECT desc_tr d FROM store WHERE id = 'n11'")!.d, 'Birinci');
  });
  test('varsayım üretilmez: adres kontrolsüz yayın, boş limit, başka alan adı ve sahipsiz mağaza reddedilir', async () => {
    const P = '/yonetim/magazalar/amazon-tr', v = async () => version((await ed.get(P)).body);
    assert.equal((await ed.form(`${P}/yayinla`, { version: await v() })).status, 422);
    const r = await ed.form(P, { ...storeForm({ name: 'Amazon', url: 'https://www.amazon.com.tr', searchUrl: '', 'shipping.on': '1', 'shipping.kind': 'threshold', 'shipping.amount': '', 'shipping.source': 'https://www.amazon.com.tr', 'shipping.checked': '1' }), version: await v() }); assert.equal(r.status, 422); assert.match(r.body, /Limit tutarını girin/);
    assert.equal((await ed.form('/yonetim/kampanyalar/yeni', dealForm({ targetUrl: 'https://baska.com' }))).status, 422); assert.equal((await ed.form('/yonetim/kampanyalar/yeni', dealForm({ storeId: 'yok' }))).status, 422);
    const noEnd = await ed.form('/yonetim/kampanyalar/yeni', dealForm({ storeId: 'n11', targetUrl: 'https://www.n11.com', end: '' })), D = String(noEnd.headers.location).split('?')[0]!; assert.equal(noEnd.status, 303);
    await ed.form(`${D}/durum`, { version: '1', to: 'in_review' }); const p = await ed.form(`${D}/durum`, { version: '2', to: 'approved' }); assert.equal(p.status, 422); assert.match(p.body, /açık uçlu/);
  });
});

describe('demo kataloğu', () => {
  let t: T; before(async () => { t = await start({ seed: 'demo' }); }); after(() => t.close());
  const vote = (c: Client, id: string, worked: boolean) => c.post(`/api/v1/deals/${id}/vote`, { worked });
  test('yetki matrisi', async () => {
    const pages = { '': 'emy', '/magazalar': 'ey', '/kampanyalar': 'ey', '/kategoriler': 'ey', '/yorumlar': 'my', '/basvurular': 'emy', '/uyeler': 'y', '/aktarim': 'y', '/kayitlar': 'y' };
    assert.equal((await t.client().get('/yonetim')).status, 303);
    const plain = await t.client().login('demo-editor'); assert.equal((await plain.get('/yonetim')).headers.location, '/hesap?kurulum=2fa');
    for (const [key, id] of [['u', 'demo-uye'], ['e', 'demo-editor'], ['m', 'demo-moderator'], ['y', 'demo-yonetici']] as const) {
      const c = await t.client().login(id, false).then(async (x) => (key === 'u' ? x : t.client().login(id, true)));
      for (const [p, who] of Object.entries(pages)) assert.equal((await c.get(`/yonetim${p}`)).status, who.includes(key) ? 200 : 403, `${id} ${p}`);
      if (key === 'u' || key === 'm') assert.equal((await c.form('/yonetim/magazalar/trendyol/arsivle', { version: '3' })).status, 403);
      if (key !== 'y') assert.equal((await c.form('/yonetim/uyeler', { id: 'demo-uye', action: 'role', role: 'admin' })).status, 403);
    }
    assert.ok(t.db.get("SELECT count(*) n FROM audit_log WHERE result = 'denied'")!.n > 0);
  });
  test('rol istemciden alınamaz; CSRF engeli; çıkışta özel veri kapanır; askıya alma', async () => {
    const c = await t.client().login('demo-uye'); assert.notEqual((await c.post('/api/auth/update-user', { role: 'admin' })).status, 200); assert.equal((await c.get('/api/v1/me')).json().user.role, 'member');
    assert.equal((await c.req('PUT', '/api/v1/me/favorites/n11', undefined, { origin: 'https://kotu.example' })).status, 403); assert.equal((await c.req('PUT', '/api/v1/me/favorites/n11', undefined, { origin: null })).status, 403);
    assert.equal((await c.req('PUT', '/api/v1/me/favorites/n11')).status, 200); const other = await t.client().login('demo-uye2'); assert.deepEqual((await other.get('/api/v1/me')).json().favorites, []);
    const old = new Map(c.jar); await c.post('/api/auth/sign-out'); c.jar = old; assert.equal((await c.get('/api/v1/me')).json().user, null); assert.equal((await c.get('/api/v1/me/export')).status, 401);
    t.db.run('UPDATE "user" SET suspended = 1 WHERE id = ?', 'demo-uye2'); assert.equal((await other.get('/api/v1/me')).json().user, null); await assert.rejects(t.client().login('demo-uye2')); t.db.run('UPDATE "user" SET suspended = 0 WHERE id = ?', 'demo-uye2');
  });
  test('kupon oyu: tekrar şişirmez, değiştirilebilir, kuyruğa düşer', async () => {
    const id = t.catalog.liveDeals('hepsiburada')[0]!.id, c = t.client(); await vote(c, id, true); await vote(c, id, true); let v = (await vote(c, id, false)).json(); assert.deepEqual([v.worked, v.failed], [0, 1]); assert.doesNotMatch(v.text, /%/);
    for (let i = 0; i < 3; i++) await vote(t.client(), id, false); const ed = t.catalog.recentVotes(id); assert.equal(ed.failed, 4);
    const flo = t.catalog.data.deals.find((d) => d.storeId === 'flo')!; assert.equal((await vote(c, flo.id, true)).status, 404);
  });
  test('kodsuz kampanyada kopyala düğmesi yok; kod büyük/küçük harfini korur; filtreler', async () => {
    const c = t.client(), auto = t.catalog.liveDeals('teknosa')[0]!; assert.doesNotMatch((await c.get(`/firsat/${auto.slug}`)).body, /data-copy/); assert.match((await c.get('/firsatlar?tur=code')).body, /DemoTekno20/); assert.doesNotMatch((await c.get('/firsatlar?tur=nocode')).body, /data-copy/);
    assert.match((await c.get('/firsatlar?bugun=1')).body, /1 geçerli fırsat/); assert.match((await c.get('/firsatlar?fav=teknosa')).body, /1 geçerli fırsat/); assert.match((await c.get('/firsatlar?fav=-')).body, /0 geçerli fırsat/);
  });
  test('başvuru: tekrar denemede tek kayıt, gelen kutusunda görünür, HTML kaçırılır', async () => {
    const c = t.client(), b = { key: randomUUID(), type: 'wrong_info', message: '<img src=x onerror=alert(1)> kargo bilgisi yanlış', storeId: 'n11' }; const a = await c.post('/api/v1/tickets', b), a2 = await c.post('/api/v1/tickets', b); assert.equal(a.status, 201); assert.equal(a.json().ref, a2.json().ref); assert.equal(t.db.get('SELECT count(*) n FROM ticket')!.n, 1);
    const m = await t.client().login('demo-moderator', true), box = (await m.get('/yonetim/basvurular')).body; assert.match(box, new RegExp(a.json().ref)); assert.doesNotMatch(box, /<img src=x/);
    await m.form('/yonetim/basvurular', { id: t.db.get('SELECT id FROM ticket')!.id, status: 'resolved', outcome: 'Düzeltildi' }); assert.match((await c.get(`/takip?no=${a.json().ref}`)).body, /Düzeltildi/); assert.equal((await c.post('/api/v1/tickets', { ...b, key: 'x' })).status, 422);
  });
  test('yorum: onaysız puanı etkilemez, moderasyon sonrası tutarlı', async () => {
    const u = await t.client().login('demo-uye'), send = (rating: number) => u.post('/api/v1/reviews', { storeId: 'n11', rating, body: 'Yeterince uzun yorum metni.' }), avg = () => t.catalog.rating('n11').average; assert.equal((await t.client().post('/api/v1/reviews', { storeId: 'n11', rating: 5, body: 'Uzun yorum metni' })).status, 401);
    assert.match((await u.get('/magaza/n11')).body, /Henüz değerlendirme yok/); await send(5); assert.equal(avg(), null);
    const m = await t.client().login('demo-moderator', true), r = () => t.db.get("SELECT * FROM review WHERE store_id = 'n11'")!;
    await m.form('/yonetim/yorumlar', { id: r().id, updated: String(r().updated_at), status: 'published' }); assert.equal(avg(), 5); assert.equal((await m.form('/yonetim/yorumlar', { id: r().id, updated: String(r().updated_at), status: 'hidden' })).status, 422);
    await m.form('/yonetim/yorumlar', { id: r().id, updated: String(r().updated_at), status: 'hidden', reason: 'Kişisel bilgi' }); assert.equal(avg(), null); t.clock.now += 1000; const stale = r().updated_at; await send(2); assert.equal((await m.form('/yonetim/yorumlar', { id: r().id, updated: String(stale), status: 'published' })).status, 409); t.clock.now = NOW;
  });
  test('üyelik: doğrulama, birleştirme, parola yenileme, silme', async () => {
    const c = t.client(), email = 'yeni@example.com', P = 'uzun-parola-1'; assert.equal((await c.post('/api/auth/sign-up/email', { name: 'Yeni Üye', email, password: P })).status, 200); assert.equal((await c.post('/api/auth/sign-in/email', { email, password: P })).status, 403);
    const link = t.outbox().find((m) => m.to === email && /doğrulama/.test(m.subject))!.text.match(/https:\S+/)![0]; const v = await c.get(link.replace(t.base, '')); assert.ok([200, 302].includes(v.status)); assert.equal((await c.get('/api/v1/me')).json().user.email, email);
    const m = (await c.post('/api/v1/me/favorites/merge', { ids: ['n11', 'n11', 'trendyol', 'yok'] })).json(); assert.deepEqual([...m.favorites].sort(), ['n11', 'trendyol']);
    await c.post('/api/auth/request-password-reset', { email, redirectTo: '/yeni-parola' }); const tok = t.outbox().findLast((x) => x.to === email)!.text.match(/reset-password\/([^?\s]+)/)![1]!; assert.equal((await t.client().post('/api/auth/reset-password', { newPassword: 'baska-parola-2', token: tok })).status, 200); assert.equal((await c.get('/api/v1/me')).json().user, null);
    const d = t.client(); assert.equal((await d.post('/api/auth/sign-in/email', { email, password: 'baska-parola-2' })).status, 200); const id = (await d.get('/api/v1/me')).json().user.id; assert.equal((await d.post('/api/auth/delete-user', { password: 'baska-parola-2' })).status, 200); assert.equal(t.db.get('SELECT count(*) n FROM favorite WHERE user_id = ?', id)!.n, 0);
  });
  test('filtre: bilinmeyen dışarıda kalır ve söylenir; süresi geçen koşul kullanılmaz', async () => {
    const r = (await t.client().get('/api/v1/stores?odeme=troy&iade=14&limit=100')).json(); assert.ok(r.total > 0 && r.unknownExcluded > 0); for (const s of r.items) { assert.ok(s.terms.payments.value.accepted.includes('troy')); assert.ok(s.terms.returns.value.days >= 14 && s.terms.returns.recheckAt > NOW); }
  });
  test('karşılaştırma: farklar, sınır, yayında olmayan, ekleme', async () => {
    const c = t.client(), all = (await c.get('/karsilastir?m=trendyol,hepsiburada')).body, diff = (await c.get('/karsilastir?m=trendyol,hepsiburada&fark=1')).body; assert.match(all, /Kargo ücreti/); assert.doesNotMatch(diff, /<th scope="row">Kargo ücreti/);
    assert.match((await c.get('/karsilastir?m=trendyol')).body, /ikinci bir mağaza/); assert.match((await c.get('/karsilastir?m=trendyol,yok,n11')).body, /1 mağaza artık yayında/); assert.equal((await c.get('/karsilastir?m=trendyol&cikar=&ekle=n11')).headers.location, '/karsilastir?m=trendyol,n11'); assert.equal((await c.get('/karsilastir?m=a,b,c,d,e')).status, 200);
  });
  test('aktarım: kişisel veri yok, bilinmeyen alan reddedilir, önizleme ve bütünlük', async () => {
    const y = await t.client().login('demo-yonetici', true), raw = (await y.get('/yonetim/aktarim/katalog.json')).body; assert.doesNotMatch(raw, /@example\.com|password|session/); const f = JSON.parse(raw);
    const p0 = await y.form('/yonetim/aktarim', { json: raw }); assert.match(p0.body, /0 değişiklik/); assert.equal((await y.form('/yonetim/aktarim', { json: JSON.stringify({ ...f, users: [] }) })).status, 422);
    f.stores.find((s: any) => s.id === 'n11').content.desc.tr = 'İçe aktarılan'; f.stores.push({ id: 'yeni-magaza', content: { ...f.stores[0].content, name: 'Yeni', url: 'https://yeni.example.com', searchUrl: '', terms: {} } }); const j = JSON.stringify(f), p = await y.form('/yonetim/aktarim', { json: j }); assert.match(p.body, /2 değişiklik/);
    const token = p.body.match(/name="token" value="(\w+)"/)![1]!; assert.equal((await y.form('/yonetim/aktarim', { json: j, token, apply: '1' })).status, 303); assert.doesNotMatch((await y.get('/magaza/n11')).body, /İçe aktarılan/); assert.equal(t.catalog.store('yeni-magaza')!.status, 'review');
    const bad = JSON.parse(j); bad.stores.push({ id: 'z1', content: { ...bad.stores[0].content, name: 'Z', url: 'https://z1.example.com', searchUrl: '' } }, { id: 'z2', content: { ...bad.stores[0].content, name: 'Z2', url: 'https://z1.example.com', searchUrl: '' } }); const bj = JSON.stringify(bad), bp = await y.form('/yonetim/aktarim', { json: bj }); assert.equal((await y.form('/yonetim/aktarim', { json: bj, token: bp.body.match(/name="token" value="(\w+)"/)![1]!, apply: '1' })).status, 409); assert.equal(t.catalog.store('z1'), undefined);
  });
  test('ölçüm kişisel veri almaz; saklama temizliği', async () => {
    const c = t.client(); assert.equal((await c.post('/api/v1/events', { name: 'store_out', storeId: 'n11', email: 'a@b.c' })).status, 204); assert.equal((await c.post('/api/v1/events', { name: 'x' })).status, 422); assert.deepEqual(Object.keys(t.db.get('SELECT * FROM event_daily')!), ['day', 'name', 'target', 'count']);
    const p = purge(t.db, NOW + 800 * DAY); assert.ok(p.tickets >= 1 && p.votes >= 1 && p.events >= 1 && p.sessions >= 1);
  });
  test('sayfalar: iki dil, 404, JSON-LD, dosya isteğine HTML dönmez', async () => {
    const c = t.client(); for (const u of ['/', '/magazalar', '/magaza/n11', '/kategori/moda', '/firsatlar', '/karsilastir', '/favoriler', '/hesap', '/giris', '/iletisim', '/gizlilik', '/nasil-calisir']) for (const p of ['', '/en']) { const r = await c.get(p + u); assert.equal(r.status, 200, p + u); assert.match(r.body, p ? /<html lang="en"/ : /<html lang="tr"/); assert.doesNotMatch(r.body, /undefined|NaN|\[object/, p + u); }
    assert.equal((await c.get('/magaza/yok')).status, 404); assert.match(String((await c.get('/assets/yok.js')).headers['content-type']), /text\/plain/); assert.equal((await c.get('/api/v1/yok')).status, 404); assert.doesNotMatch((await c.get('/')).body, /AggregateRating|"Offer"/); assert.match((await c.get('/giris?sonra=//kotu.com')).body, /data-next=""/); assert.match((await c.get('/magazalar?q=%3Cscript%3E')).body, /&#60;script&#62;/);
  });
});
test('hız sınırı', async () => { const t = await start({ extra: { RATE_LIMITS: 'on' } }); try { const c = t.client(); let last = 0; for (let i = 0; i < 12; i++) last = (await c.post('/api/v1/tickets', { key: randomUUID(), type: 'contact', message: 'Deneme mesajı metni' })).status; assert.equal(last, 429); } finally { await t.close(); } });
