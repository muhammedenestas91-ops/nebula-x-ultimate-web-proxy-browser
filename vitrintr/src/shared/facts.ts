// Mağaza koşulları ("fact") – her alan ayrı doğrulanır, ayrı kaynağı ve kontrol tarihi vardır.
import { formatKurus, type Kurus } from './money.ts';
import type { Lang } from './i18n.ts';

export const FACT_FIELDS = ['official_url', 'shipping', 'delivery', 'returns', 'installments', 'payment_methods'] as const;
export type FactField = (typeof FACT_FIELDS)[number];

export const PAYMENT_CODES = ['card', 'troy', 'cod', 'wallet', 'bank_transfer'] as const;
export type PaymentCode = (typeof PAYMENT_CODES)[number];

export type ShippingValue =
  | { mode: 'free_always' }
  | { mode: 'free_over'; thresholdKurus: Kurus; basis: 'before_discount' | 'after_discount' | 'unknown' }
  | { mode: 'paid'; feeKurus: Kurus | null }
  | { mode: 'varies' };

export type DeliveryValue = { minDays: number; maxDays: number; unit: 'business' | 'calendar'; sameDay: boolean };
export type ReturnsValue = { days: number; unit: 'business' | 'calendar' };
export type InstallmentsValue = { maxCount: number };
export type PaymentValue = { codes: PaymentCode[] };
export type OfficialUrlValue = { url: string };

export type FactValueMap = {
  official_url: OfficialUrlValue;
  shipping: ShippingValue;
  delivery: DeliveryValue;
  returns: ReturnsValue;
  installments: InstallmentsValue;
  payment_methods: PaymentValue;
};

export type ExceptionType = 'category' | 'bank' | 'membership' | 'city' | 'marketplace_seller' | 'other';
export type FactException = { type: ExceptionType; tr: string; en: string };

export type FactStatus = 'unverified' | 'verified' | 'rejected';

/** Herkese açık katmana çıkan koşul kaydı. */
export interface PublicFact<F extends FactField = FactField> {
  field: F;
  status: FactStatus;
  value: FactValueMap[F] | null;
  exceptions: FactException[];
  sourceUrl: string | null;
  checkedAt: string | null;
  recheckDue: string | null;
}

export type FactState = 'verified' | 'stale' | 'unverified' | 'unknown';

/** Bir koşulun karar vermede kullanılabilir olup olmadığı. Tarihi geçmiş = "stale" kesin bilgi değildir. */
export function factState(f: PublicFact | undefined | null, nowIso: string): FactState {
  if (!f || f.value == null) return 'unknown';
  if (f.status !== 'verified') return 'unverified';
  if (f.recheckDue && f.recheckDue <= nowIso) return 'stale';
  return 'verified';
}

/** Filtre ve "en iyi" vurgusunda sadece güncel doğrulanmış değer kullanılır. */
export function usable<F extends FactField>(f: PublicFact<F> | undefined | null, nowIso: string): FactValueMap[F] | null {
  return factState(f, nowIso) === 'verified' ? (f!.value as FactValueMap[F]) : null;
}

const PAY_LABELS: Record<PaymentCode, { tr: string; en: string }> = {
  card: { tr: 'Kredi/Banka kartı', en: 'Credit/debit card' },
  troy: { tr: 'TROY', en: 'TROY' },
  cod: { tr: 'Kapıda ödeme', en: 'Cash on delivery' },
  wallet: { tr: 'Dijital cüzdan', en: 'Digital wallet' },
  bank_transfer: { tr: 'Havale/EFT', en: 'Bank transfer' },
};

export function paymentLabel(c: PaymentCode, lang: Lang): string {
  return PAY_LABELS[c]?.[lang] ?? c;
}

function dayUnit(unit: 'business' | 'calendar', n: number, lang: Lang): string {
  if (lang === 'tr') return unit === 'business' ? 'iş günü' : 'gün';
  const w = unit === 'business' ? 'business day' : 'day';
  return n === 1 ? w : `${w}s`;
}

/** Değeri insan diline çevirir. Değer yoksa null (çağıran "Bilinmiyor" yazar). */
export function formatFactValue(field: FactField, v: unknown, lang: Lang): string | null {
  if (v == null) return null;
  switch (field) {
    case 'official_url':
      try { return new URL((v as OfficialUrlValue).url).hostname.replace(/^www\./, ''); } catch { return null; }
    case 'shipping': {
      const s = v as ShippingValue;
      if (s.mode === 'free_always') return lang === 'tr' ? 'Koşulsuz ücretsiz' : 'Always free';
      if (s.mode === 'free_over') {
        const amt = formatKurus(s.thresholdKurus, lang);
        const basis = s.basis === 'before_discount' ? (lang === 'tr' ? ' (indirim öncesi tutar)' : ' (before discounts)')
          : s.basis === 'after_discount' ? (lang === 'tr' ? ' (indirim sonrası tutar)' : ' (after discounts)') : '';
        return lang === 'tr' ? `${amt} üzeri ücretsiz${basis}` : `Free over ${amt}${basis}`;
      }
      if (s.mode === 'paid') return s.feeKurus != null ? (lang === 'tr' ? `Ücretli (${formatKurus(s.feeKurus, lang)})` : `Paid (${formatKurus(s.feeKurus, lang)})`) : (lang === 'tr' ? 'Ücretli' : 'Paid');
      return lang === 'tr' ? 'Satıcıya göre değişir' : 'Varies by seller';
    }
    case 'delivery': {
      const d = v as DeliveryValue;
      const range = d.minDays === d.maxDays ? `${d.maxDays}` : `${d.minDays}–${d.maxDays}`;
      const base = `${range} ${dayUnit(d.unit, d.maxDays, lang)}`;
      return d.sameDay ? (lang === 'tr' ? `Aynı gün seçeneği; genelde ${base}` : `Same-day option; usually ${base}`) : base;
    }
    case 'returns': {
      const r = v as ReturnsValue;
      return `${r.days} ${dayUnit(r.unit, r.days, lang)}`;
    }
    case 'installments': {
      const i = v as InstallmentsValue;
      if (i.maxCount <= 1) return lang === 'tr' ? 'Tek çekim' : 'Single payment';
      return lang === 'tr' ? `En fazla ${i.maxCount} taksit` : `Up to ${i.maxCount} instalments`;
    }
    case 'payment_methods': {
      const p = v as PaymentValue;
      return p.codes.map((c) => paymentLabel(c, lang)).join(', ');
    }
  }
}

export const FACT_LABELS: Record<FactField, { tr: string; en: string }> = {
  official_url: { tr: 'Resmî adres', en: 'Official address' },
  shipping: { tr: 'Kargo', en: 'Shipping' },
  delivery: { tr: 'Teslimat süresi', en: 'Delivery time' },
  returns: { tr: 'İade süresi', en: 'Return window' },
  installments: { tr: 'Taksit', en: 'Instalments' },
  payment_methods: { tr: 'Ödeme yöntemleri', en: 'Payment methods' },
};

export const EXCEPTION_LABELS: Record<ExceptionType, { tr: string; en: string }> = {
  category: { tr: 'Kategori istisnası', en: 'Category exception' },
  bank: { tr: 'Banka koşulu', en: 'Bank condition' },
  membership: { tr: 'Üyelik koşulu', en: 'Membership condition' },
  city: { tr: 'Şehir/bölge', en: 'City/region' },
  marketplace_seller: { tr: 'Pazaryeri satıcısı', en: 'Marketplace seller' },
  other: { tr: 'Diğer', en: 'Other' },
};

/**
 * "Daha iyi" karşılaştırması: yalnızca aynı birimde, güncel doğrulanmış değerler arasında.
 * Döndürülen sayı büyükse daha iyi; kıyaslanamıyorsa null.
 */
export function comparableScore(field: FactField, v: unknown): { key: string; score: number } | null {
  if (v == null) return null;
  switch (field) {
    case 'shipping': {
      const s = v as ShippingValue;
      if (s.mode === 'free_always') return { key: 'shipping', score: Number.MAX_SAFE_INTEGER };
      if (s.mode === 'free_over') return { key: 'shipping', score: -s.thresholdKurus };
      return null; // ücretli/değişken: eşikle kıyaslanamaz
    }
    case 'delivery': {
      const d = v as DeliveryValue;
      return { key: `delivery:${d.unit}`, score: -d.maxDays };
    }
    case 'returns': {
      const r = v as ReturnsValue;
      return { key: `returns:${r.unit}`, score: r.days };
    }
    case 'installments':
      return { key: 'installments', score: (v as InstallmentsValue).maxCount };
    default:
      return null;
  }
}
