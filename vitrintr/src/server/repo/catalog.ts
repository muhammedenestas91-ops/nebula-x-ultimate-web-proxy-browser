// Herkese açık katalog okuma. Yalnızca yayında olan mağaza/kategori ve aktif kampanyalar.
import { type DB, all, get } from '../db.ts';
import type { CatalogPayload, PublicCategory, PublicDeal, PublicStore } from '../../shared/catalog.ts';
import type { FactField, PublicFact } from '../../shared/facts.ts';
import { dealAvailability, type DealConditions, type DealRuleInput } from '../../shared/deals.ts';

export interface StoreRow {
  id: string; name: string; official_domain: string; url: string; search_template: string | null; brand_color: string | null;
  desc_tr: string; desc_en: string; tags: string; status: string; featured: string; version: number; updated_at: string; is_demo: number;
}
export interface FactRow {
  id: number; store_id: string; field: FactField; value_json: string | null; raw_text: string | null; exceptions: string; status: PublicFact['status'];
  source_url: string | null; source_note: string | null; checked_by: string | null; checked_at: string | null; recheck_due: string | null; created_at: string;
}
export interface DealRow {
  id: string; slug: string; store_id: string; kind: PublicDeal['kind']; code: string | null; title_tr: string; title_en: string; terms_tr: string; terms_en: string;
  source_url: string | null; target_url: string; starts_at: string | null; ends_at: string | null; open_ended: number; review_due: string | null;
  last_checked_at: string | null; verification_method: string | null; min_cart_kurus: number | null; max_discount_kurus: number | null;
  discount_type: PublicDeal['discountType']; discount_value: number | null; conditions: string; status: PublicDeal['status']; version: number;
  is_demo: number; created_at: string; updated_at: string;
}

export function toPublicFact(r: FactRow): PublicFact {
  // Doğrulanmamış değer herkese açık katmana çıkmaz: yalnızca "doğrulanmadı" durumu görünür.
  const verified = r.status === 'verified';
  return {
    field: r.field,
    status: r.status,
    value: verified && r.value_json ? JSON.parse(r.value_json) : null,
    exceptions: verified ? JSON.parse(r.exceptions || '[]') : [],
    sourceUrl: verified ? r.source_url : null,
    checkedAt: verified ? r.checked_at : null,
    recheckDue: verified ? r.recheck_due : null,
  };
}

export function dealRuleInput(d: DealRow, storePublished: boolean): DealRuleInput {
  return {
    id: d.id, status: d.status, storePublished, kind: d.kind, code: d.code, startsAt: d.starts_at, endsAt: d.ends_at, openEnded: !!d.open_ended,
    reviewDue: d.review_due, minCartKurus: d.min_cart_kurus, maxDiscountKurus: d.max_discount_kurus, discountType: d.discount_type,
    discountValue: d.discount_value, conditions: parseConditions(d.conditions),
  };
}

export function parseConditions(s: string): DealConditions {
  const c = JSON.parse(s || '{}');
  return {
    newMembersOnly: c.newMembersOnly ?? null, bank: c.bank ?? null, appOnly: c.appOnly ?? null,
    brandsOrCategories: c.brandsOrCategories ?? null, sellerScope: c.sellerScope ?? null, stackable: c.stackable ?? null,
  };
}

export function toPublicDeal(d: DealRow, fb: { worked: number; failed: number; lastAt: string | null }): PublicDeal {
  return {
    id: d.id, slug: d.slug, storeId: d.store_id, kind: d.kind, code: d.kind === 'code' ? d.code : null,
    title: { tr: d.title_tr, en: d.title_en || d.title_tr }, terms: { tr: d.terms_tr, en: d.terms_en || d.terms_tr },
    sourceUrl: d.source_url, targetUrl: d.target_url, startsAt: d.starts_at, endsAt: d.ends_at, openEnded: !!d.open_ended, reviewDue: d.review_due,
    lastCheckedAt: d.last_checked_at, verificationMethod: d.verification_method, minCartKurus: d.min_cart_kurus, maxDiscountKurus: d.max_discount_kurus,
    currency: 'TRY', discountType: d.discount_type, discountValue: d.discount_value, conditions: parseConditions(d.conditions), status: d.status, feedback: fb,
  };
}

/** Katalog önbelleği: her yazma işleminde sürüm artar; okuma tarafı sürüm + saat dilimi (dakika) ile önbelleğe alır. */
const versions = new WeakMap<DB, number>();
const caches = new WeakMap<DB, { key: string; payload: Omit<CatalogPayload, 'serverNow'> }>();
export function bumpCatalog(db: DB) { versions.set(db, (versions.get(db) ?? 0) + 1); }

export function loadCatalog(db: DB, nowIso: string, demo: boolean): CatalogPayload {
  const key = `${versions.get(db) ?? 0}:${demo}:${nowIso.slice(0, 16)}`; // dakika çözünürlüğü: süresi dolan kampanya en geç 1 dk içinde düşer
  const cache = caches.get(db);
  if (cache?.key === key) return { ...cache.payload, serverNow: nowIso };

  const categories: PublicCategory[] = all<any>(db, "SELECT id, name_tr, name_en, keywords FROM categories WHERE status = 'published' ORDER BY sort, name_tr")
    .map((c) => ({ id: c.id, name: { tr: c.name_tr, en: c.name_en }, keywords: c.keywords }));
  const catSet = new Set(categories.map((c) => c.id));

  const storeRows = all<StoreRow>(db, "SELECT * FROM stores WHERE status = 'published' ORDER BY name COLLATE NOCASE");
  const ids = new Set(storeRows.map((s) => s.id));
  const catsByStore = new Map<string, string[]>();
  for (const r of all<{ store_id: string; category_id: string }>(db, 'SELECT store_id, category_id FROM store_categories ORDER BY is_primary DESC')) {
    if (!ids.has(r.store_id) || !catSet.has(r.category_id)) continue;
    (catsByStore.get(r.store_id) ?? catsByStore.set(r.store_id, []).get(r.store_id)!).push(r.category_id);
  }
  const factsByStore = new Map<string, Partial<Record<FactField, PublicFact>>>();
  for (const f of all<FactRow>(db, 'SELECT * FROM store_facts WHERE superseded_at IS NULL')) {
    if (!ids.has(f.store_id)) continue;
    const m = factsByStore.get(f.store_id) ?? factsByStore.set(f.store_id, {}).get(f.store_id)!;
    m[f.field] = toPublicFact(f);
  }
  const ratings = new Map<string, { count: number; avg: number | null }>();
  for (const r of all<{ store_id: string; n: number; avg: number }>(db, "SELECT store_id, COUNT(*) n, AVG(rating) avg FROM reviews WHERE status = 'published' GROUP BY store_id")) {
    ratings.set(r.store_id, { count: r.n, avg: Math.round(r.avg * 10) / 10 });
  }
  const stores: PublicStore[] = storeRows.map((s) => ({
    id: s.id, name: s.name, domain: s.official_domain, url: s.url, searchUrl: s.search_template, brandColor: s.brand_color,
    desc: { tr: s.desc_tr, en: s.desc_en || s.desc_tr }, tags: JSON.parse(s.tags), categories: catsByStore.get(s.id) ?? [],
    featured: s.featured as PublicStore['featured'], facts: factsByStore.get(s.id) ?? {}, rating: ratings.get(s.id) ?? { count: 0, avg: null }, updatedAt: s.updated_at,
  }));

  const fb = new Map<string, { worked: number; failed: number; lastAt: string | null }>();
  for (const v of all<{ deal_id: string; w: number; f: number; last: string }>(db, 'SELECT deal_id, SUM(worked) w, SUM(1 - worked) f, MAX(updated_at) last FROM deal_votes GROUP BY deal_id')) {
    fb.set(v.deal_id, { worked: v.w, failed: v.f, lastAt: v.last });
  }
  const deals: PublicDeal[] = all<DealRow>(db, "SELECT * FROM deals WHERE status IN ('published','scheduled') ORDER BY ends_at IS NULL, ends_at")
    .filter((d) => dealAvailability(dealRuleInput(d, ids.has(d.store_id)), nowIso) === 'active')
    .map((d) => toPublicDeal(d, fb.get(d.id) ?? { worked: 0, failed: 0, lastAt: null }));

  const payload = { generatedAt: nowIso, demo, categories, stores, deals };
  caches.set(db, { key, payload });
  return { ...payload, serverNow: nowIso };
}

export function publishedStoreIds(db: DB): Set<string> {
  return new Set(all<{ id: string }>(db, "SELECT id FROM stores WHERE status = 'published'").map((r) => r.id));
}

export function storeIsPublished(db: DB, id: string): boolean {
  return !!get(db, "SELECT 1 FROM stores WHERE id = ? AND status = 'published'", id);
}

/** Yayında mağaza sayfası 404 mü 410 mu? Arşivlenmiş/duraklatılmış → 410, hiç yok → 404. */
export function storeGoneStatus(db: DB, id: string): 404 | 410 {
  const r = get<{ status: string }>(db, 'SELECT status FROM stores WHERE id = ?', id);
  return r && (r.status === 'archived' || r.status === 'paused') ? 410 : 404;
}
