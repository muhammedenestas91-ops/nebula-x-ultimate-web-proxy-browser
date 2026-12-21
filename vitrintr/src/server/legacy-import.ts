// v3.2 data.js → v4 veritabanı içe aktarımı. Tekrar çalıştırılabilir: var olan kayıtlara dokunmaz, kopya üretmez.
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { type DB, tx, get, run } from './db.ts';
import { validateDealTarget, validateSearchTemplate, validateStoreUrl, safeHex } from '../shared/urls.ts';
import { endExclusiveFromLastDay, isIsoDate } from '../shared/time.ts';
import { fold } from '../shared/text.ts';
import type { PaymentCode } from '../shared/facts.ts';

export interface LegacyData {
  DEFAULT_CATEGORIES: any[];
  DEFAULT_STORES: any[];
  DEFAULT_DEALS: any[];
  DEFAULT_REVIEWS?: any[];
  DEFAULT_MESSAGES?: any[];
  DEFAULT_ANALYTICS?: any;
}

/** data.js dosyasını izole bir vm bağlamında değerlendirir (require/process erişimi yok). */
export function loadLegacyData(source: string): LegacyData {
  const sandbox: any = { window: {} };
  vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  new vm.Script(source, { filename: 'legacy-data.js' }).runInContext(sandbox, { timeout: 2000 });
  const D = sandbox.window.VitrinData;
  if (!D || !Array.isArray(D.DEFAULT_STORES)) throw new Error('window.VitrinData.DEFAULT_STORES bulunamadı');
  return JSON.parse(JSON.stringify(D));
}

export interface ImportIssue { entity: string; id: string; problem: string }
export interface ImportReport {
  sourceSha256: string;
  categories: { source: number; inserted: number; existing: number };
  stores: { source: number; inserted: number; existing: number; toReviewQueue: number };
  facts: { inserted: number; withRawTextOnly: number };
  deals: { source: number; insertedAsDraft: number; existing: number; rejected: number };
  notImported: Record<string, number | string>;
  issues: ImportIssue[];
  publishedStores: number;
  publishedDeals: number;
}

const PAY_MAP: Record<string, PaymentCode> = { card: 'card', troy: 'troy', cod: 'cod', wallet: 'wallet', bank: 'bank_transfer' };

function parseDiscount(s: string): { type: 'percent' | 'fixed' | 'other'; value: number | null } {
  const txt = String(s || '');
  if (/\+/.test(txt)) return { type: 'other', value: null }; // "%15 + Ücretsiz Kargo" gibi birleşik ifadeler belirsiz
  const p = txt.match(/%\s*(\d{1,2})/);
  if (p) return { type: 'percent', value: Number(p[1]) * 100 };
  const f = txt.match(/(\d[\d.]*)\s*TL/i);
  if (f) return { type: 'fixed', value: Number(f[1].replace(/\./g, '')) * 100 };
  return { type: 'other', value: null };
}

export function importLegacy(db: DB, source: string, nowIso: string): ImportReport {
  const sha = createHash('sha256').update(source).digest('hex');
  const D = loadLegacyData(source);
  const issues: ImportIssue[] = [];
  const report: ImportReport = {
    sourceSha256: sha,
    categories: { source: D.DEFAULT_CATEGORIES.length, inserted: 0, existing: 0 },
    stores: { source: D.DEFAULT_STORES.length, inserted: 0, existing: 0, toReviewQueue: 0 },
    facts: { inserted: 0, withRawTextOnly: 0 },
    deals: { source: D.DEFAULT_DEALS.length, insertedAsDraft: 0, existing: 0, rejected: 0 },
    notImported: {
      reviews: D.DEFAULT_REVIEWS?.length ?? 0,
      messages: D.DEFAULT_MESSAGES?.length ?? 0,
      analytics: D.DEFAULT_ANALYTICS ? 'örnek analitik (alınmadı)' : 0,
      dealVotes: D.DEFAULT_DEALS.reduce((a: number, d: any) => a + (d.workedCount || 0) + (d.failedCount || 0), 0),
      baseRating: D.DEFAULT_STORES.filter((s: any) => s.baseRating != null).length,
      sikayetvarScore: D.DEFAULT_STORES.filter((s: any) => s.sikayetvarScore != null).length,
      verifiedFlagTrue: D.DEFAULT_STORES.filter((s: any) => s.verified === true).length,
      featuredFlag: D.DEFAULT_STORES.filter((s: any) => s.featured).length,
      stockPhotos: D.DEFAULT_STORES.filter((s: any) => s.photo).length,
    },
    issues,
    publishedStores: 0,
    publishedDeals: 0,
  };

  tx(db, () => {
    // ---- Kategoriler
    const catIds = new Set<string>();
    D.DEFAULT_CATEGORIES.forEach((c: any, i: number) => {
      const id = String(c?.id ?? '').trim();
      if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(id)) { issues.push({ entity: 'category', id: id || `#${i}`, problem: 'invalid_id' }); return; }
      if (catIds.has(id)) { issues.push({ entity: 'category', id, problem: 'duplicate_id' }); return; }
      catIds.add(id);
      if (!c.tr || !c.en) issues.push({ entity: 'category', id, problem: 'missing_translation' });
      if (get(db, 'SELECT 1 FROM categories WHERE id = ?', id)) { report.categories.existing++; return; }
      run(db, `INSERT INTO categories (id, name_tr, name_en, keywords, sort, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)`,
        id, String(c.tr || id), String(c.en || c.tr || id), fold(String(c.kw || '')), i, c.visible === false ? 'hidden' : 'published', nowIso, nowIso);
      report.categories.inserted++;
    });

    // ---- Mağazalar
    const seen = new Set<string>();
    const insertFact = db.prepare(`INSERT INTO store_facts (store_id, field, value_json, raw_text, status, source_note, created_at) VALUES (?,?,?,?, 'unverified', 'legacy-v3.2 (doğrulanmamış)', ?)`);
    D.DEFAULT_STORES.forEach((s: any, i: number) => {
      const id = String(s?.id ?? '').trim();
      if (!/^[a-z0-9][a-z0-9-]{1,79}$/.test(id)) { issues.push({ entity: 'store', id: id || `#${i}`, problem: 'invalid_id' }); return; }
      if (seen.has(id)) { issues.push({ entity: 'store', id, problem: 'duplicate_id' }); return; }
      seen.add(id);
      if (get(db, 'SELECT 1 FROM stores WHERE legacy_id = ? OR id = ?', id, id)) { report.stores.existing++; return; }
      const u = validateStoreUrl(String(s.url || ''));
      if (!u.ok) { issues.push({ entity: 'store', id, problem: `url:${u.error}` }); return; }
      const domain = String(s.domain || u.domain).toLowerCase();
      if (get(db, 'SELECT 1 FROM stores WHERE official_domain = ?', domain)) { issues.push({ entity: 'store', id, problem: 'duplicate_domain' }); return; }
      let searchTemplate: string | null = null;
      if (s.searchUrl) {
        const st = validateSearchTemplate(String(s.searchUrl), domain);
        if (st.ok) searchTemplate = st.template; else issues.push({ entity: 'store', id, problem: `searchUrl:${st.error}` });
      }
      const name = String(s.name || '').trim();
      if (!name) { issues.push({ entity: 'store', id, problem: 'missing_name' }); return; }
      if (!s.desc?.tr || !s.desc?.en) issues.push({ entity: 'store', id, problem: 'missing_translation' });
      const color = safeHex(s.brandColor);
      if (s.brandColor && !color) issues.push({ entity: 'store', id, problem: 'invalid_brand_color' });
      const tags = Array.isArray(s.tags) ? s.tags.map((t: unknown) => String(t).slice(0, 40)).slice(0, 20) : [];
      run(db, `INSERT INTO stores (id, name, official_domain, url, search_template, brand_color, desc_tr, desc_en, tags, status, featured, legacy_id, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?, 'review', 'none', ?, ?, ?)`,
        id, name, domain, u.url, searchTemplate, color, String(s.desc?.tr || ''), String(s.desc?.en || ''), JSON.stringify(tags), id, nowIso, nowIso);
      run(db, `INSERT INTO revisions (entity_type, entity_id, version, snapshot, note, created_at) VALUES ('store', ?, 1, ?, 'legacy-v3.2 içe aktarım', ?)`, id, JSON.stringify(s), nowIso);
      report.stores.inserted++;
      report.stores.toReviewQueue++;

      // Kategori ilişkisi
      const cat = String(s.category || '');
      if (!catIds.has(cat) && !get(db, 'SELECT 1 FROM categories WHERE id = ?', cat)) issues.push({ entity: 'store', id, problem: `broken_category:${cat || '(boş)'}` });
      else run(db, 'INSERT OR IGNORE INTO store_categories (store_id, category_id, is_primary) VALUES (?,?,1)', id, cat);

      // Koşullar: hepsi doğrulanmamış. Yapısal olanlar öneri değer, metin olanlar ham metin.
      const facts: [string, unknown, string | null][] = [];
      facts.push(['official_url', { url: u.url }, null]);
      const fs = s.freeShippingLimit;
      if (fs && typeof fs.amount === 'number' && fs.amount >= 0) {
        facts.push(['shipping', fs.amount === 0 ? { mode: 'free_always' } : { mode: 'free_over', thresholdKurus: Math.round(fs.amount * 100), basis: 'unknown' }, String(fs.tr ?? '')]);
      } else facts.push(['shipping', null, null]);
      facts.push(['delivery', null, s.delivery?.tr ? String(s.delivery.tr) : null]);
      facts.push(['returns', null, s.returns?.tr ? String(s.returns.tr) : null]);
      facts.push(['installments', null, s.installments?.tr ? String(s.installments.tr) : null]);
      const codes = Array.isArray(s.paymentMethods) ? [...new Set(s.paymentMethods.map((c: string) => PAY_MAP[c]).filter(Boolean))] : [];
      const unknownCodes = Array.isArray(s.paymentMethods) ? s.paymentMethods.filter((c: string) => !PAY_MAP[c]) : [];
      if (unknownCodes.length) issues.push({ entity: 'store', id, problem: `unknown_payment_codes:${unknownCodes.join(',')}` });
      facts.push(['payment_methods', codes.length ? { codes } : null, null]);
      for (const [field, value, raw] of facts) {
        insertFact.run(id, field, value == null ? null : JSON.stringify(value), raw, nowIso);
        report.facts.inserted++;
        if (value == null && raw) report.facts.withRawTextOnly++;
      }
    });

    // ---- Kampanyalar: kaynaksız oldukları için yalnızca taslak
    D.DEFAULT_DEALS.forEach((d: any, i: number) => {
      const lid = String(d?.id ?? `#${i}`);
      if (get(db, 'SELECT 1 FROM deals WHERE legacy_id = ?', lid)) { report.deals.existing++; return; }
      const store = get<{ id: string; official_domain: string; url: string }>(db, 'SELECT id, official_domain, url FROM stores WHERE id = ?', String(d.storeId || ''));
      if (!store) { issues.push({ entity: 'deal', id: lid, problem: `missing_store:${d.storeId}` }); report.deals.rejected++; return; }
      const target = validateDealTarget(String(d.url || store.url), store.official_domain);
      if (!target.ok) issues.push({ entity: 'deal', id: lid, problem: `target:${target.error}` });
      const disc = parseDiscount(d.discount);
      const endsAt = d.expires && isIsoDate(String(d.expires)) ? endExclusiveFromLastDay(String(d.expires)) : null;
      if (!endsAt) issues.push({ entity: 'deal', id: lid, problem: 'missing_or_invalid_end_date' });
      const code = d.code ? String(d.code).trim() : null;
      const did = `legacy-${lid}`;
      run(db, `INSERT INTO deals (id, slug, store_id, kind, code, title_tr, title_en, terms_tr, terms_en, source_url, target_url, ends_at, discount_type, discount_value, conditions, status, legacy_id, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?, NULL, ?, ?, ?, ?, ?, 'draft', ?, ?, ?)`,
        did, `${store.id}-${lid}`, store.id, code ? 'code' : 'general', code, String(d.title?.tr || 'Kampanya').slice(0, 140), String(d.title?.en || '').slice(0, 140),
        String(d.desc?.tr || ''), String(d.desc?.en || ''), target.ok ? target.url : store.url, endsAt, disc.type, disc.value,
        JSON.stringify({ newMembersOnly: null, bank: null, appOnly: null, brandsOrCategories: null, sellerScope: null, stackable: null }), lid, nowIso, nowIso);
      report.deals.insertedAsDraft++;
    });

    report.publishedStores = (get<{ n: number }>(db, "SELECT COUNT(*) n FROM stores WHERE status = 'published'")!).n;
    report.publishedDeals = (get<{ n: number }>(db, "SELECT COUNT(*) n FROM deals WHERE status = 'published'")!).n;
    run(db, 'INSERT INTO import_runs (source, source_sha, report, created_at) VALUES (?,?,?,?)', 'legacy-v3.2/data.js', sha, JSON.stringify(report), nowIso);
  });
  return report;
}
