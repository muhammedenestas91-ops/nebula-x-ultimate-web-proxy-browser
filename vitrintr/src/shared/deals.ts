// Kampanya/kupon kuralları: tek kaynak. Liste, filtre, detay, sayaç ve kopyalama bu fonksiyonları kullanır.
import { percentOf, type Kurus } from './money.ts';
import { istanbulDate, lastDayFromEndExclusive } from './time.ts';

export const DEAL_KINDS = ['code', 'auto_cart', 'free_shipping', 'general'] as const;
export type DealKind = (typeof DEAL_KINDS)[number];

export const DEAL_STATUSES = ['draft', 'review', 'scheduled', 'published', 'paused', 'expired', 'rejected'] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];

/** İzinli durum geçişleri. "scheduled/published" arasındaki fark zaman kuralından gelir. */
export const DEAL_TRANSITIONS: Record<DealStatus, DealStatus[]> = {
  draft: ['review', 'rejected'],
  review: ['draft', 'scheduled', 'published', 'rejected'],
  scheduled: ['published', 'paused', 'draft'],
  published: ['paused', 'expired', 'draft'],
  paused: ['published', 'draft', 'expired'],
  expired: ['draft'],
  rejected: ['draft'],
};

export function canTransition(from: DealStatus, to: DealStatus): boolean {
  return DEAL_TRANSITIONS[from]?.includes(to) ?? false;
}

export type DiscountType = 'percent' | 'fixed' | 'free_shipping' | 'other';

export interface DealConditions {
  newMembersOnly: boolean | null;
  bank: string | null; // ör. "X Bankası kartları"
  appOnly: boolean | null;
  brandsOrCategories: string | null;
  sellerScope: 'store_only' | 'all_sellers' | 'some_sellers' | null;
  stackable: boolean | null; // başka indirimle birleşir mi; null = bilinmiyor
}

export interface DealRuleInput {
  id: string;
  status: DealStatus;
  storePublished: boolean;
  kind: DealKind;
  code: string | null;
  startsAt: string | null;
  endsAt: string | null; // hariç
  openEnded: boolean;
  reviewDue: string | null;
  minCartKurus: Kurus | null;
  maxDiscountKurus: Kurus | null;
  discountType: DiscountType;
  discountValue: number | null; // percent → baz puan; fixed → kuruş
  conditions: DealConditions;
}

export type DealAvailability = 'active' | 'not_started' | 'expired' | 'needs_review' | 'unpublished' | 'store_inactive' | 'no_dates';

/**
 * Bir kampanyanın şu an kullanıcıya "geçerli" diye gösterilip gösterilemeyeceği.
 * Tarihsiz kampanya otomatik geçerli sayılmaz; açık uçlu kampanya yeniden inceleme tarihine bağlıdır.
 */
export function dealAvailability(d: DealRuleInput, nowIso: string): DealAvailability {
  if (!d.storePublished) return 'store_inactive';
  if (d.status !== 'published' && d.status !== 'scheduled') return 'unpublished';
  if (d.startsAt && nowIso < d.startsAt) return 'not_started';
  if (d.endsAt) return nowIso < d.endsAt ? 'active' : 'expired';
  if (d.openEnded) {
    if (!d.reviewDue) return 'needs_review';
    return nowIso < d.reviewDue ? 'active' : 'needs_review';
  }
  return 'no_dates';
}

export function isDealActive(d: DealRuleInput, nowIso: string): boolean {
  return dealAvailability(d, nowIso) === 'active';
}

/** "Bugün bitiyor": bitiş anı İstanbul takviminde bugüne düşüyorsa. */
export function endsTodayIstanbul(d: Pick<DealRuleInput, 'endsAt'>, nowIso: string): boolean {
  if (!d.endsAt) return false;
  if (nowIso >= d.endsAt) return false;
  return lastDayFromEndExclusive(d.endsAt) === istanbulDate(new Date(nowIso));
}

/** Kodu yalnızca "code" türünde ve kod varsa kopyalanabilir. Kod kaynaktaki harfleriyle korunur. */
export function copyableCode(d: Pick<DealRuleInput, 'kind' | 'code'>): string | null {
  if (d.kind !== 'code') return null;
  const c = (d.code ?? '').trim();
  return c ? c : null;
}

export type CartEstimate =
  | { state: 'eligible'; savingKurus: Kurus; subtotalKurus: Kurus; capped: boolean; certain: boolean; notes: string[] }
  | { state: 'below_minimum'; missingKurus: Kurus }
  | { state: 'unknown'; reason: string };

/**
 * Sepet tahmini. Kargo hariç ara toplam döner.
 * - Alt limit sağlanmazsa uygun değildir (999,99 TL < 1.000 TL).
 * - İndirim değeri/türü bilinmiyorsa "unknown" döner; kesin kazanç gösterilmez.
 * - Ek koşullar (banka, yeni üye, uygulama, kategori) varsa sonuç "certain:false" olur.
 */
export function estimateCart(d: DealRuleInput, cartKurus: Kurus): CartEstimate {
  if (d.minCartKurus != null && cartKurus < d.minCartKurus) {
    return { state: 'below_minimum', missingKurus: d.minCartKurus - cartKurus };
  }
  let saving: Kurus;
  if (d.discountType === 'percent' && d.discountValue != null) {
    saving = percentOf(cartKurus, d.discountValue);
  } else if (d.discountType === 'fixed' && d.discountValue != null) {
    saving = Math.min(d.discountValue, cartKurus);
  } else {
    return { state: 'unknown', reason: d.discountType === 'free_shipping' ? 'free_shipping_amount_unknown' : 'discount_unknown' };
  }
  let capped = false;
  if (d.maxDiscountKurus != null && saving > d.maxDiscountKurus) {
    saving = d.maxDiscountKurus;
    capped = true;
  }
  const notes: string[] = [];
  const c = d.conditions;
  if (c.newMembersOnly) notes.push('new_members_only');
  if (c.bank) notes.push('bank');
  if (c.appOnly) notes.push('app_only');
  if (c.brandsOrCategories) notes.push('scope');
  if (c.sellerScope && c.sellerScope !== 'all_sellers') notes.push('seller_scope');
  if (d.minCartKurus == null) notes.push('min_unknown');
  return { state: 'eligible', savingKurus: saving, subtotalKurus: cartKurus - saving, capped, certain: notes.length === 0, notes };
}

/**
 * Aynı sepette birden fazla teklif: yalnızca hepsi açıkça "birleşebilir" ise toplanır.
 * Aksi halde en yüksek tek teklif önerilir.
 */
export function bestCombination(estimates: { dealId: string; stackable: boolean | null; est: CartEstimate }[]):
  { dealIds: string[]; savingKurus: Kurus; combined: boolean } | null {
  const ok = estimates.filter((e) => e.est.state === 'eligible') as { dealId: string; stackable: boolean | null; est: Extract<CartEstimate, { state: 'eligible' }> }[];
  if (!ok.length) return null;
  const allStack = ok.length > 1 && ok.every((e) => e.stackable === true);
  if (allStack) {
    return { dealIds: ok.map((e) => e.dealId), savingKurus: ok.reduce((a, e) => a + e.est.savingKurus, 0), combined: true };
  }
  const best = ok.reduce((a, b) => (b.est.savingKurus > a.est.savingKurus ? b : a));
  return { dealIds: [best.dealId], savingKurus: best.est.savingKurus, combined: false };
}

/** Kullanıcı geri bildirimi özeti. Düşük örneklemde yüzde verilmez. */
export const FEEDBACK_MIN_SAMPLE = 10;
export function feedbackSummary(worked: number, failed: number): { total: number; ratio: number | null } {
  const total = worked + failed;
  return { total, ratio: total >= FEEDBACK_MIN_SAMPLE ? worked / total : null };
}

/** Sık olumsuz bildirim → editör kuyruğu eşiği. */
export function needsAttention(worked: number, failed: number): boolean {
  return failed >= 3 && failed > worked;
}
