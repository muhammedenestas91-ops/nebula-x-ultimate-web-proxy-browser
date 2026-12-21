// Yayındaki kataloğun bellek görünümü. Tek süreç çalışır; her yazma işlemi invalidate() çağırır.
import type { Db, Row } from './db.ts';
import type { Category, Deal, Rating, Store, StoreStatus, Term, TermField, Terms, VoteSummary } from '../shared/types.ts';
import { makeDoc, search, type SearchDoc } from '../shared/search.ts';
import { filterChecks, type StoreFilters } from '../shared/terms.ts';
import { dealPhase, isLive, endsToday, RECENT_VOTE_WINDOW } from '../shared/deals.ts';
import { bareHost } from '../shared/urls.ts';

export const toCategory = (r: Row): Category => ({ id: r.id, slug: r.slug, name: { tr: r.name_tr, en: r.name_en }, keywords: r.keywords, visible: !!r.visible, sort: r.sort });
export const toDeal = (r: Row): Deal => ({
  id: r.id, slug: r.slug, storeId: r.store_id, type: r.type, title: { tr: r.title_tr, en: r.title_en }, summary: { tr: r.summary_tr, en: r.summary_en }, code: r.code,
  sourceUrl: r.source_url, targetUrl: r.target_url, startsAt: r.starts_at, endsAt: r.ends_at, openEnded: !!r.open_ended, reviewAt: r.review_at,
  checkedAt: r.checked_at, checkedBy: r.checked_by, method: r.method, currency: 'TRY', discountKind: r.discount_kind, discountValue: r.discount_value,
  minBasketState: r.min_basket_state, minBasket: r.min_basket, capState: r.cap_state, cap: r.cap, stackable: r.stackable, newMember: r.new_member, appOnly: r.app_only,
  bank: r.bank, membership: r.membership, scope: { tr: r.scope_tr, en: r.scope_en }, exclusions: { tr: r.exclusions_tr, en: r.exclusions_en },
  status: r.status, version: r.version, updatedAt: r.updated_at,
});
const EMPTY_RATING: Rating = { count: 0, average: null, dist: [0, 0, 0, 0, 0] };

export interface StoreQuery { q: string; category: string | null; filters: StoreFilters; hasDeal: boolean; sort: 'relevance' | 'az' | 'rating' | 'returns'; ids?: string[] | null }
export interface StoreListing { stores: Store[]; fuzzy: boolean; unknownExcluded: number }
export interface DealQuery { storeId: string | null; category: string | null; kind: 'code' | 'nocode' | null; today: boolean; favs: string[] | null }

interface Snapshot {
  categories: Category[]; stores: Map<string, Store>; published: Store[]; deals: Deal[]; dealsByStore: Map<string, Deal[]>;
  docs: Map<string, SearchDoc>; ratings: Map<string, Rating>; votes: Map<string, VoteSummary>;
}

export class Catalog {
  #db: Db; #snap: Snapshot | null = null; #now: () => number;
  constructor(db: Db, now: () => number) { this.#db = db; this.#now = now; }
  invalidate() { this.#snap = null; }
  get now() { return this.#now(); }

  get data(): Snapshot { return (this.#snap ??= this.#load()); }
  #load(): Snapshot {
    const db = this.#db;
    const categories = db.all('SELECT * FROM category ORDER BY sort, name_tr').map(toCategory);
    const cats = new Map<string, string[]>(), terms = new Map<string, Terms>();
    for (const r of db.all('SELECT * FROM store_category ORDER BY store_id, sort')) (cats.get(r.store_id) ?? cats.set(r.store_id, []).get(r.store_id)!).push(r.category_id);
    for (const r of db.all('SELECT * FROM store_term')) {
      const t = terms.get(r.store_id) ?? terms.set(r.store_id, {}).get(r.store_id)!;
      (t as Record<string, Term>)[r.field as TermField] = { value: JSON.parse(r.value), sourceUrl: r.source_url, checkedAt: r.checked_at, checkedBy: r.checked_by, recheckAt: r.recheck_at, note: { tr: r.note_tr, en: r.note_en } };
    }
    const stores = new Map<string, Store>();
    for (const r of db.all('SELECT * FROM store ORDER BY name COLLATE NOCASE')) {
      stores.set(r.id, {
        id: r.id, slug: r.slug, name: r.name, url: r.url, domain: bareHost(new URL(r.url).hostname), searchUrl: r.search_url, categories: cats.get(r.id) ?? [],
        desc: { tr: r.desc_tr, en: r.desc_en }, tags: JSON.parse(r.tags), brandColor: r.brand_color, placement: r.placement, terms: terms.get(r.id) ?? {},
        status: r.status, version: r.version, updatedAt: r.updated_at,
      });
    }
    const published = [...stores.values()].filter((s) => s.status === 'published');
    const byCat = new Map(categories.map((c) => [c.id, c]));
    const docs = new Map(published.map((s) => [s.id, makeDoc(s.id, s.name, s.domain, [...s.tags, ...s.categories.flatMap((c) => { const k = byCat.get(c); return k ? [k.name.tr, k.name.en, k.keywords] : []; })])]));
    const ratings = new Map<string, Rating>();
    for (const r of db.all("SELECT store_id, rating, count(*) n FROM review WHERE status = 'published' GROUP BY store_id, rating")) {
      const x = ratings.get(r.store_id) ?? ratings.set(r.store_id, { count: 0, average: null, dist: [0, 0, 0, 0, 0] }).get(r.store_id)!;
      x.count += r.n; x.dist[(r.rating as number) - 1]! += r.n;
    }
    for (const x of ratings.values()) x.average = Math.round((x.dist.reduce((a, n, i) => a + n * (i + 1), 0) * 10) / x.count) / 10;
    const deals = db.all('SELECT * FROM deal ORDER BY ends_at IS NULL, ends_at, id').map(toDeal);
    const votes = new Map<string, VoteSummary>();
    for (const r of db.all('SELECT deal_id, sum(worked) w, sum(1 - worked) f, max(at) at FROM deal_vote GROUP BY deal_id')) votes.set(r.deal_id, { worked: r.w, failed: r.f, lastAt: r.at });
    return { categories, stores, published, deals, dealsByStore: Map.groupBy(deals, (d) => d.storeId), docs, ratings, votes };
  }

  store(id: string) { return this.data.stores.get(id); }
  bySlug(slug: string) { for (const s of this.data.stores.values()) if (s.slug === slug) return s; return undefined; }
  category(slug: string) { return this.data.categories.find((c) => c.slug === slug && c.visible); }
  get visibleCategories() { return this.data.categories.filter((c) => c.visible); }
  rating(id: string): Rating { return this.data.ratings.get(id) ?? EMPTY_RATING; }
  votes(id: string): VoteSummary { return this.data.votes.get(id) ?? { worked: 0, failed: 0, lastAt: null }; }
  recentVotes(id: string) { return this.#db.get('SELECT coalesce(sum(worked),0) worked, coalesce(sum(1-worked),0) failed FROM deal_vote WHERE deal_id = ? AND at > ?', id, this.now - RECENT_VOTE_WINDOW) as { worked: number; failed: number }; }
  storeStatus(id: string): StoreStatus | undefined { return this.data.stores.get(id)?.status; }
  phase(d: Deal) { return dealPhase(d, this.storeStatus(d.storeId), this.now); }
  liveDeals(storeId?: string): Deal[] {
    const now = this.now;
    return (storeId ? (this.data.dealsByStore.get(storeId) ?? []) : this.data.deals).filter((d) => isLive(d, this.storeStatus(d.storeId), now));
  }

  listDeals(q: DealQuery): Deal[] {
    const now = this.now, favs = q.favs && new Set(q.favs);
    return this.liveDeals(q.storeId ?? undefined).filter((d) =>
      (!q.category || this.store(d.storeId)!.categories.includes(q.category)) && (!q.kind || (q.kind === 'code') === Boolean(d.code)) &&
      (!q.today || endsToday(d, now)) && (!favs || favs.has(d.storeId)));
  }

  listStores(q: StoreQuery): StoreListing {
    const now = this.now;
    let list = this.data.published, fuzzy = false, scores: Map<string, number> | null = null;
    if (q.ids) { const m = new Set(q.ids); list = list.filter((s) => m.has(s.id)); }
    if (q.category) list = list.filter((s) => s.categories.includes(q.category!));
    if (q.q.trim()) {
      const r = search(list.map((s) => this.data.docs.get(s.id)!), q.q);
      scores = r.scores; fuzzy = r.fuzzy;
      list = list.filter((s) => scores!.has(s.id));
    }
    let unknownExcluded = 0;
    list = list.filter((s) => {
      if (q.hasDeal && !this.liveDeals(s.id).length) return false;
      if (q.filters.minRating != null && (this.rating(s.id).average ?? 0) < q.filters.minRating) return false;
      const c = filterChecks(s, q.filters, now);
      if (c.includes(false)) return false;
      if (c.includes(null)) { unknownExcluded++; return false; }
      return true;
    });
    const az = (a: Store, b: Store) => a.name.localeCompare(b.name, 'tr');
    const ret = (s: Store) => (s.terms.returns && now < s.terms.returns.recheckAt ? s.terms.returns.value.days : -1);
    list = [...list].sort((a, b) => {
      if (q.sort === 'rating') return (this.rating(b.id).average ?? -1) - (this.rating(a.id).average ?? -1) || az(a, b);
      if (q.sort === 'returns') return ret(b) - ret(a) || az(a, b);
      if (q.sort === 'relevance' && scores) return scores.get(b.id)! - scores.get(a.id)! || az(a, b);
      return az(a, b); // Ödeme veya tıklama sıralamayı etkilemez.
    });
    return { stores: list, fuzzy, unknownExcluded };
  }
}
