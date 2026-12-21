import type { Deal, ShippingValue } from './types.ts';

export type Verdict = 'eligible' | 'below_min' | 'uncertain' | 'no_amount';
export interface BasketLine {
  dealId: string; verdict: Verdict;
  /** Yalnızca verdict "eligible" iken doludur. */
  saving: number; subtotal: number;
  missing: number;
  /** Kullanıcının sağladığını kendisinin bilmesi gereken koşullar. */
  conditions: ('new_member' | 'app_only' | 'bank' | 'membership' | 'scope' | 'exclusions')[];
  unknowns: ('min_basket' | 'cap' | 'discount' | 'new_member' | 'app_only')[];
}

const percentOf = (amount: number, bp: number) => Math.floor((amount * bp) / 10_000); // Kazanç aşağı yuvarlanır.

function rawSaving(d: Deal, amount: number): number {
  const s = d.discountKind === 'percent' ? percentOf(amount, d.discountValue ?? 0) : (d.discountValue ?? 0);
  return Math.min(s, amount, d.capState === 'amount' ? (d.cap ?? 0) : Infinity);
}

export function basketLine(d: Deal, amount: number): BasketLine {
  const line: BasketLine = { dealId: d.id, verdict: 'eligible', saving: 0, subtotal: amount, missing: 0, conditions: [], unknowns: [] };
  if (d.newMember === 'yes') line.conditions.push('new_member');
  if (d.appOnly === 'yes') line.conditions.push('app_only');
  if (d.bank) line.conditions.push('bank');
  if (d.membership) line.conditions.push('membership');
  if (d.scope.tr) line.conditions.push('scope');
  if (d.exclusions.tr) line.conditions.push('exclusions');
  if (d.minBasketState === 'unknown') line.unknowns.push('min_basket');
  if (d.newMember === 'unknown') line.unknowns.push('new_member');
  if (d.appOnly === 'unknown') line.unknowns.push('app_only');
  if (d.discountKind === 'unknown') line.unknowns.push('discount');
  if (d.discountKind === 'percent' && d.capState === 'unknown') line.unknowns.push('cap');

  if (d.minBasketState === 'amount' && amount < (d.minBasket ?? 0)) {
    return { ...line, verdict: 'below_min', missing: (d.minBasket ?? 0) - amount };
  }
  if (d.discountKind === 'none') return { ...line, verdict: 'no_amount' };
  if (line.unknowns.length) return { ...line, verdict: 'uncertain' };
  line.saving = rawSaving(d, amount);
  line.subtotal = amount - line.saving;
  return line;
}

export interface BasketResult {
  amount: number; lines: BasketLine[];
  /** En yüksek kazançlı tek kampanya veya yalnızca hepsi açıkça birleşebiliyorsa birleşim. */
  best: { dealIds: string[]; saving: number; subtotal: number; combined: boolean } | null;
  shipping: 'free' | 'below_threshold' | 'depends' | 'paid' | 'unknown';
}

export function basket(deals: Deal[], amount: number, shipping: ShippingValue | null): BasketResult {
  const lines = deals.map((d) => basketLine(d, amount));
  const ok = deals.filter((_, i) => lines[i]!.verdict === 'eligible' && lines[i]!.saving > 0);
  let best: BasketResult['best'] = null;
  for (const d of ok) {
    const l = lines.find((x) => x.dealId === d.id)!;
    if (!best || l.saving > best.saving) best = { dealIds: [d.id], saving: l.saving, subtotal: l.subtotal, combined: false };
  }
  const stack = ok.filter((d) => d.stackable === 'yes');
  if (stack.length > 1) {
    // Uygulama sırası bilinmediği için önce sabit, sonra yüzde indirim: en düşük (abartısız) kazancı verir.
    // Alt limit, indirim sonrası kalan tutarda da aranır; böylece sıraya göre bozulan birleşimler sayılmaz.
    const order = [...stack].sort((a, b) => Number(a.discountKind === 'percent') - Number(b.discountKind === 'percent'));
    let left = amount;
    const used: string[] = [];
    for (const d of order) {
      if (d.minBasketState === 'amount' && left < (d.minBasket ?? 0)) continue;
      left -= rawSaving(d, left);
      used.push(d.id);
    }
    if (used.length > 1 && amount - left > (best?.saving ?? 0)) best = { dealIds: used, saving: amount - left, subtotal: left, combined: true };
  }
  return { amount, lines, best, shipping: shippingVerdict(shipping, amount, best?.subtotal ?? amount) };
}

function shippingVerdict(v: ShippingValue | null, before: number, after: number): BasketResult['shipping'] {
  if (!v || v.kind === 'varies') return 'unknown';
  if (v.kind === 'free') return 'free';
  if (v.kind === 'paid') return 'paid';
  if (after >= v.amount) return 'free';
  if (before < v.amount) return 'below_threshold';
  return v.basis === 'before_discount' ? 'free' : v.basis === 'after_discount' ? 'below_threshold' : 'depends';
}
