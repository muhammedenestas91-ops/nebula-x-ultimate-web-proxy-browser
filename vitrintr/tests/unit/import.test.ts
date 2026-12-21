import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb, migrate, get, all } from '../../src/server/db.ts';
import { importLegacy } from '../../src/server/legacy-import.ts';

const SRC = readFileSync(new URL('../../legacy/v3.2/data.js', import.meta.url), 'utf8');
const NOW = '2026-12-21T10:00:00.000Z';

test('Temiz kurulum + iki kez veri taşıma: 102 mağaza, 12 kategori, kopya yok, yayın sayısı ayrı', () => {
  const db = openDb(':memory:');
  migrate(db);
  const r1 = importLegacy(db, SRC, NOW);
  assert.equal(r1.categories.source, 12);
  assert.equal(r1.categories.inserted, 12);
  assert.equal(r1.stores.source, 102);
  assert.equal(r1.stores.inserted + r1.issues.filter((i) => i.entity === 'store' && !i.problem.startsWith('missing_translation') && !i.problem.startsWith('searchUrl')).length, 102);
  assert.equal(r1.stores.inserted, 102);
  assert.equal(r1.stores.toReviewQueue, 102);
  assert.equal(r1.publishedStores, 0, 'doğrulanmamış hiçbir mağaza yayınlanmaz');
  assert.equal(r1.deals.insertedAsDraft, 10);
  assert.equal(r1.publishedDeals, 0);
  assert.equal(r1.notImported.reviews, 6);
  assert.equal(r1.notImported.messages, 2);
  assert.equal(r1.notImported.verifiedFlagTrue, 102);

  const r2 = importLegacy(db, SRC, NOW);
  assert.equal(r2.categories.inserted, 0);
  assert.equal(r2.categories.existing, 12);
  assert.equal(r2.stores.inserted, 0);
  assert.equal(r2.stores.existing, 102);
  assert.equal(r2.deals.insertedAsDraft, 0);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM stores')!.n, 102);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM categories')!.n, 12);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM store_facts')!.n, 102 * 6);
  assert.equal(get<{ n: number }>(db, 'SELECT COUNT(*) n FROM store_categories')!.n, 102);
  // TR/EN içerik ve bağlantılar korunur
  const t = get<any>(db, "SELECT * FROM stores WHERE id = 'trendyol'");
  assert.equal(t.search_template, 'https://www.trendyol.com/sr?q={q}');
  assert.match(t.desc_en, /marketplace/i);
  // Belirsiz metin sayıya çevrilmez
  const del = get<any>(db, "SELECT value_json, raw_text, status FROM store_facts WHERE store_id='trendyol' AND field='delivery'");
  assert.equal(del.value_json, null);
  assert.equal(del.raw_text, '1-2 Gün');
  assert.equal(del.status, 'unverified');
  // Hiçbir koşul doğrulanmış sayılmaz
  assert.equal(all(db, "SELECT 1 FROM store_facts WHERE status = 'verified'").length, 0);
});

test('Bozuk ilişki ve yinelenen kimlik raporlanır', () => {
  const db = openDb(':memory:');
  migrate(db);
  const bad = `window.VitrinData = { DEFAULT_CATEGORIES: [{id:'a1',tr:'A',en:'A'}], DEFAULT_STORES: [
    {id:'s1',name:'S1',url:'https://s1.com',domain:'s1.com',category:'yok',desc:{tr:'x',en:'y'}},
    {id:'s1',name:'S1b',url:'https://s1b.com',category:'a1'},
    {id:'s2',name:'S2',url:'http://s2.com',category:'a1'},
    {id:'BAD ID',name:'x',url:'https://x.com'}],
    DEFAULT_DEALS: [{id:'d1',storeId:'nope',code:'X'}] };`;
  const r = importLegacy(db, bad, NOW);
  const problems = r.issues.map((i) => `${i.id}:${i.problem}`);
  assert.ok(problems.includes('s1:broken_category:yok'));
  assert.ok(problems.includes('s1:duplicate_id'));
  assert.ok(problems.includes('s2:url:https_required'));
  assert.ok(problems.some((p) => p.endsWith('invalid_id')));
  assert.ok(problems.includes('d1:missing_store:nope'));
  assert.equal(r.deals.rejected, 1);
});
