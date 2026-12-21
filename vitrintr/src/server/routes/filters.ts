// URL sorgu parametreleri ↔ filtreler (Türkçe kısa adlar; paylaşılabilir, geri açılabilir).
import type { StoreFilters } from '../../shared/catalog.ts';
import { PAYMENT_CODES, type PaymentCode } from '../../shared/facts.ts';

export function parseFilters(q: Record<string, string | string[] | undefined>): StoreFilters {
  const one = (k: string) => (Array.isArray(q[k]) ? (q[k] as string[])[0] : (q[k] as string | undefined));
  const many = (k: string) => (Array.isArray(q[k]) ? (q[k] as string[]) : q[k] ? String(q[k]).split(',') : []);
  const pay = many('odeme').filter((c): c is PaymentCode => (PAYMENT_CODES as readonly string[]).includes(c));
  const iade = Number(one('iade'));
  const teslim = Number(one('teslimat'));
  const kargo = one('kargo');
  const esik = Number(one('kargo-esik'));
  return {
    category: one('kategori') && /^[a-z0-9-]{2,60}$/.test(one('kategori')!) ? one('kategori')! : null,
    payment: pay,
    minReturnDays: [7, 14, 30].includes(iade) ? iade : null,
    freeShipping: kargo === 'kosulsuz' ? 'always' : kargo === 'esik' && esik > 0 ? 'threshold_max' : null,
    freeShippingMaxKurus: esik > 0 && esik <= 100000 ? Math.round(esik * 100) : null,
    maxDeliveryDays: [1, 2, 3, 5, 7].includes(teslim) ? teslim : null,
    sameDay: one('ayni-gun') === '1',
    favoritesOnly: one('favori') === '1',
    dealsOnly: one('firsatli') === '1',
  };
}

export function filtersToQuery(f: StoreFilters): [string, string][] {
  const out: [string, string][] = [];
  if (f.category) out.push(['kategori', f.category]);
  if (f.payment?.length) out.push(['odeme', f.payment.join(',')]);
  if (f.minReturnDays) out.push(['iade', String(f.minReturnDays)]);
  if (f.freeShipping === 'always') out.push(['kargo', 'kosulsuz']);
  if (f.freeShipping === 'threshold_max' && f.freeShippingMaxKurus) { out.push(['kargo', 'esik']); out.push(['kargo-esik', String(f.freeShippingMaxKurus / 100)]); }
  if (f.maxDeliveryDays) out.push(['teslimat', String(f.maxDeliveryDays)]);
  if (f.sameDay) out.push(['ayni-gun', '1']);
  if (f.dealsOnly) out.push(['firsatli', '1']);
  if (f.favoritesOnly) out.push(['favori', '1']);
  return out;
}

export function activeFilterCount(f: StoreFilters): number {
  return filtersToQuery(f).filter(([k]) => k !== 'kategori' && k !== 'kargo-esik').length;
}
