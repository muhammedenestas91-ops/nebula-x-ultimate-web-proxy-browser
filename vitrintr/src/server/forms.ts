// Yönetim form alanlarını şema nesnesine çevirir. Boş alan hiçbir zaman sıfır veya varsayılan sayılmaz.
import type { DealContent, StoreContent, TermField } from '../shared/types.ts';
import { PAYMENT_CODES, TERM_FIELDS } from '../shared/types.ts';
import { parseTry } from '../shared/money.ts';
import { DAY, dayStart, isDate, lastDayToEnd } from '../shared/time.ts';

export type Form = Record<string, string | string[] | undefined>;
export const one = (f: Form, k: string) => { const v = f[k]; return (Array.isArray(v) ? v[0] : v)?.trim() ?? ''; };
export const many = (f: Form, k: string) => { const v = f[k]; return v == null ? [] : Array.isArray(v) ? v : [v]; };
type Issue = { field: string; message: string };
const int = (s: string) => (/^\d{1,6}$/.test(s) ? Number(s) : null);
const bi = (f: Form, k: string) => ({ tr: one(f, `${k}.tr`), en: one(f, `${k}.en`) });

export function storeFromForm(f: Form, prev: StoreContent | null, actor: string, now: number): { value: StoreContent; issues: Issue[] } {
  const issues: Issue[] = [], terms: Record<string, unknown> = {};
  const num = (k: string, required: boolean) => { const s = one(f, k), n = int(s); if ((s && n == null) || (!s && required)) issues.push({ field: k, message: 'Tam sayı girin.' }); return n; };
  for (const field of TERM_FIELDS) {
    if (!one(f, `${field}.on`)) continue;
    let value: unknown;
    if (field === 'address') value = { official: true };
    else if (field === 'delivery') value = { min: num('delivery.min', false), max: num('delivery.max', false), unit: one(f, 'delivery.unit'), sameDay: one(f, 'delivery.sameDay') };
    else if (field === 'returns') value = { days: num('returns.days', true) ?? 0 };
    else if (field === 'installments') value = { max: num('installments.max', true) ?? 1 };
    else if (field === 'payments') value = { accepted: PAYMENT_CODES.filter((p) => one(f, `payments.${p}`) === 'yes'), notAccepted: PAYMENT_CODES.filter((p) => one(f, `payments.${p}`) === 'no') };
    else {
      const kind = one(f, 'shipping.kind');
      if (kind !== 'threshold') value = { kind };
      else {
        const amount = parseTry(one(f, 'shipping.amount'));
        if (!amount) issues.push({ field: 'shipping.amount', message: 'Limit tutarını girin. Koşulsuz ücretsizse türü değiştirin.' });
        value = { kind, amount: amount || 1, basis: one(f, 'shipping.basis') };
      }
    }
    const before = prev?.terms[field as TermField], sourceUrl = one(f, `${field}.source`), note = bi(f, `${field}.note`);
    const same = before && JSON.stringify([before.value, before.sourceUrl, before.note]) === JSON.stringify([value, sourceUrl, note]);
    const checked = Boolean(one(f, `${field}.checked`)), days = [30, 60, 90, 180].includes(Number(one(f, `${field}.days`))) ? Number(one(f, `${field}.days`)) : 90;
    if (!checked && !same) issues.push({ field, message: 'Bilgi değişti; “Kaynağı şimdi kontrol ettim” kutusunu işaretleyin.' });
    terms[field] = checked || !before ? { value, sourceUrl, note, checkedAt: now, checkedBy: actor, recheckAt: now + days * DAY } : { ...before, value, sourceUrl, note };
  }
  return { issues, value: {
    name: one(f, 'name'), url: one(f, 'url'), searchUrl: one(f, 'searchUrl'), categories: many(f, 'categories'), desc: bi(f, 'desc'),
    tags: one(f, 'tags').split(',').map((t) => t.trim()).filter(Boolean), brandColor: one(f, 'brandColor') || '#4B5563', photo: one(f, 'photo'), placement: one(f, 'placement') as StoreContent['placement'], terms: terms as StoreContent['terms'],
  } };
}

export function dealFromForm(f: Form, prev: DealContent | null, actor: string, now: number): { value: DealContent; issues: Issue[] } {
  const issues: Issue[] = [];
  const date = (k: string, conv: (d: string) => number) => { const s = one(f, k); if (!s) return null; if (!isDate(s)) { issues.push({ field: k, message: 'Geçerli bir tarih girin.' }); return null; } return conv(s); };
  const money = (k: string, on: boolean) => { if (!on) return null; const n = parseTry(one(f, k)); if (!n) issues.push({ field: k, message: 'Geçerli bir tutar girin.' }); return n || null; };
  const kind = one(f, 'discountKind') as DealContent['discountKind'];
  let discountValue: number | null = null;
  if (kind === 'fixed') discountValue = money('discountValue', true);
  if (kind === 'percent') { const m = one(f, 'discountValue').match(/^%?\s*(\d{1,3})(?:[.,](\d{1,2}))?$/); discountValue = m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null; if (!discountValue) issues.push({ field: 'discountValue', message: 'Yüzde değerini girin.' }); }
  const checked = Boolean(one(f, 'checked')), min = one(f, 'minBasketState') as DealContent['minBasketState'], cap = one(f, 'capState') as DealContent['capState'], open = Boolean(one(f, 'openEnded'));
  return { issues, value: {
    storeId: one(f, 'storeId'), type: one(f, 'type') as DealContent['type'], title: bi(f, 'title'), summary: bi(f, 'summary'), code: one(f, 'code'), sourceUrl: one(f, 'sourceUrl'), targetUrl: one(f, 'targetUrl'),
    startsAt: date('start', dayStart), endsAt: date('end', lastDayToEnd), openEnded: open, reviewAt: date('review', dayStart),
    checkedAt: checked ? now : (prev?.checkedAt ?? null), checkedBy: checked ? actor : (prev?.checkedBy ?? ''), method: one(f, 'method') as DealContent['method'], currency: 'TRY',
    discountKind: kind, discountValue, minBasketState: min, minBasket: money('minBasket', min === 'amount'), capState: cap, cap: money('cap', cap === 'amount'),
    stackable: one(f, 'stackable') as DealContent['stackable'], newMember: one(f, 'newMember') as DealContent['newMember'], appOnly: one(f, 'appOnly') as DealContent['appOnly'],
    bank: one(f, 'bank'), membership: one(f, 'membership'), scope: bi(f, 'scope'), exclusions: bi(f, 'exclusions'),
  } };
}
export const blankStore = (): StoreContent => ({ name: '', url: '', searchUrl: '', categories: [], desc: { tr: '', en: '' }, tags: [], brandColor: '#4B5563', photo: '', placement: 'none', terms: {} });
export const blankDeal = (): DealContent => ({ storeId: '', type: 'coupon', title: { tr: '', en: '' }, summary: { tr: '', en: '' }, code: '', sourceUrl: '', targetUrl: '', startsAt: null, endsAt: null, openEnded: false, reviewAt: null, checkedAt: null, checkedBy: '', method: 'unknown', currency: 'TRY', discountKind: 'unknown', discountValue: null, minBasketState: 'unknown', minBasket: null, capState: 'unknown', cap: null, stackable: 'unknown', newMember: 'unknown', appOnly: 'unknown', bank: '', membership: '', scope: { tr: '', en: '' }, exclusions: { tr: '', en: '' } });
