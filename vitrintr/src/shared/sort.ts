import type { Rating, Store } from './types.ts';
import { TERM_FIELDS } from './types.ts';
import { freshValue } from './terms.ts';

export type StoreSort = 'relevance' | 'recommended' | 'az' | 'rating' | 'returns' | 'reviews';
/** Ödeme veya tıklama sıralamayı etkilemez. Önerilen: editör seçimi, geçerli fırsat, güncel kontrol edilmiş alan sayısı, ad. */
export function compareStores(sort: StoreSort, now: number, rating: (id: string) => Rating, scores: Map<string, number> | null, hasDeal: (id: string) => boolean) {
  type S = Pick<Store, 'id' | 'name' | 'terms' | 'placement'>;
  const az = (a: S, b: S) => a.name.localeCompare(b.name, 'tr');
  const memo = new Map<string, number>();
  const known = (s: S) => { let n = memo.get(s.id); if (n == null) memo.set(s.id, (n = TERM_FIELDS.filter((f) => freshValue(s, f, now) != null).length)); return n; };
  const pick = (s: S) => Number(s.placement === 'editor'), deal = new Map<string, number>(), days = (s: S) => freshValue(s, 'returns', now)?.days ?? -1;
  const live = (s: S) => { let n = deal.get(s.id); if (n == null) deal.set(s.id, (n = Number(hasDeal(s.id)))); return n; };
  return (a: S, b: S): number => {
    if (sort === 'rating') return (rating(b.id).average ?? -1) - (rating(a.id).average ?? -1) || rating(b.id).count - rating(a.id).count || az(a, b);
    if (sort === 'reviews') return rating(b.id).count - rating(a.id).count || az(a, b);
    if (sort === 'returns') return days(b) - days(a) || az(a, b);
    if (sort === 'relevance' && scores) return (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) || az(a, b);
    if (sort === 'recommended' || sort === 'relevance') return pick(b) - pick(a) || live(b) - live(a) || known(b) - known(a) || az(a, b);
    return az(a, b);
  };
}
