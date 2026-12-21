import type { Store, Term, TermField, Lang, DeliveryValue, ShippingValue, PaymentCode, Terms } from './types.ts';
import { formatTry } from './money.ts';

export type Freshness = 'fresh' | 'stale' | 'unknown';
export function freshness(term: Term | undefined, now: number): Freshness {
  return !term ? 'unknown' : now >= term.recheckAt ? 'stale' : 'fresh';
}
/** Filtre, sıralama ve "en iyi" kararlarında yalnızca süresi geçmemiş bilgi kullanılır. */
export function freshValue<F extends TermField>(store: Pick<Store, 'terms'>, field: F, now: number): Term<F>['value'] | null {
  const t = store.terms[field] as Term<F> | undefined;
  return t && now < t.recheckAt ? t.value : null;
}

export interface StoreFilters {
  payments: PaymentCode[]; minReturns: number | null; delivery: 'same-day' | 'fast' | null;
  shipping: 'free' | 'lte500' | null; minRating: number | null;
}
/** true: sağlıyor, false: sağlamıyor, null: bilgi doğrulanmamış. */
export function filterChecks(store: Pick<Store, 'terms'>, f: StoreFilters, now: number): (boolean | null)[] {
  const out: (boolean | null)[] = [];
  if (f.payments.length) {
    const v = freshValue(store, 'payments', now);
    for (const p of f.payments) out.push(v?.accepted.includes(p) ? true : v?.notAccepted.includes(p) ? false : null);
  }
  if (f.minReturns != null) { const v = freshValue(store, 'returns', now); out.push(v ? v.days >= f.minReturns : null); }
  if (f.delivery) {
    const v = freshValue(store, 'delivery', now);
    if (f.delivery === 'same-day') out.push(v && v.sameDay !== 'unknown' ? v.sameDay === 'yes' : null);
    else out.push(v ? (v.max != null ? v.max <= 2 : v.sameDay === 'yes' ? true : null) : null);
  }
  if (f.shipping) {
    const v = freshValue(store, 'shipping', now);
    if (!v || v.kind === 'varies') out.push(null);
    else out.push(v.kind === 'free' || (f.shipping === 'lte500' && v.kind === 'threshold' && v.amount <= 50_000));
  }
  return out;
}

const L = (lang: Lang, tr: string, en: string) => (lang === 'tr' ? tr : en);
export const PAYMENT_LABELS: Record<PaymentCode, { tr: string; en: string }> = {
  card: { tr: 'Kredi/banka kartı', en: 'Credit/debit card' }, troy: { tr: 'TROY', en: 'TROY' },
  cod: { tr: 'Kapıda ödeme', en: 'Cash on delivery' }, wallet: { tr: 'Dijital cüzdan', en: 'Digital wallet' }, bank: { tr: 'Havale/EFT', en: 'Bank transfer' },
};

export function deliveryText(v: DeliveryValue, lang: Lang): string {
  const unit = v.unit === 'business' ? L(lang, 'iş günü', 'business days') : v.unit === 'calendar' ? L(lang, 'gün', 'days') : L(lang, 'gün (iş günü mü belirtilmemiş)', 'days (business days not specified)');
  const one = lang === 'en' && v.max === 1 && (v.min == null || v.min === 1) ? unit.replace('days', 'day') : unit;
  const range = v.max == null ? '' : v.min != null && v.min !== v.max ? `${v.min}–${v.max} ${one}` : `${v.min == null ? L(lang, 'En çok ', 'Up to ') : ''}${v.max} ${one}`;
  const same = v.sameDay === 'yes' ? L(lang, 'Aynı gün seçeneği var', 'Same-day option') : '';
  return [range, same].filter(Boolean).join(' · ') || L(lang, 'Bilinmiyor', 'Unknown');
}
export function shippingText(v: ShippingValue, lang: Lang): string {
  switch (v.kind) {
    case 'free': return L(lang, 'Koşulsuz ücretsiz', 'Always free');
    case 'threshold': return L(lang, `${formatTry(v.amount, lang)} ve üzeri ücretsiz`, `Free from ${formatTry(v.amount, lang)}`);
    case 'paid': return L(lang, 'Ücretli', 'Paid');
    case 'varies': return L(lang, 'Satıcıya göre değişir', 'Varies by seller');
  }
}
export function termText(terms: Terms, field: TermField, lang: Lang): string {
  const unknown = L(lang, 'Bilinmiyor', 'Unknown');
  switch (field) {
    case 'address': return terms.address ? L(lang, 'Resmî adres kontrol edildi', 'Official address checked') : unknown;
    case 'delivery': return terms.delivery ? deliveryText(terms.delivery.value, lang) : unknown;
    case 'shipping': return terms.shipping ? shippingText(terms.shipping.value, lang) : unknown;
    case 'returns': return terms.returns ? L(lang, `${terms.returns.value.days} gün`, `${terms.returns.value.days} days`) : unknown;
    case 'installments': return !terms.installments ? unknown : terms.installments.value.max <= 1 ? L(lang, 'Taksit yok', 'No installments') : L(lang, `En çok ${terms.installments.value.max} taksit`, `Up to ${terms.installments.value.max} installments`);
    case 'payments': return terms.payments?.value.accepted.length ? terms.payments.value.accepted.map((p) => PAYMENT_LABELS[p][lang]).join(', ') : unknown;
  }
}

/** Karşılaştırmada en iyi değer: en az iki güncel, aynı ölçekte ve birbirinden farklı değer gerekir. */
export function bestStores(stores: Store[], field: TermField, now: number): Set<string> {
  const score = (s: Store): number | null => {
    if (field === 'returns') return freshValue(s, 'returns', now)?.days ?? null;
    if (field === 'installments') return freshValue(s, 'installments', now)?.max ?? null;
    if (field === 'shipping') { const v = freshValue(s, 'shipping', now); return !v ? null : v.kind === 'free' ? 0 : v.kind === 'threshold' ? -v.amount : null; }
    if (field === 'delivery') { const v = freshValue(s, 'delivery', now); return v?.max != null && v.unit !== 'unknown' ? -v.max : null; }
    return null;
  };
  if (field === 'delivery' && new Set(stores.map((s) => freshValue(s, 'delivery', now)?.unit).filter((u) => u && u !== 'unknown')).size > 1) return new Set();
  // İstisna notu olan bir değer diğerleriyle bire bir kıyaslanamaz.
  const rows = stores.map((s) => [s.id, s.terms[field]?.note.tr ? null : score(s)] as const).filter((r): r is readonly [string, number] => r[1] != null);
  if (rows.length < 2) return new Set();
  const max = Math.max(...rows.map((r) => r[1]));
  if (rows.every((r) => r[1] === max)) return new Set();
  return new Set(rows.filter((r) => r[1] === max).map((r) => r[0]));
}
