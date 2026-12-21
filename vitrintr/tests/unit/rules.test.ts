import test from 'node:test';
import assert from 'node:assert/strict';
import { dayStart, endToLastDay, isDate, lastDayToEnd } from '../../src/shared/time.ts';
import { parseTry, formatTry } from '../../src/shared/money.ts';
import { basket, basketLine } from '../../src/shared/basket.ts';
import { canTransition, dealPhase, endsToday, needsAttention, publishProblems, successRate } from '../../src/shared/deals.ts';
import { bestStores, filterChecks, termText } from '../../src/shared/terms.ts';
import { fold, makeDoc, search } from '../../src/shared/search.ts';
import { fillSearch, onDomain, validSearchTemplate } from '../../src/shared/urls.ts';
import { storeSchema } from '../../src/shared/schema.ts';
import { suggestTerms } from '../../src/server/legacy.ts';
import { legacyFile } from '../../scripts/lib.ts';
import type { Deal, Store, Term } from '../../src/shared/types.ts';

const bi = { tr: '', en: '' };
const deal = (o: Partial<Deal> = {}): Deal => ({ id: 'd', slug: 'd', storeId: 's', type: 'coupon', title: { tr: 'Başlık', en: '' }, summary: bi, code: 'KOD', sourceUrl: 'https://a.com', targetUrl: 'https://a.com', startsAt: null, endsAt: lastDayToEnd('2026-12-31'), openEnded: false, reviewAt: null, checkedAt: 1, checkedBy: 'e', method: 'source_page', currency: 'TRY', discountKind: 'percent', discountValue: 2000, minBasketState: 'amount', minBasket: 100_000, capState: 'amount', cap: 15_000, stackable: 'no', newMember: 'no', appOnly: 'no', bank: '', membership: '', scope: bi, exclusions: bi, status: 'approved', version: 1, updatedAt: 0, ...o });
const term = (value: unknown, o: Partial<Term> = {}) => ({ value, sourceUrl: 'https://a.com', checkedAt: 1, checkedBy: 'e', recheckAt: 1000, note: bi, ...o }) as never;
const store = (id: string, terms: object) => ({ id, terms }) as unknown as Store;

test('tarih sınırı: son gün İstanbul gün sonuna kadar', () => {
  const d = deal();
  assert.equal(dealPhase(d, 'published', Date.parse('2026-12-31T23:59:59+03:00')), 'live');
  assert.equal(dealPhase(d, 'published', Date.parse('2027-01-01T00:00:00+03:00')), 'expired');
  assert.equal(dayStart('2026-12-31'), Date.parse('2026-12-30T21:00:00Z')); assert.equal(endToLastDay(d.endsAt!), '2026-12-31');
  assert.equal(isDate('2026-02-30'), false); assert.equal(dayStart('2015-07-01'), Date.parse('2015-06-30T21:00:00Z')); assert.equal(dayStart('2015-01-15'), Date.parse('2015-01-14T22:00:00Z'));
  assert.equal(endsToday(d, Date.parse('2026-12-31T00:00:00+03:00')), true); assert.equal(endsToday(d, Date.parse('2026-12-30T23:59:00+03:00')), false);
});
test('kampanya durumu ve geçişleri', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  assert.equal(dealPhase(deal({ startsAt: now + 1 }), 'published', now), 'scheduled'); assert.equal(dealPhase(deal({ startsAt: now }), 'published', now), 'live');
  assert.equal(dealPhase(deal(), 'archived', now), 'store_inactive'); assert.equal(dealPhase(deal({ endsAt: null }), 'published', now), 'needs_review');
  assert.equal(dealPhase(deal({ endsAt: null, openEnded: true, reviewAt: now + 1 }), 'published', now), 'live'); assert.equal(dealPhase(deal({ endsAt: null, openEnded: true, reviewAt: now }), 'published', now), 'needs_review');
  assert.equal(canTransition('draft', 'approved'), false); assert.equal(canTransition('in_review', 'approved'), true);
  assert.ok(publishProblems(deal({ endsAt: null }), 'published', now).length); assert.ok(publishProblems(deal(), undefined, now).length); assert.deepEqual(publishProblems(deal(), 'published', now), []);
});
test('sepet: örnek hesap, alt sınır, tavan', () => {
  const l = basketLine(deal(), 120_000); assert.deepEqual([l.verdict, l.saving, l.subtotal], ['eligible', 15_000, 105_000]);
  const low = basketLine(deal(), 99_999); assert.deepEqual([low.verdict, low.missing, low.saving], ['below_min', 1, 0]);
  assert.equal(basketLine(deal(), 100_000).saving, 15_000); assert.equal(basketLine(deal({ minBasketState: 'none', minBasket: null }), 999).saving, 199);
  assert.equal(basketLine(deal({ discountKind: 'fixed', discountValue: 50_000, capState: 'none', cap: null, minBasketState: 'none', minBasket: null }), 10_000).subtotal, 0);
});
test('sepet: bilinmeyen koşul kesin kazanç olmaz, izinsiz birleşme toplanmaz', () => {
  assert.equal(basketLine(deal({ capState: 'unknown', cap: null }), 120_000).verdict, 'uncertain'); assert.equal(basketLine(deal({ minBasketState: 'unknown', minBasket: null }), 120_000).verdict, 'uncertain');
  const a = deal({ id: 'a', discountKind: 'fixed', discountValue: 10_000 }), b = deal({ id: 'b' });
  assert.deepEqual(basket([a, b], 120_000, null).best, { dealIds: ['b'], saving: 15_000, subtotal: 105_000, combined: false });
  assert.equal(basket([{ ...a, stackable: 'yes' }, { ...b, stackable: 'unknown' }], 120_000, null).best!.combined, false);
  assert.deepEqual(basket([{ ...b, stackable: 'yes' }, { ...a, stackable: 'yes' }], 120_000, null).best, { dealIds: ['a', 'b'], saving: 25_000, subtotal: 95_000, combined: true });
  assert.equal(basket([b], 120_000, { kind: 'threshold', amount: 110_000, basis: 'unknown' }).shipping, 'depends'); assert.equal(basket([b], 120_000, { kind: 'threshold', amount: 105_000, basis: 'unknown' }).shipping, 'free'); assert.equal(basket([b], 120_000, null).shipping, 'unknown');
});
test('para ayrıştırma', () => {
  for (const [s, k] of [['1.200', 120_000], ['1.200,50', 120_050], ['999,99', 99_999], ['1200.5', 120_050], ['1.234.567', 123_456_700], ['₺ 50', 5000], ['0', 0]] as const) assert.equal(parseTry(s), k, s);
  for (const s of ['', 'abc', '1,2,3', '-5', '1.20.3', '12.3456']) assert.equal(parseTry(s), null, s);
  assert.equal(formatTry(120_000, 'tr'), '1.200 TL'); assert.equal(formatTry(99_999, 'en'), '999.99 TL');
});
test('bilinmeyen değer: ücretsiz veya kabul sayılmaz, süresi geçen kullanılmaz', () => {
  const f = { payments: [], minReturns: null, delivery: null, shipping: null, minRating: null };
  assert.deepEqual(filterChecks(store('a', {}), { ...f, shipping: 'free', payments: ['troy'] }, 0), [null, null]); assert.equal(termText({}, 'shipping', 'tr'), 'Bilinmiyor');
  const s = store('a', { returns: term({ days: 30 }), payments: term({ accepted: ['card'], notAccepted: ['cod'] }) });
  assert.deepEqual(filterChecks(s, { ...f, minReturns: 14 }, 999), [true]); assert.deepEqual(filterChecks(s, { ...f, minReturns: 14 }, 1000), [null]); assert.deepEqual(filterChecks(s, { ...f, payments: ['card', 'cod', 'troy'] }, 0), [true, false, null]);
});
test('en avantajlı değer yalnız kıyaslanabilir kapsamda', () => {
  const r = (id: string, days: number, o = {}) => store(id, { returns: term({ days }, o) });
  assert.deepEqual([...bestStores([r('a', 14), r('b', 30), store('c', {})], 'returns', 0)], ['b']); assert.equal(bestStores([r('a', 14), store('c', {})], 'returns', 0).size, 0); assert.equal(bestStores([r('a', 14), r('b', 14)], 'returns', 0).size, 0);
  assert.equal(bestStores([r('a', 14), r('b', 30, { note: { tr: 'Elektronik hariç', en: '' } })], 'returns', 0).size, 0);
  const d = (id: string, max: number, unit: string) => store(id, { delivery: term({ min: null, max, unit, sameDay: 'unknown' }) }); assert.equal(bestStores([d('a', 2, 'business'), d('b', 3, 'calendar')], 'delivery', 0).size, 0);
});
test('oy özeti: düşük örneklemde yüzde yok', () => {
  assert.equal(successRate({ worked: 5, failed: 0, lastAt: 1 }), null); assert.equal(successRate({ worked: 15, failed: 5, lastAt: 1 }), 75); assert.equal(needsAttention({ worked: 1, failed: 3 }), true); assert.equal(needsAttention({ worked: 9, failed: 3 }), false);
});
test('arama: Türkçe karakter, yazım hatası, sıra, kısa sorgu', () => {
  const L = legacyFile(), cats = new Map(L.categories.map((c) => [c.id, c])), docs = L.stores.map((s) => { const c = cats.get(s.category)!; return makeDoc(s.id, s.name, s.domain, [...s.tags, c.tr, c.en, c.kw ?? '']); });
  const top = (q: string) => { const r = search(docs, q); return { ids: [...r.scores].sort((a, b) => b[1] - a[1]).map((x) => x[0]), fuzzy: r.fuzzy }; };
  assert.equal(fold('IŞIK İĞNE çiçek'), 'isik igne cicek');
  for (const q of ['İKEA', 'ikea', 'IKEA', 'ıkea']) assert.equal(top(q).ids[0], 'ikea-tr', q);
  assert.deepEqual(top('çiçek').ids, top('cicek').ids); assert.ok(top('cicek').ids.includes('ciceksepeti'));
  assert.deepEqual([top('hepsibrada').ids[0], top('hepsibrada').fuzzy], ['hepsiburada', true]); assert.equal(top('Hepsiburada').ids[0], 'hepsiburada'); assert.equal(top('hepsiburada').fuzzy, false);
  assert.ok(top('a').ids.length < 40); assert.equal(top('qzxwv').ids.length, 0); assert.equal(top('!!').ids.length, 0); assert.ok(top('kulaklık').ids.length > 0); assert.equal(top('n11').ids[0], 'n11');
});
test('bağlantı doğrulama', () => {
  assert.equal(onDomain('https://m.trendyol.com/x', 'https://www.trendyol.com'), true); assert.equal(onDomain('https://trendyol.com.evil.com', 'https://www.trendyol.com'), false); assert.equal(onDomain('https://eviltrendyol.com', 'https://trendyol.com'), false);
  for (const u of ['javascript:alert(1)', 'http://trendyol.com', 'https://a@trendyol.com', '//trendyol.com']) assert.equal(onDomain(u, 'https://trendyol.com'), false, u);
  assert.equal(validSearchTemplate('https://trendyol.com/sr', 'https://trendyol.com'), false); assert.equal(fillSearch('https://a.com/?q={q}', "50% $& ç&d"), "https://a.com/?q=50%25%20%24%26%20%C3%A7%26d");
});
test('şema: boş limit kabul edilmez; eski veriden yalnız öneri çıkar', () => {
  const ok = { name: 'A', url: 'https://a.com', searchUrl: '', categories: ['x'], desc: bi, tags: [], brandColor: '#000000', placement: 'none', terms: {} };
  assert.ok(storeSchema.safeParse(ok).success); assert.equal(storeSchema.safeParse({ ...ok, terms: { shipping: term({ kind: 'threshold', basis: 'unknown' }) } }).success, false); assert.equal(storeSchema.safeParse({ ...ok, verified: true }).success, false);
  const s = legacyFile().stores[0]!; assert.deepEqual(suggestTerms({ ...s, delivery: { tr: 'Hızlı', en: '' }, returns: { tr: 'Mağazaya göre 14-30 Gün', en: '' }, freeShippingLimit: undefined, installments: { tr: '', en: '' }, paymentMethods: [] }), {});
});
