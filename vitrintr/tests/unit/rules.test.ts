import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fold, editDistance } from '../../src/shared/text.ts';
import { parseTlToKurus, formatKurus, percentOf } from '../../src/shared/money.ts';
import { endExclusiveFromLastDay, istanbulDate, lastDayFromEndExclusive, istanbulStartOfDay } from '../../src/shared/time.ts';
import { estimateCart, dealAvailability, endsTodayIstanbul, copyableCode, bestCombination, feedbackSummary, canTransition, type DealRuleInput } from '../../src/shared/deals.ts';
import { searchStores, filterStores, compareRows, sanitizeCompareIds, suggestSpelling, type PublicStore, type PublicCategory } from '../../src/shared/catalog.ts';
import { factState, formatFactValue, type PublicFact } from '../../src/shared/facts.ts';
import { can } from '../../src/shared/permissions.ts';
import { validateDealTarget, validateSearchTemplate, validateStoreUrl, buildSearchUrl } from '../../src/shared/urls.ts';

const NOW = '2026-12-21T10:00:00.000Z';

function deal(p: Partial<DealRuleInput> = {}): DealRuleInput {
  return {
    id: 'd1', status: 'published', storePublished: true, kind: 'code', code: 'AbC20',
    startsAt: null, endsAt: endExclusiveFromLastDay('2026-12-31'), openEnded: false, reviewDue: null,
    minCartKurus: 100000, maxDiscountKurus: 15000, discountType: 'percent', discountValue: 2000,
    conditions: { newMembersOnly: false, bank: null, appOnly: false, brandsOrCategories: null, sellerScope: 'all_sellers', stackable: false },
    ...p,
  };
}

test('Türkçe katlama: İKEA/ikea, Çiçek/cicek, IŞIK', () => {
  assert.equal(fold('İKEA'), fold('ikea'));
  assert.equal(fold('Çiçek Sepeti'), 'cicek sepeti');
  assert.equal(fold('IŞIK'), 'isik');
  assert.equal(editDistance('hepsibrada', 'hepsiburada'), 1);
  assert.equal(editDistance('abcd', 'abdc'), 1); // yer değiştirme
});

test('Para: kuruş ayrıştırma ve biçim', () => {
  assert.equal(parseTlToKurus('1.200'), 120000);
  assert.equal(parseTlToKurus('1200'), 120000);
  assert.equal(parseTlToKurus('999,99'), 99999);
  assert.equal(parseTlToKurus('1.200,50'), 120050);
  assert.equal(parseTlToKurus('12.5'), 1250);
  assert.equal(parseTlToKurus('abc'), null);
  assert.equal(parseTlToKurus(''), null);
  assert.equal(percentOf(120000, 2000), 24000);
  assert.match(formatKurus(15000, 'tr'), /150/);
});

test('Sepet: 1.200 TL, alt 1.000, %20, tavan 150 → kazanç 150, ara toplam 1.050', () => {
  const r = estimateCart(deal(), 120000);
  assert.equal(r.state, 'eligible');
  if (r.state !== 'eligible') return;
  assert.equal(r.savingKurus, 15000);
  assert.equal(r.subtotalKurus, 105000);
  assert.equal(r.capped, true);
  assert.equal(r.certain, true);
});

test('Sepet: 999,99 TL alt sınırı sağlamaz', () => {
  const r = estimateCart(deal(), 99999);
  assert.deepEqual(r, { state: 'below_minimum', missingKurus: 1 });
});

test('Sepet: indirim değeri bilinmeyen teklif kesin kazanç vermez; ek koşul belirsizlik işaretler', () => {
  assert.equal(estimateCart(deal({ discountType: 'other', discountValue: null }), 200000).state, 'unknown');
  const r = estimateCart(deal({ conditions: { ...deal().conditions, bank: 'X Bank' } }), 200000);
  assert.equal(r.state === 'eligible' && r.certain, false);
});

test('Sepet: birleşme izni olmayan kuponlar toplanmaz', () => {
  const a = { dealId: 'a', stackable: false, est: estimateCart(deal(), 200000) };
  const b = { dealId: 'b', stackable: null, est: estimateCart(deal({ discountType: 'fixed', discountValue: 10000, maxDiscountKurus: null }), 200000) };
  assert.deepEqual(bestCombination([a, b]), { dealIds: ['a'], savingKurus: 15000, combined: false });
  const c = { ...a, stackable: true }, d = { ...b, stackable: true };
  assert.equal(bestCombination([c, d])!.savingKurus, 25000);
});

test('Tarih sınırı: son gün 31.12.2026 → İstanbul 23:59 geçerli, 1 Ocak 00:00 kapalı', () => {
  const d = deal();
  assert.equal(d.endsAt, '2026-12-31T21:00:00.000Z');
  assert.equal(dealAvailability(d, '2026-12-31T20:59:00.000Z'), 'active'); // İstanbul 23:59
  assert.equal(dealAvailability(d, '2026-12-31T21:00:00.000Z'), 'expired'); // İstanbul 00:00
  assert.equal(lastDayFromEndExclusive(d.endsAt!), '2026-12-31');
  assert.equal(istanbulStartOfDay('2027-01-01'), '2026-12-31T21:00:00.000Z');
  // Cihaz saat dilimi sonucu etkilemez: hesap yalnızca UTC an + Europe/Istanbul ile yapılır
  assert.equal(istanbulDate(new Date('2026-12-31T22:30:00Z')), '2027-01-01');
});

test('Bugün bitiyor: İstanbul takvimine göre', () => {
  const d = deal();
  assert.equal(endsTodayIstanbul(d, '2026-12-31T08:00:00.000Z'), true);
  assert.equal(endsTodayIstanbul(d, '2026-12-30T20:59:00.000Z'), false);
  assert.equal(endsTodayIstanbul(d, '2026-12-30T21:00:00.000Z'), true);
});

test('Tarihsiz kampanya otomatik geçerli sayılmaz; açık uçlu yeniden inceleme tarihine bağlı', () => {
  assert.equal(dealAvailability(deal({ endsAt: null }), NOW), 'no_dates');
  assert.equal(dealAvailability(deal({ endsAt: null, openEnded: true, reviewDue: null }), NOW), 'needs_review');
  assert.equal(dealAvailability(deal({ endsAt: null, openEnded: true, reviewDue: '2027-01-10T00:00:00.000Z' }), NOW), 'active');
  assert.equal(dealAvailability(deal({ storePublished: false }), NOW), 'store_inactive');
  assert.equal(dealAvailability(deal({ status: 'draft' }), NOW), 'unpublished');
  assert.equal(dealAvailability(deal({ startsAt: '2026-12-25T00:00:00.000Z' }), NOW), 'not_started');
});

test('Kod kopyalama yalnızca kodlu kuponda; harfler korunur', () => {
  assert.equal(copyableCode(deal()), 'AbC20');
  assert.equal(copyableCode(deal({ kind: 'auto_cart', code: 'X' })), null);
  assert.equal(copyableCode(deal({ code: '  ' })), null);
});

test('Geri bildirim: düşük örneklemde yüzde yok; durum geçişleri', () => {
  assert.deepEqual(feedbackSummary(3, 1), { total: 4, ratio: null });
  assert.equal(feedbackSummary(8, 2).ratio, 0.8);
  assert.equal(canTransition('draft', 'published'), false);
  assert.equal(canTransition('review', 'published'), true);
  assert.equal(canTransition('expired', 'published'), false);
});

const cats: PublicCategory[] = [
  { id: 'elektronik', name: { tr: 'Elektronik', en: 'Electronics' }, keywords: 'kulaklik telefon bilgisayar' },
  { id: 'ev', name: { tr: 'Ev & Mobilya', en: 'Home' }, keywords: 'mobilya dekorasyon' },
  { id: 'cicek', name: { tr: 'Çiçek', en: 'Flowers' }, keywords: 'cicek hediye' },
];

function fact<F extends PublicFact['field']>(field: F, value: any, status: PublicFact['status'] = 'verified', recheckDue = '2027-06-01T00:00:00.000Z'): PublicFact {
  return { field, value, status, exceptions: [], sourceUrl: 'https://example.com', checkedAt: '2026-12-01T00:00:00.000Z', recheckDue };
}

function store(id: string, name: string, categories: string[], facts: PublicStore['facts'] = {}, tags: string[] = []): PublicStore {
  return { id, name, domain: `www.${id}.com`, url: `https://www.${id}.com`, searchUrl: null, brandColor: null, desc: { tr: '', en: '' }, tags, categories, featured: 'none', facts, rating: { count: 0, avg: null }, updatedAt: NOW };
}

const stores = [
  store('ikea', 'IKEA', ['ev']),
  store('hepsiburada', 'Hepsiburada', ['elektronik'], {
    payment_methods: fact('payment_methods', { codes: ['card', 'troy'] }), returns: fact('returns', { days: 14, unit: 'calendar' }),
    shipping: fact('shipping', { mode: 'free_over', thresholdKurus: 50000, basis: 'unknown' }),
  }),
  store('teknosa', 'Teknosa', ['elektronik'], {
    payment_methods: fact('payment_methods', { codes: ['card'] }), returns: fact('returns', { days: 30, unit: 'calendar' }),
    shipping: fact('shipping', { mode: 'free_always' }),
  }),
  store('mediamarkt', 'MediaMarkt', ['elektronik'], {
    payment_methods: fact('payment_methods', { codes: ['card', 'troy'] }, 'unverified'), returns: fact('returns', { days: 15, unit: 'calendar' }, 'verified', '2026-12-01T00:00:00.000Z'),
  }),
  store('vatan', 'Vatan Bilgisayar', ['elektronik'], { payment_methods: fact('payment_methods', { codes: ['card', 'troy'] }), returns: fact('returns', { days: 14, unit: 'calendar' }) }),
  store('ciceksepeti', 'Çiçeksepeti', ['cicek']),
];

test('Arama: İKEA/ikea, çiçek/cicek, hepsibrada yazım hatası, kısa sorgu', () => {
  assert.equal(searchStores(stores, cats, 'İKEA').hits[0].store.id, 'ikea');
  assert.equal(searchStores(stores, cats, 'ikea').hits[0].tier, 'exact');
  assert.equal(searchStores(stores, cats, 'çiçek').hits[0].store.id, 'ciceksepeti');
  assert.equal(searchStores(stores, cats, 'cicek').hits[0].store.id, 'ciceksepeti');
  const typo = searchStores(stores, cats, 'hepsibrada');
  assert.equal(typo.usedFuzzy, true);
  assert.equal(typo.hits[0].store.id, 'hepsiburada');
  const short = searchStores(stores, cats, 'te');
  assert.deepEqual(short.hits.map((h) => h.store.id), ['teknosa']); // kısa sorguda yaklaşık/etiket yok
  assert.equal(searchStores(stores, cats, 'zzzzqq').hits.length, 0); // ilgisiz her şeyi döndürmez
  assert.equal(suggestSpelling(stores, 'teknsa'), 'Teknosa');
});

test('Arama: kategori anahtar kelimesi (kulaklık) ve sıralama', () => {
  const r = searchStores(stores, cats, 'Kulaklık');
  assert.deepEqual(new Set(r.hits.map((h) => h.store.id)), new Set(['hepsiburada', 'teknosa', 'mediamarkt', 'vatan']));
  assert.ok(r.hits.every((h) => h.tier === 'tag'));
});

test('Filtre: TROY + en az 14 gün iade; doğrulanmamış/eskimiş değer filtreye girmez', () => {
  const r = filterStores(stores.filter((s) => s.categories.includes('elektronik')), { payment: ['troy'], minReturnDays: 14 }, NOW);
  assert.deepEqual(r.items.map((s) => s.id).sort(), ['hepsiburada', 'vatan']);
  assert.equal(r.excludedUnknown, 1); // mediamarkt: ödeme doğrulanmamış, iade eskimiş
});

test('Bilinmeyen değer: boş kargo ücretsiz sayılmaz', () => {
  const r = filterStores(stores, { freeShipping: 'always' }, NOW);
  assert.deepEqual(r.items.map((s) => s.id), ['teknosa']);
  assert.equal(formatFactValue('shipping', null, 'tr'), null);
  assert.equal(factState(undefined, NOW), 'unknown');
});

test('Karşılaştırma: en iyi yalnızca kıyaslanabilir ve doğrulanmış kapsamda', () => {
  const rows = compareRows([stores[1], stores[2]], NOW);
  assert.deepEqual(rows.returns.cells.map((c) => c.best), [false, true]);
  assert.deepEqual(rows.shipping.cells.map((c) => c.best), [false, true]);
  const withUnknown = compareRows([stores[1], stores[3]], NOW);
  assert.deepEqual(withUnknown.returns.cells.map((c) => c.best), [false, false]); // eskimiş değer avantaj sayılmaz
  assert.equal(withUnknown.payment_methods.allSame, false);
  const same = compareRows([stores[1], stores[4]], NOW);
  assert.equal(same.returns.allSame, true);
  assert.deepEqual(sanitizeCompareIds(['ikea', 'IKEA', 'yok', '<x>', 'teknosa', 'vatan', 'hepsiburada', 'ciceksepeti'], new Set(stores.map((s) => s.id))), ['ikea', 'teknosa', 'vatan', 'hepsiburada']);
});

test('Yetki matrisi', () => {
  assert.equal(can('guest', 'catalog.read'), true);
  assert.equal(can('guest', 'favorites.own'), false);
  assert.equal(can('member', 'admin.access'), false);
  assert.equal(can('editor', 'store.publish'), true);
  assert.equal(can('editor', 'user.manage'), false);
  assert.equal(can('moderator', 'review.moderate'), true);
  assert.equal(can('moderator', 'deal.publish'), false);
  assert.equal(can('admin', 'catalog.import'), true);
  assert.equal(can(undefined, 'deal.edit'), false);
});

test('URL kuralları', () => {
  assert.equal(validateStoreUrl('http://x.com').ok, false);
  assert.equal(validateStoreUrl('https://user:p@x.com').ok, false);
  assert.equal(validateSearchTemplate('https://www.trendyol.com/sr?q={q}', 'www.trendyol.com').ok, true);
  assert.equal(validateSearchTemplate('https://evil.com/?q={q}', 'www.trendyol.com').ok, false);
  assert.equal(validateDealTarget('https://kampanya.trendyol.com/x', 'www.trendyol.com').ok, true);
  assert.equal(validateDealTarget('https://www.hepsiburada.com', 'www.trendyol.com').ok, false);
  assert.equal(buildSearchUrl('https://a.com/s?q={q}', 'kulaklık & kablo'), 'https://a.com/s?q=kulakl%C4%B1k%20%26%20kablo');
});
