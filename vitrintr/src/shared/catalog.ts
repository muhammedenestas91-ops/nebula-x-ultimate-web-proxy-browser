// Herkese açık katalog tipleri + arama, filtre ve karşılaştırma mantığı (sunucu ve istemci ortak).
import { editDistance, fold, tokens } from './text.ts';
import { usable, type FactField, type PaymentCode, type PublicFact, comparableScore, factState } from './facts.ts';
import type { DealConditions, DealKind, DealStatus, DiscountType } from './deals.ts';

export interface PublicCategory {
  id: string;
  name: { tr: string; en: string };
  keywords: string;
}

export type FeaturedKind = 'none' | 'editor_pick' | 'sponsored';

export interface PublicStore {
  id: string;
  name: string;
  domain: string;
  url: string;
  searchUrl: string | null;
  brandColor: string | null;
  desc: { tr: string; en: string };
  tags: string[];
  categories: string[];
  featured: FeaturedKind;
  facts: Partial<Record<FactField, PublicFact>>;
  rating: { count: number; avg: number | null };
  updatedAt: string;
}

export interface PublicDeal {
  id: string;
  slug: string;
  storeId: string;
  kind: DealKind;
  code: string | null;
  title: { tr: string; en: string };
  terms: { tr: string; en: string };
  sourceUrl: string | null;
  targetUrl: string;
  startsAt: string | null;
  endsAt: string | null;
  openEnded: boolean;
  reviewDue: string | null;
  lastCheckedAt: string | null;
  verificationMethod: string | null;
  minCartKurus: number | null;
  maxDiscountKurus: number | null;
  currency: 'TRY';
  discountType: DiscountType;
  discountValue: number | null;
  conditions: DealConditions;
  status: DealStatus;
  feedback: { worked: number; failed: number; lastAt: string | null };
}

export interface CatalogPayload {
  generatedAt: string;
  serverNow: string;
  demo: boolean;
  categories: PublicCategory[];
  stores: PublicStore[];
  deals: PublicDeal[];
}

// ---------------- Arama ----------------

export type MatchTier = 'exact' | 'prefix' | 'word' | 'tag' | 'fuzzy';
export interface SearchHit { store: PublicStore; tier: MatchTier; score: number }

const TIER_SCORE: Record<MatchTier, number> = { exact: 1000, prefix: 800, word: 700, tag: 500, fuzzy: 300 };

interface Indexed { store: PublicStore; name: string; compact: string; nameTokens: string[]; domain: string; tagTokens: string[]; catTokens: string[] }

const indexCache = new WeakMap<PublicStore[], Indexed[]>();

/** Normalize edilmiş arama alanlarını bir kez üretir (her tuşta yeniden hesaplanmaz). */
export function buildIndex(stores: PublicStore[], categories: PublicCategory[]): Indexed[] {
  const cached = indexCache.get(stores);
  if (cached) return cached;
  const catMap = new Map(categories.map((c) => [c.id, c]));
  const idx = stores.map((s) => {
    const name = fold(s.name);
    const catText = s.categories.map((id) => { const c = catMap.get(id); return c ? `${c.name.tr} ${c.name.en} ${c.keywords}` : ''; }).join(' ');
    return {
      store: s,
      name,
      compact: name.replace(/[^a-z0-9]/g, ''),
      nameTokens: tokens(s.name),
      domain: fold(s.domain).replace(/^www\./, ''),
      tagTokens: tokens(s.tags.join(' ')),
      catTokens: tokens(catText),
    };
  });
  indexCache.set(stores, idx);
  return idx;
}

/**
 * Sıra: tam ad → ad başlangıcı → ad içindeki kelime başlangıcı / alan adı → etiket/kategori → yaklaşık eşleşme.
 * Kısa sorgularda (≤2 karakter) yalnızca başlangıç eşleşmesi; yaklaşık eşleşme yalnızca hiç güçlü sonuç yoksa.
 */
export function searchStores(stores: PublicStore[], categories: PublicCategory[], query: string): { hits: SearchHit[]; usedFuzzy: boolean } {
  const q = fold(query).trim();
  if (!q) return { hits: stores.map((store) => ({ store, tier: 'exact' as MatchTier, score: 0 })), usedFuzzy: false };
  const qCompact = q.replace(/[^a-z0-9]/g, '');
  const qTokens = tokens(query);
  const idx = buildIndex(stores, categories);
  const short = qCompact.length <= 2;
  const hits: SearchHit[] = [];
  for (const it of idx) {
    let tier: MatchTier | null = null;
    if (it.name === q || it.compact === qCompact) tier = 'exact';
    else if (it.name.startsWith(q) || it.compact.startsWith(qCompact)) tier = 'prefix';
    else if (short) tier = null;
    else if (it.nameTokens.some((t) => t.startsWith(qTokens[0] ?? q)) || it.domain.startsWith(qCompact)) tier = 'word';
    else if (qTokens.length && qTokens.every((qt) => it.tagTokens.some((t) => t.startsWith(qt)) || it.catTokens.some((t) => t.startsWith(qt)))) tier = 'tag';
    if (tier) hits.push({ store: it.store, tier, score: TIER_SCORE[tier] - it.name.length / 100 });
  }
  let usedFuzzy = false;
  if (!hits.length && !short) {
    const max = qCompact.length <= 5 ? 1 : 2;
    for (const it of idx) {
      const cands = [it.compact, ...it.nameTokens];
      let best = max + 1;
      for (const c of cands) best = Math.min(best, editDistance(qCompact, c, max));
      if (best <= max) { hits.push({ store: it.store, tier: 'fuzzy', score: TIER_SCORE.fuzzy - best * 50 }); continue; }
      // Etiket/kategori kelimelerinde tek harflik yazım hatası (ör. "kulaklk" → "kulaklik"); ad eşleşmesinden düşük puan
      if (qCompact.length >= 5 && it.tagTokens.concat(it.catTokens).some((t) => editDistance(qCompact, t, 1) <= 1)) {
        hits.push({ store: it.store, tier: 'fuzzy', score: TIER_SCORE.fuzzy - 120 });
      }
    }
    usedFuzzy = hits.length > 0;
  }
  hits.sort((a, b) => b.score - a.score || a.store.name.localeCompare(b.store.name, 'tr'));
  return { hits, usedFuzzy };
}

/** Sonuç yoksa yazım önerisi: en yakın mağaza adı. */
export function suggestSpelling(stores: PublicStore[], query: string): string | null {
  const q = fold(query).replace(/[^a-z0-9]/g, '');
  if (q.length < 3) return null;
  let best: { name: string; d: number } | null = null;
  for (const s of stores) {
    const d = editDistance(q, fold(s.name).replace(/[^a-z0-9]/g, ''), 3);
    if (d <= 3 && (!best || d < best.d)) best = { name: s.name, d };
  }
  return best?.name ?? null;
}

// ---------------- Filtreler ----------------

export interface StoreFilters {
  category?: string | null;
  payment?: PaymentCode[];
  minReturnDays?: number | null;
  freeShipping?: 'any' | 'always' | 'threshold_max' | null;
  freeShippingMaxKurus?: number | null;
  maxDeliveryDays?: number | null;
  sameDay?: boolean;
  favoritesOnly?: boolean;
  favoriteIds?: string[];
  /** Yalnızca şu an geçerli kampanyası olan mağazalar (dealStoreIds ile). */
  dealsOnly?: boolean;
  dealStoreIds?: string[];
}

export interface FilterResult { items: PublicStore[]; excludedUnknown: number }

/**
 * Yalnızca güncel doğrulanmış koşullar filtreye girer.
 * Bilinmeyen/eskimiş değer "uygun" sayılmaz; kaç mağazanın bu yüzden dışarıda kaldığı raporlanır.
 */
export function filterStores(stores: PublicStore[], f: StoreFilters, nowIso: string): FilterResult {
  let excludedUnknown = 0;
  const fav = new Set(f.favoriteIds ?? []);
  const withDeals = new Set(f.dealStoreIds ?? []);
  const items = stores.filter((s) => {
    if (f.category && !s.categories.includes(f.category)) return false;
    if (f.favoritesOnly && !fav.has(s.id)) return false;
    if (f.dealsOnly && !withDeals.has(s.id)) return false;
    let unknown = false;
    if (f.payment?.length) {
      const p = usable(s.facts.payment_methods as PublicFact<'payment_methods'>, nowIso);
      if (!p) unknown = true; else if (!f.payment.every((c) => p.codes.includes(c))) return false;
    }
    if (f.minReturnDays) {
      const r = usable(s.facts.returns as PublicFact<'returns'>, nowIso);
      if (!r) unknown = true; else if (r.days < f.minReturnDays) return false;
    }
    if (f.freeShipping && f.freeShipping !== 'any') {
      const sh = usable(s.facts.shipping as PublicFact<'shipping'>, nowIso);
      if (!sh) unknown = true;
      else if (f.freeShipping === 'always' && sh.mode !== 'free_always') return false;
      else if (f.freeShipping === 'threshold_max') {
        const ok = sh.mode === 'free_always' || (sh.mode === 'free_over' && sh.thresholdKurus <= (f.freeShippingMaxKurus ?? 0));
        if (!ok) return false;
      }
    }
    if (f.maxDeliveryDays || f.sameDay) {
      const d = usable(s.facts.delivery as PublicFact<'delivery'>, nowIso);
      if (!d) unknown = true;
      else {
        if (f.sameDay && !d.sameDay) return false;
        if (f.maxDeliveryDays && d.maxDays > f.maxDeliveryDays) return false;
      }
    }
    if (unknown) { excludedUnknown++; return false; }
    return true;
  });
  return { items, excludedUnknown };
}

// ---------------- Karşılaştırma ----------------

export const COMPARE_MIN = 2;
export const COMPARE_MAX = 4;
export const COMPARE_FIELDS: FactField[] = ['shipping', 'delivery', 'returns', 'installments', 'payment_methods'];

export interface CompareCell { storeId: string; state: ReturnType<typeof factState>; best: boolean }

/**
 * Her satır için hücre durumu ve "en iyi" işareti.
 * En iyi yalnızca: tüm mağazalar o satırda güncel doğrulanmış ve aynı birimde kıyaslanabilirse.
 */
export function compareRows(stores: PublicStore[], nowIso: string): Record<FactField, { cells: CompareCell[]; allSame: boolean }> {
  const out = {} as Record<FactField, { cells: CompareCell[]; allSame: boolean }>;
  for (const field of COMPARE_FIELDS) {
    const states = stores.map((s) => factState(s.facts[field], nowIso));
    const scores = stores.map((s, i) => (states[i] === 'verified' ? comparableScore(field, s.facts[field]!.value) : null));
    const comparable = scores.every((x) => x != null) && new Set(scores.map((x) => x!.key)).size === 1;
    let bestScore: number | null = null;
    if (comparable) {
      const vals = scores.map((x) => x!.score);
      const max = Math.max(...vals);
      if (vals.some((v) => v !== max)) bestScore = max;
    }
    const serial = stores.map((s, i) => (states[i] === 'verified' || states[i] === 'stale' ? JSON.stringify(s.facts[field]!.value) : `?${states[i]}`));
    out[field] = {
      cells: stores.map((s, i) => ({ storeId: s.id, state: states[i], best: bestScore != null && scores[i]!.score === bestScore })),
      allSame: new Set(serial).size === 1,
    };
  }
  return out;
}

/** Paylaşım bağlantısı: sadece yayında olan mağaza kimlikleri, en fazla 4, tekrarsız. */
export function sanitizeCompareIds(ids: string[], publicIds: Set<string>): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const clean = String(id).toLowerCase().replace(/[^a-z0-9-]/g, '');
    if (clean && publicIds.has(clean) && !out.includes(clean)) out.push(clean);
    if (out.length >= COMPARE_MAX) break;
  }
  return out;
}
