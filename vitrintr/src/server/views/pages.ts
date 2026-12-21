import type { Ctx, Page } from './layout.ts';
import { empty, searchBox } from './layout.ts';
import { attr, html, icon, Raw } from './html.ts';
import type { Catalog, StoreListing, StoreQuery, DealQuery } from '../catalog.ts';
import type { Deal, Rating, Store, Term, TermField, Text } from '../../shared/types.ts';
import { TERM_FIELDS } from '../../shared/types.ts';
import { bestStores, freshness, PAYMENT_LABELS, termText } from '../../shared/terms.ts';
import { basket, type BasketResult } from '../../shared/basket.ts';
import { endsToday, successRate, validUntil } from '../../shared/deals.ts';
import { formatTry, kurusToInput } from '../../shared/money.ts';
import { endToLastDay, dayStart, formatDate, formatDateTime } from '../../shared/time.ts';
import { fillSearch, PRICE_ENGINES, httpsUrl, bareHost } from '../../shared/urls.ts';

const tx = (c: Ctx, t: Text) => t[c.lang] || t.tr;
export const TERM_LABEL: Record<TermField, Text> = {
  address: { tr: 'Mağaza adresi', en: 'Store address' }, delivery: { tr: 'Teslimat', en: 'Delivery' }, shipping: { tr: 'Kargo ücreti', en: 'Shipping fee' },
  returns: { tr: 'İade süresi', en: 'Return window' }, installments: { tr: 'Taksit', en: 'Installments' }, payments: { tr: 'Ödeme yöntemleri', en: 'Payment methods' },
};
const ICON = { address: 'store', delivery: 'truck', shipping: 'package', returns: 'undo-2', installments: 'credit-card', payments: 'credit-card' } as const;

export function mono(s: Pick<Store, 'name' | 'brandColor'>, size = 44): Raw {
  const w = s.name.split(/\s+/), t = (w.length > 1 ? w[0]![0]! + w[1]![0]! : s.name.slice(0, 2)).toLocaleUpperCase('tr');
  const n = parseInt(s.brandColor.slice(1), 16), lin = (v: number) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lum = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return html`<svg class="mono" width="${size}" height="${size}" viewBox="0 0 44 44" aria-hidden="true"><rect width="44" height="44" rx="11" fill="${s.brandColor}"/><text x="22" y="28" text-anchor="middle" font-size="16" font-weight="700" fill="${lum > 0.18 ? '#111827' : '#ffffff'}">${t}</text></svg>`;
}
export function ratingText(c: Ctx, r: Rating): Raw {
  if (r.average == null) return html`<span class="muted">${c.L('Henüz değerlendirme yok', 'No reviews yet')}</span>`;
  const n = r.average.toLocaleString(c.lang === 'tr' ? 'tr-TR' : 'en-GB', { minimumFractionDigits: 1 });
  return html`<span class="rating" aria-label="${c.L(`5 üzerinden ${n}, ${r.count} değerlendirme`, `${n} out of 5, ${r.count} ${r.count === 1 ? 'review' : 'reviews'}`)}">${icon('star')}<b>${n}</b> <span class="muted">(${r.count})</span></span>`;
}
const favBtn = (c: Ctx, s: Store) => html`<button type="button" class="iconbtn fav" data-fav="${s.id}" aria-pressed="false" aria-label="${c.L(`${s.name}: favorilere ekle`, `Add ${s.name} to favourites`)}">${icon('heart')}</button>`;
const cmpBtn = (c: Ctx, s: Store) => html`<button type="button" class="btn small cmp" data-compare="${s.id}" data-name="${s.name}" aria-pressed="false" aria-label="${c.L(`${s.name}: karşılaştır`, `Compare ${s.name}`)}">${icon('scale')}<span>${c.L('Karşılaştır', 'Compare')}</span></button>`;
const placement = (c: Ctx, s: Store) => (s.placement === 'sponsored' ? html`<span class="tag">${c.L('Sponsorlu', 'Sponsored')}</span>` : s.placement === 'editor' ? html`<span class="tag">${c.L('Editör seçimi', "Editor's pick")}</span>` : '');
export const outLink = (c: Ctx, href: string, label: Raw | string, cls: string, target = '') => html`<a class="${cls}" href="${href}" target="_blank" rel="noopener noreferrer${target === 'sponsored' ? ' sponsored' : ''}" data-out="${target}">${label}${icon('external-link')}<span class="sr">${c.L('(yeni sekmede açılır)', '(opens in a new tab)')}</span></a>`;

export function storeCard(c: Ctx, cat: Catalog, s: Store): Raw {
  const facts = (['shipping', 'returns', 'delivery'] as const).map((f) => ({ f, state: freshness(s.terms[f], c.now) })).filter((x) => x.state === 'fresh').slice(0, 2);
  const deals = cat.liveDeals(s.id).length, category = cat.data.categories.find((k) => k.id === s.categories[0]);
  return html`<article class="card store" data-store="${s.id}"><div class="card-head">${mono(s)}<div class="grow"><h3><a class="cover" href="${c.url(`/magaza/${s.slug}`)}">${s.name}</a></h3><p class="muted small-t">${category ? tx(c, category.name) : ''} ${placement(c, s)}</p></div>${favBtn(c, s)}</div>
<ul class="facts">${facts.map(({ f }) => html`<li>${icon(ICON[f])}<span><span class="sr">${tx(c, TERM_LABEL[f])}: </span>${termText(s.terms, f, c.lang)}${f === 'returns' ? c.L(' iade', ' returns') : ''}</span></li>`)}${facts.length ? '' : html`<li class="muted">${icon('circle-help')}<span>${c.L('Koşullar henüz doğrulanmadı', 'Terms not verified yet')}</span></li>`}</ul>
<div class="card-foot">${ratingText(c, cat.rating(s.id))}${deals ? html`<span class="tag accent">${c.L(`${deals} fırsat`, `${deals} ${deals === 1 ? 'deal' : 'deals'}`)}</span>` : ''}${cmpBtn(c, s)}</div></article>`;
}

export function dealWhen(c: Ctx, d: Deal): string {
  if (d.endsAt != null) return endsToday(d, c.now) ? c.L('Bugün bitiyor', 'Ends today') : c.L(`Son gün: ${formatDate(d.endsAt - 1, 'tr')}`, `Last day: ${formatDate(d.endsAt - 1, 'en')}`);
  return c.L('Bitiş tarihi belirtilmemiş', 'No end date stated');
}
const typeLabel = (c: Ctx, d: Deal) => ({ coupon: c.L('Kupon kodu', 'Coupon code'), auto: c.L('Sepette otomatik', 'Automatic at checkout'), shipping: c.L('Ücretsiz kargo', 'Free shipping'), general: c.L('Kampanya', 'Campaign') })[d.type];
export const discountText = (c: Ctx, d: Deal) => (d.discountKind === 'percent' ? c.L(`%${(d.discountValue ?? 0) / 100}`, `${(d.discountValue ?? 0) / 100}%`) : d.discountKind === 'fixed' ? formatTry(d.discountValue!, c.lang) : '');
const dealTarget = (c: Ctx, d: Deal, s: Store, cls: string) => outLink(c, d.targetUrl, html`<span>${bareHost(new URL(d.targetUrl).hostname)}</span>`, cls, s.id);
export function codeBox(c: Ctx, d: Deal): Raw | string {
  return d.code ? html`<div class="code"><code tabindex="0">${d.code}</code><button type="button" class="btn small" data-copy="${d.code}" aria-label="${c.L(`${d.code} kodunu kopyala`, `Copy code ${d.code}`)}">${icon('copy')}<span>${c.L('Kopyala', 'Copy')}</span></button></div>` : '';
}
export function dealCard(c: Ctx, cat: Catalog, d: Deal): Raw {
  const s = cat.store(d.storeId)!;
  return html`<article class="card deal" data-deal="${d.id}" data-until="${validUntil(d) ?? ''}"><div class="card-head">${mono(s, 36)}<div class="grow"><p class="muted small-t">${s.name} · ${typeLabel(c, d)}</p><h3><a href="${c.url(`/firsat/${d.slug}`)}">${tx(c, d.title)}</a></h3></div></div>
<ul class="facts">${d.minBasketState === 'amount' ? html`<li>${c.L('Alt limit', 'Minimum')}: ${formatTry(d.minBasket!, c.lang)}</li>` : d.minBasketState === 'unknown' ? html`<li class="muted">${c.L('Alt limit bilinmiyor', 'Minimum unknown')}</li>` : ''}${d.capState === 'amount' ? html`<li>${c.L('En çok', 'Up to')}: ${formatTry(d.cap!, c.lang)}</li>` : ''}<li>${icon('clock')}${dealWhen(c, d)}</li></ul>
${codeBox(c, d)}<div class="card-foot"><a class="btn small" href="${c.url(`/firsat/${d.slug}`)}">${c.L('Koşullar', 'Conditions')}</a>${dealTarget(c, d, s, 'btn small')}</div></article>`;
}

export function home(c: Ctx, cat: Catalog): Page {
  const { L } = c, stores = cat.data.published, deals = cat.liveDeals().slice(0, 4), cats = cat.visibleCategories;
  const counts = new Map(cats.map((k) => [k.id, stores.filter((s) => s.categories.includes(k.id)).length]));
  const picks = [...stores].sort((a, b) => Number(b.placement === 'editor') - Number(a.placement === 'editor') || Object.keys(b.terms).length - Object.keys(a.terms).length || a.name.localeCompare(b.name, 'tr')).slice(0, 8);
  return {
    title: L('Mağaza koşullarını karşılaştır', 'Compare store terms'), nav: 'home', search: false, index: true,
    ld: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'VitrinTR', url: c.config.baseUrl + c.url('/') }],
    body: html`<section class="hero"><h1>${L('Hangi mağaza sana uygun?', 'Which store suits you?')}</h1><p>${L('Kargo, iade ve ödeme koşullarını kaynağıyla gör, mağazaları yan yana koy.', 'See shipping, returns and payment terms with sources, side by side.')}</p>${searchBox(c, '', 'hero', true)}
<p class="examples">${L('Örnek:', 'Try:')} ${[['kulaklık', 'headphones'], ['spor ayakkabı', 'sneakers'], ['çiçek', 'flowers']].map(([a, b]) => html`<a href="${c.url(`/magazalar?q=${encodeURIComponent(L(a!, b!))}`)}">${L(a!, b!)}</a> `)}</p></section>
<section aria-labelledby="h-cat"><h2 id="h-cat">${L('Kategoriler', 'Categories')}</h2><div class="cats">${cats.map((k) => html`<a href="${c.url(`/kategori/${k.slug}`)}"><span>${tx(c, k.name)}</span><span class="muted">${counts.get(k.id)}</span></a>`)}</div></section>
<section data-recent hidden aria-labelledby="h-rec"><div class="sec-head"><h2 id="h-rec">${L('Son baktıklarım', 'Recently viewed')}</h2><button type="button" class="linkbtn" data-recent-clear>${L('Temizle', 'Clear')}</button></div><div class="chips" data-recent-list></div></section>
${deals.length ? html`<section aria-labelledby="h-deal"><div class="sec-head"><h2 id="h-deal">${L('Geçerli fırsatlar', 'Current deals')}</h2><a href="${c.url('/firsatlar')}">${L('Tümü', 'All')}</a></div><div class="grid deals">${deals.map((d) => dealCard(c, cat, d))}</div></section>` : ''}
<section aria-labelledby="h-store"><div class="sec-head"><h2 id="h-store">${L('Mağazalar', 'Stores')}</h2>${stores.length ? html`<a href="${c.url('/magazalar')}">${L(`Tümü (${stores.length})`, `All (${stores.length})`)}</a>` : ''}</div>
${stores.length ? html`<div class="grid">${picks.map((s) => storeCard(c, cat, s))}</div>` : empty(L('Henüz yayında mağaza yok', 'No published stores yet'), L('Mağaza bilgileri editör kontrolünden geçtikçe burada görünecek.', 'Stores appear here once our editors have checked them.'), html`<a class="btn" href="${c.url('/iletisim?tur=suggest_store')}">${L('Mağaza öner', 'Suggest a store')}</a>`)}</section>`,
  };
}

export interface ListState { query: StoreQuery; params: URLSearchParams; base: string; page: number }
export const PAGE_SIZE = 24;
export function storeList(c: Ctx, cat: Catalog, st: ListState, list: StoreListing, title: string, suggestion: Store | null): Page {
  const { L } = c, { query: q, params } = st, f = q.filters;
  const without = (k: string, v?: string) => { const p = new URLSearchParams(params); p.delete('sayfa'); if (v == null) p.delete(k); else { const rest = p.getAll(k).filter((x) => x !== v); p.delete(k); rest.forEach((x) => p.append(k, x)); } const s = p.toString(); return st.base + (s ? `?${s}` : ''); };
  const chips: [string, string][] = [];
  if (q.q && !st.base.includes('/kategori')) chips.push([`“${q.q}”`, without('q')]);
  if (params.get('kat') && q.category) chips.push([tx(c, cat.data.categories.find((k) => k.id === q.category)!.name), without('kat')]);
  f.payments.forEach((p) => chips.push([PAYMENT_LABELS[p][c.lang], without('odeme', p)]));
  if (f.minReturns != null) chips.push([L(`En az ${f.minReturns} gün iade`, `${f.minReturns}+ days returns`), without('iade')]);
  if (f.delivery) chips.push([f.delivery === 'same-day' ? L('Aynı gün teslimat', 'Same-day delivery') : L('En çok 2 gün', 'Within 2 days'), without('teslimat')]);
  if (f.shipping) chips.push([f.shipping === 'free' ? L('Koşulsuz ücretsiz kargo', 'Always free shipping') : L('500 TL ve altında ücretsiz kargo', 'Free shipping from 500 TL or less'), without('kargo')]);
  if (f.minRating) chips.push([L(`Puan ${f.minRating}+`, `Rating ${f.minRating}+`), without('puan')]);
  if (q.hasDeal) chips.push([L('Fırsatı olanlar', 'With deals'), without('firsat')]);
  const opt = (v: string, cur: string, label: string) => html`<option value="${v}"${attr('selected', v === cur)}>${label}</option>`;
  const activeCount = chips.length - (q.q ? 1 : 0), shown = list.stores.slice(0, st.page * PAGE_SIZE);
  const catSlug = cat.data.categories.find((k) => k.id === q.category)?.slug ?? '';
  const more = new URLSearchParams(params); more.set('sayfa', String(st.page + 1));
  const results = html`<div id="results" data-live data-total="${list.stores.length}">
<div class="sec-head"><p role="status" class="count">${L(`${list.stores.length} mağaza`, `${list.stores.length} ${list.stores.length === 1 ? 'store' : 'stores'}`)}${list.fuzzy && list.stores.length ? html` · <span class="muted">${L('yakın eşleşmeler gösteriliyor', 'showing close matches')}</span>` : ''}</p></div>
${chips.length ? html`<div class="chips" aria-label="${L('Etkin filtreler', 'Active filters')}">${chips.map(([t, href]) => html`<a class="chip" href="${href}" data-swap aria-label="${L(`${t} filtresini kaldır`, `Remove filter ${t}`)}">${t}${icon('x')}</a>`)}<a href="${st.base}" data-swap class="clear">${L('Tümünü temizle', 'Clear all')}</a></div>` : ''}
${list.fuzzy && suggestion ? html`<p>${L('Bunu mu demek istediniz:', 'Did you mean:')} <a href="${c.url(`/magazalar?q=${encodeURIComponent(suggestion.name)}`)}">${suggestion.name}</a>?</p>` : ''}
${shown.length ? html`<div class="grid">${shown.map((s) => storeCard(c, cat, s))}</div>` : empty(L('Uygun mağaza bulunamadı', 'No matching stores'), activeCount ? L('Bir filtreyi kaldırmayı deneyin.', 'Try removing a filter.') : cat.data.published.length ? L('Yazımı kontrol edin veya aramayı aşağıdaki sitelerde açın.', 'Check the spelling or open your search on a site below.') : L('Henüz yayında mağaza yok.', 'No stores are published yet.'))}
${list.stores.length > shown.length ? html`<p class="center"><a class="btn" data-swap data-more href="${st.base}?${more.toString()}">${L('Daha fazla göster', 'Show more')} (${list.stores.length - shown.length})</a></p>` : ''}
${list.unknownExcluded ? html`<p class="note">${icon('info')}${L(`${list.unknownExcluded} mağazada seçtiğiniz koşul doğrulanmadığı için listelenmedi.`, `${list.unknownExcluded} ${list.unknownExcluded === 1 ? 'store is' : 'stores are'} not listed because the chosen terms are unverified.`)}</p>` : ''}
${q.q.trim().length > 1 ? external(c, cat, list, q.q) : ''}</div>`;
  const filters = html`<form id="filters" class="filters" action="${st.base}" data-filters><div class="filters-head"><h2>${L('Filtreler', 'Filters')}</h2><button type="button" class="iconbtn only-m" data-filters-close aria-label="${L('Kapat', 'Close')}">${icon('x')}</button></div>
<input type="hidden" name="q" value="${q.q}">
${st.base.includes('/kategori') ? '' : html`<label>${L('Kategori', 'Category')}<select name="kat">${opt('', catSlug, L('Tümü', 'All'))}${cat.visibleCategories.map((k) => opt(k.slug, catSlug, tx(c, k.name)))}</select></label>`}
<fieldset><legend>${L('Ödeme yöntemi', 'Payment')}</legend>${(['troy', 'card', 'cod', 'wallet', 'bank'] as const).map((p) => html`<label class="check"><input type="checkbox" name="odeme" value="${p}"${attr('checked', f.payments.includes(p))}>${PAYMENT_LABELS[p][c.lang]}</label>`)}</fieldset>
<label>${L('İade süresi', 'Returns')}<select name="iade">${opt('', String(f.minReturns ?? ''), L('Fark etmez', 'Any'))}${[14, 30].map((n) => opt(String(n), String(f.minReturns ?? ''), L(`En az ${n} gün`, `At least ${n} days`)))}</select></label>
<label>${L('Teslimat', 'Delivery')}<select name="teslimat">${opt('', f.delivery ?? '', L('Fark etmez', 'Any'))}${opt('fast', f.delivery ?? '', L('En çok 2 gün', 'Within 2 days'))}${opt('same-day', f.delivery ?? '', L('Aynı gün seçeneği', 'Same-day option'))}</select></label>
<label>${L('Ücretsiz kargo', 'Free shipping')}<select name="kargo">${opt('', f.shipping ?? '', L('Fark etmez', 'Any'))}${opt('free', f.shipping ?? '', L('Koşulsuz', 'Always'))}${opt('lte500', f.shipping ?? '', L('500 TL veya daha düşük limit', 'From 500 TL or less'))}</select></label>
<label>${L('Kullanıcı puanı', 'User rating')}<select name="puan">${opt('', String(f.minRating ?? ''), L('Fark etmez', 'Any'))}${opt('3', String(f.minRating ?? ''), '3+')}${opt('4', String(f.minRating ?? ''), '4+')}</select></label>
<label class="check"><input type="checkbox" name="firsat" value="1"${attr('checked', q.hasDeal)}>${L('Geçerli fırsatı olanlar', 'Has a current deal')}</label>
<label>${L('Sıralama', 'Sort')}<select name="sirala">${opt('', q.sort === 'relevance' || q.sort === 'recommended' ? '' : q.sort, q.q ? L('Eşleşmeye göre', 'Best match') : L('Önerilen', 'Recommended'))}${opt('az', q.sort, L('Ada göre', 'By name'))}${opt('returns', q.sort, L('İade süresi uzun olan', 'Longest returns'))}${opt('rating', q.sort, L('Kullanıcı puanı', 'User rating'))}</select></label>
<p class="muted small-t">${L('Yalnızca kaynağı kontrol edilmiş ve süresi geçmemiş bilgiler filtrelenir.', 'Only checked, up-to-date terms are used for filtering.')}</p>
<div class="row"><button class="btn primary" type="submit"><span data-apply-label>${L('Uygula', 'Apply')}</span></button><a class="btn" href="${st.base}" data-swap data-reset>${L('Temizle', 'Clear')}</a></div></form>`;
  return { title, nav: 'home', q: q.q, index: params.size === 0 && list.stores.length > 0,
    body: html`<h1>${title}</h1><button type="button" class="btn only-m" data-filters-open aria-expanded="false" aria-controls="filters">${icon('sliders-horizontal')}${L('Filtreler', 'Filters')}${activeCount ? ` (${activeCount})` : ''}</button><div class="split">${filters}${results}</div>` };
}

function external(c: Ctx, cat: Catalog, list: StoreListing, q: string): Raw {
  const { L } = c, stores = (list.fuzzy ? [] : list.stores).filter((s) => s.searchUrl).slice(0, 6);
  void cat;
  return html`<section class="external" aria-labelledby="h-ext"><h2 id="h-ext">${L(`“${q}” aramasını dış sitede aç`, `Open “${q}” on another site`)}</h2><p class="muted">${L('VitrinTR’den ayrılırsınız. Aramanız yalnızca bağlantıya dokunursanız o siteye gider. Fiyatlar VitrinTR tarafından kontrol edilmez.', 'You will leave VitrinTR. Your query is sent only if you tap a link. VitrinTR does not check the prices.')}</p>
${stores.length ? html`<h3>${L('Mağazada ara', 'Search in a store')}</h3><div class="chips">${stores.map((s) => outLink(c, fillSearch(s.searchUrl, q), s.name, 'chip', s.id))}</div>` : ''}
<h3>${L('Fiyat arama motorunda ara', 'Search a price engine')}</h3><div class="chips">${PRICE_ENGINES.map((e) => outLink(c, fillSearch(e.url, q), e.name, 'chip', ''))}</div></section>`;
}

const termBadge = (c: Ctx, t: Term | undefined) => {
  const st = freshness(t, c.now);
  return st === 'unknown' ? html`<span class="tag">${c.L('Doğrulanmadı', 'Unverified')}</span>` : st === 'stale' ? html`<span class="tag warn">${c.L('Yeniden kontrol gerekli', 'Needs re-check')}</span>` : html`<span class="tag ok">${icon('check')}${c.L('Kontrol edildi', 'Checked')}</span>`;
};
function termRow(c: Ctx, s: Store, f: TermField): Raw {
  const { L } = c, t = s.terms[f];
  const basis = f === 'shipping' && s.terms.shipping?.value.kind === 'threshold' ? { before_discount: L('Limit indirim öncesi tutara bakılarak hesaplanır.', 'Threshold uses the pre-discount amount.'), after_discount: L('Limit indirim sonrası tutara bakılarak hesaplanır.', 'Threshold uses the post-discount amount.'), unknown: L('Limitin indirim öncesi mi sonrası mı arandığı bilinmiyor.', 'Unknown whether the threshold applies before or after discounts.') }[s.terms.shipping.value.basis] : '';
  const no = f === 'payments' ? (s.terms.payments?.value.notAccepted ?? []) : [];
  return html`<div class="term"><dt>${icon(ICON[f])}${tx(c, TERM_LABEL[f])}</dt><dd><strong class="${t ? '' : 'muted'}">${termText(s.terms, f, c.lang)}</strong>${no.length ? html`<p class="small-t">${L('Kabul edilmeyen', 'Not accepted')}: ${no.map((p) => PAYMENT_LABELS[p][c.lang]).join(', ')}</p>` : ''}${basis ? html`<p class="small-t muted">${basis}</p>` : ''}${t && tx(c, t.note) ? html`<p class="small-t"><b>${L('İstisna', 'Exception')}:</b> ${tx(c, t.note)}</p>` : ''}
<details class="src"><summary>${termBadge(c, t)}</summary><div class="small-t">${t ? html`<p>${L(`Bu işaret yalnızca “${tx(c, TERM_LABEL[f])}” bilgisinin aşağıdaki kaynakta görüldüğünü anlatır; mağazanın tamamı için güvence değildir.`, `This only means “${tx(c, TERM_LABEL[f])}” was seen at the source below; it is not an endorsement of the store.`)}</p><p>${L('Kaynak', 'Source')}: ${outLink(c, t.sourceUrl, bareHost(httpsUrl(t.sourceUrl)?.hostname ?? ''), '')}<br>${L('Son kontrol', 'Last checked')}: ${formatDate(t.checkedAt, c.lang)} · ${t.checkedBy}<br>${L('Yeniden kontrol', 'Re-check by')}: ${formatDate(t.recheckAt, c.lang)}</p>` : html`<p>${L('Bu bilgi henüz bir kaynaktan kontrol edilmedi. Mağazanın kendi sayfasına bakın.', 'This has not been checked against a source yet. See the store’s own page.')}</p>`}</div></details></dd></div>`;
}

export interface PublicReview { id: string; author: string; rating: number; body: string; at: number; helpful: number }
export function basketForm(c: Ctx, cat: Catalog, s: Store, deals: Deal[], raw: string, amount: number | null): Raw {
  const { L } = c, r = amount != null ? basket(deals, amount, freshShipping(s, c.now)) : null;
  return html`<section class="panel" id="basket" data-live aria-labelledby="h-basket"><h2 id="h-basket">${L('Sepet hesabı', 'Basket estimate')}</h2><p class="muted">${L('Kampanyaya uygun ürünlerin toplamını yazın; tahmini kazancı görün.', 'Enter the total of eligible items to estimate your saving.')}</p>
<form class="row" action="#basket" data-basket><label class="grow">${L('Uygun sepet tutarı (TL)', 'Eligible basket (TL)')}<input name="sepet" inputmode="decimal" autocomplete="off" value="${raw}" placeholder="1.200" maxlength="16"${new Raw(raw && amount == null ? ' aria-invalid="true" aria-describedby="basket-err"' : '')}></label><button class="btn primary">${L('Hesapla', 'Calculate')}</button></form>
${raw && amount == null ? html`<p id="basket-err" class="error" role="alert">${L('Tutarı 1.200 veya 1.200,50 biçiminde yazın.', 'Enter an amount like 1200 or 1200.50.')}</p>` : ''}${r ? basketView(c, deals, s, r) : ''}</section>`;
}
const freshShipping = (s: Store, now: number) => (s.terms.shipping && now < s.terms.shipping.recheckAt ? s.terms.shipping.value : null);
function basketView(c: Ctx, deals: Deal[], s: Store, r: BasketResult): Raw {
  const { L } = c, T = (k: number) => formatTry(k, c.lang), name = (id: string) => tx(c, deals.find((d) => d.id === id)!.title);
  const cond = { new_member: L('yeni üye olmanız', 'being a new member'), app_only: L('uygulamadan alışveriş', 'ordering in the app'), bank: L('banka/kart koşulu', 'a bank/card condition'), membership: L('üyelik/kart programı', 'a membership'), scope: L('kapsama giren ürünler', 'items in scope'), exclusions: L('hariç tutulan ürün olmaması', 'no excluded items') };
  const unk = { min_basket: L('alt limit', 'minimum'), cap: L('üst indirim sınırı', 'discount cap'), discount: L('indirim tutarı', 'discount'), new_member: L('yeni üye koşulu', 'new-member rule'), app_only: L('uygulama koşulu', 'app-only rule') };
  return html`<div class="basket-out" role="status">${r.best ? html`<dl class="sum"><div><dt>${L('Tahmini kazanç', 'Estimated saving')}</dt><dd data-saving="${r.best.saving}">${T(r.best.saving)}</dd></div><div><dt>${L('Ara toplam (kargo hariç)', 'Subtotal (excl. shipping)')}</dt><dd data-subtotal="${r.best.subtotal}">${T(r.best.subtotal)}</dd></div></dl><p class="small-t">${r.best.combined ? L('Birleşebilen kampanyalar', 'Combined deals') : L('En yüksek kazanç', 'Best saving')}: ${r.best.dealIds.map(name).join(' + ')}</p>` : html`<p>${L('Bu tutarda kesin hesaplanabilen bir indirim yok.', 'No discount can be calculated for this amount.')}</p>`}
<ul class="lines">${r.lines.map((l) => html`<li><b>${name(l.dealId)}</b>: ${l.verdict === 'eligible' ? L(`${T(l.saving)} kazanç`, `${T(l.saving)} off`) : l.verdict === 'below_min' ? L(`alt limite ${T(l.missing)} kaldı`, `${T(l.missing)} below the minimum`) : l.verdict === 'no_amount' ? L('tutar indirimi içermiyor', 'no price discount') : L(`kesin hesaplanamıyor; bilinmeyen: ${l.unknowns.map((u) => unk[u]).join(', ')}`, `cannot be calculated; unknown: ${l.unknowns.map((u) => unk[u]).join(', ')}`)}${l.verdict === 'eligible' && l.conditions.length ? html` <span class="muted">(${L('şartı', 'requires')}: ${l.conditions.map((x) => cond[x]).join(', ')})</span>` : ''}</li>`)}</ul>
<p class="small-t muted">${{ free: L('Kargo: ücretsiz görünüyor.', 'Shipping: appears free.'), paid: L('Kargo: ücretli; tutarı mağazada görürsünüz.', 'Shipping: paid; see the store for the fee.'), below_threshold: L('Kargo: ücretsiz kargo limitinin altında, ücret eklenebilir.', 'Shipping: below the free threshold; a fee may apply.'), depends: L('Kargo: limitin indirim öncesi mi sonrası mı arandığı bilinmediği için ücretsiz olacağı garanti edilemez.', 'Shipping: we cannot guarantee free shipping because it is unknown whether the threshold applies before or after the discount.'), unknown: L('Kargo: koşul bilinmiyor.', 'Shipping: terms unknown.') }[r.shipping]} ${L('Son tutarı mağazanın ödeme sayfası belirler.', 'The store’s checkout has the final say.')}</p></div>`;
}

export function storePage(c: Ctx, cat: Catalog, s: Store, reviews: PublicReview[], basketRaw: string, basketAmount: number | null, preview = false): Page {
  const { L } = c, deals = cat.liveDeals(s.id), r = cat.rating(s.id), cats = s.categories.map((id) => cat.data.categories.find((k) => k.id === id)!).filter(Boolean);
  const more = cat.data.published.filter((x) => x.id !== s.id && x.categories.some((k) => s.categories.includes(k))).slice(0, 4);
  return {
    title: s.name, description: `${s.name}: ${L('kargo, iade, taksit ve ödeme koşulları, kaynağı ve kontrol tarihiyle.', 'shipping, returns, installments and payment terms with sources.')}`, nav: 'home', index: !preview && !basketRaw,
    ld: [{ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [...(cats[0] ? [{ '@type': 'ListItem', position: 1, name: tx(c, cats[0].name), item: c.config.baseUrl + c.url(`/kategori/${cats[0].slug}`) }] : []), { '@type': 'ListItem', position: cats[0] ? 2 : 1, name: s.name }] }],
    body: html`<nav class="crumbs" aria-label="${L('Konum', 'Breadcrumb')}"><a href="${c.url('/magazalar')}" data-back>${icon('arrow-left')}${L('Mağazalar', 'Stores')}</a>${cats.map((k) => html` · <a href="${c.url(`/kategori/${k.slug}`)}">${tx(c, k.name)}</a>`)}</nav>
<article data-view="${preview ? '' : s.id}" data-view-name="${s.name}" data-view-slug="${s.slug}"><header class="store-head">${mono(s, 64)}<div class="grow"><h1>${s.name}</h1><p class="muted">${s.domain} ${placement(c, s)}</p><p>${ratingText(c, r)}</p></div></header>
<div class="row actions">${outLink(c, s.url, L(`${s.domain} sitesine git`, `Go to ${s.domain}`), 'btn primary', s.id)}${cmpBtn(c, s)}${favBtn(c, s)}<button type="button" class="iconbtn" data-share="${s.name}" aria-label="${L('Paylaş', 'Share')}">${icon('share-2')}</button></div>
<p class="lead">${tx(c, s.desc)}</p>
<section aria-labelledby="h-terms"><h2 id="h-terms">${L('Koşullar', 'Terms')}</h2><dl class="terms">${TERM_FIELDS.map((f) => termRow(c, s, f))}</dl></section>
<section aria-labelledby="h-sd"><h2 id="h-sd">${L('Geçerli fırsatlar', 'Current deals')}</h2>${deals.length ? html`<div class="grid deals">${deals.map((d) => dealCard(c, cat, d))}</div>` : html`<p class="muted">${L('Şu anda yayında fırsat yok.', 'No current deals.')}</p>`}</section>
${deals.length ? basketForm(c, cat, s, deals, basketRaw, basketAmount) : ''}
<section aria-labelledby="h-rev" id="yorumlar"><h2 id="h-rev">${L('Kullanıcı yorumları', 'User reviews')}</h2>${reviews.length ? html`<ul class="reviews">${reviews.map((v) => html`<li><p><b>${v.author}</b> · <span aria-label="${L(`5 üzerinden ${v.rating}`, `${v.rating} out of 5`)}">${'★'.repeat(v.rating)}<span class="muted">${'★'.repeat(5 - v.rating)}</span></span> · <span class="muted">${formatDate(v.at, c.lang)}</span></p><p class="pre">${v.body}</p><a class="small-t" href="${c.url(`/iletisim?tur=review_report&magaza=${s.slug}&yorum=${v.id}`)}">${L('Yorumu bildir', 'Report review')}</a></li>`)}</ul>` : html`<p class="muted">${L('Henüz değerlendirme yok.', 'No reviews yet.')}</p>`}
<div data-review-form="${s.id}"><p><a class="btn" href="${c.url(`/giris?sonra=${encodeURIComponent(c.url(`/magaza/${s.slug}`) + '#yorumlar')}`)}">${L('Yorum yazmak için giriş yap', 'Sign in to write a review')}</a></p></div></section>
${more.length ? html`<section aria-labelledby="h-more"><h2 id="h-more">${L('Aynı kategoride', 'In the same category')}</h2><div class="chips">${more.map((x) => html`<a class="chip" href="${c.url(`/magaza/${x.slug}`)}">${x.name}</a>`)}<a class="chip" href="${c.url(`/karsilastir?m=${[s, ...more.slice(0, 2)].map((x) => x.id).join(',')}`)}">${icon('scale')}${L('Bunlarla karşılaştır', 'Compare these')}</a></div></section>` : ''}
<p><a href="${c.url(`/iletisim?tur=wrong_info&magaza=${s.slug}`)}">${icon('flag')}${L('Yanlış bilgi bildir', 'Report wrong info')}</a></p></article>`,
  };
}

const parseFacts = (c: Ctx, d: Deal): [string, string | Raw][] => {
  const { L } = c, unknown = html`<span class="muted">${L('Bilinmiyor', 'Unknown')}</span>`, tri = (v: string, y: string, n: string) => (v === 'yes' ? y : v === 'no' ? n : unknown);
  return [
    [L('İndirim', 'Discount'), discountText(c, d) || (d.discountKind === 'none' ? L('Tutar indirimi yok', 'No price discount') : unknown)],
    [L('Alt limit', 'Minimum basket'), d.minBasketState === 'amount' ? formatTry(d.minBasket!, c.lang) : d.minBasketState === 'none' ? L('Yok', 'None') : unknown],
    ...(d.discountKind === 'percent' ? [[L('Üst indirim sınırı', 'Discount cap'), d.capState === 'amount' ? formatTry(d.cap!, c.lang) : d.capState === 'none' ? L('Yok', 'None') : unknown] as [string, string | Raw]] : []),
    [L('Yalnız yeni üyelere', 'New members only'), tri(d.newMember, L('Evet', 'Yes'), L('Hayır', 'No'))], [L('Yalnız uygulamada', 'App only'), tri(d.appOnly, L('Evet', 'Yes'), L('Hayır', 'No'))],
    [L('Başka indirimle birleşir', 'Combines with other offers'), tri(d.stackable, L('Evet', 'Yes'), L('Hayır', 'No'))],
    ...(d.bank ? [[L('Banka/kart', 'Bank/card'), d.bank] as [string, string]] : []), ...(d.membership ? [[L('Üyelik', 'Membership'), d.membership] as [string, string]] : []),
    ...(tx(c, d.scope) ? [[L('Kapsam', 'Scope'), tx(c, d.scope)] as [string, string]] : []), ...(tx(c, d.exclusions) ? [[L('İstisnalar', 'Exclusions'), tx(c, d.exclusions)] as [string, string]] : []),
    [L('Başlangıç', 'Starts'), d.startsAt ? formatDate(d.startsAt, c.lang) : unknown], [L('Bitiş', 'Ends'), dealWhen(c, d) + (d.endsAt ? L(' (gün sonuna kadar, Türkiye saati)', ' (until end of day, Türkiye time)') : '')],
    [L('Son kontrol', 'Last checked'), d.checkedAt ? `${formatDateTime(d.checkedAt, c.lang)} · ${{ source_page: L('kaynak sayfası', 'source page'), checkout: L('ödeme adımında denendi', 'tried at checkout'), partner: L('iş ortağı bildirimi', 'partner'), unknown: L('yöntem belirtilmemiş', 'method not stated') }[d.method]}` : unknown],
    [L('Kaynak', 'Source'), d.sourceUrl ? outLink(c, d.sourceUrl, bareHost(httpsUrl(d.sourceUrl)!.hostname), '') : unknown],
  ];
};
export function dealPage(c: Ctx, cat: Catalog, d: Deal, preview = false): Page {
  const { L } = c, s = cat.store(d.storeId)!, phase = cat.phase(d), live = phase === 'live', v = cat.votes(d.id), rate = successRate(v), total = v.worked + v.failed;
  return { title: `${s.name}: ${tx(c, d.title)}`, description: tx(c, d.summary), nav: 'deals', index: live && !preview,
    body: html`<nav class="crumbs" aria-label="${L('Konum', 'Breadcrumb')}"><a href="${c.url('/firsatlar')}" data-back>${icon('arrow-left')}${L('Fırsatlar', 'Deals')}</a> · <a href="${c.url(`/magaza/${s.slug}`)}">${s.name}</a></nav>
<article data-deal="${d.id}" data-until="${live ? (validUntil(d) ?? '') : ''}"><header class="store-head">${mono(s, 56)}<div><p class="muted">${s.name} · ${typeLabel(c, d)}</p><h1>${tx(c, d.title)}</h1></div></header>
${live || preview ? '' : html`<p class="note warn" role="status">${icon('clock')}${phase === 'expired' ? L('Bu fırsatın süresi doldu.', 'This deal has expired.') : phase === 'scheduled' ? L(`Bu fırsat ${formatDate(d.startsAt!, 'tr')} tarihinde başlayacak.`, `This deal starts on ${formatDate(d.startsAt!, 'en')}.`) : L('Bu fırsat şu anda yayında değil.', 'This deal is not currently available.')}</p>`}
<p class="lead">${tx(c, d.summary)}</p>${live || preview ? html`${codeBox(c, d)}<div class="row actions">${dealTarget(c, d, s, 'btn primary')}</div>` : ''}
<h2>${L('Koşullar', 'Conditions')}</h2><dl class="kv">${parseFacts(c, d).map(([k, x]) => html`<div><dt>${k}</dt><dd>${x}</dd></div>`)}</dl>
${live ? html`<section class="panel" aria-labelledby="h-vote"><h2 id="h-vote">${L('İşe yaradı mı?', 'Did it work?')}</h2><p data-vote-summary>${voteText(c, total, v.worked, v.failed, rate, v.lastAt)}</p><div class="row"><button type="button" class="btn" data-vote="1" data-id="${d.id}" aria-pressed="false">${icon('thumbs-up')}${L('Çalıştı', 'Worked')}</button><button type="button" class="btn" data-vote="0" data-id="${d.id}" aria-pressed="false">${icon('thumbs-down')}${L('Çalışmadı', 'Did not work')}</button></div><p class="small-t muted">${L('Kullanıcı bildirimidir, doğrulama değildir.', 'User feedback, not verification.')}</p></section>
<p><a href="${c.url(`/magaza/${s.slug}#basket`)}">${L('Sepet hesabı yap', 'Estimate with your basket')}</a> · <a href="${c.url(`/iletisim?tur=wrong_info&magaza=${s.slug}&firsat=${d.id}`)}">${L('Yanlış bilgi bildir', 'Report wrong info')}</a></p>` : ''}</article>` };
}
export function voteText(c: Pick<Ctx, 'L' | 'lang'>, total: number, worked: number, failed: number, rate: number | null, lastAt: number | null): string {
  if (!total) return c.L('Henüz bildirim yok.', 'No feedback yet.');
  return c.L(`${worked} çalıştı, ${failed} çalışmadı`, `${worked} worked, ${failed} did not`) + (rate != null ? c.L(` (%${rate})`, ` (${rate}%)`) : '') + (lastAt ? c.L(`. Son bildirim: ${formatDate(lastAt, 'tr')}`, `. Last: ${formatDate(lastAt, 'en')}`) : '');
}

export function dealsPage(c: Ctx, cat: Catalog, q: DealQuery, params: URLSearchParams): Page {
  const { L } = c, list = cat.listDeals(q), all = cat.liveDeals(), base = c.url('/firsatlar');
  const stores = [...new Set(all.map((d) => d.storeId))].map((id) => cat.store(id)!).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  const opt = (v: string, cur: string, label: string) => html`<option value="${v}"${attr('selected', v === cur)}>${label}</option>`;
  return { title: L('Fırsatlar', 'Deals'), description: L('Kaynağı ve süresi kontrol edilmiş kuponlar ve kampanyalar.', 'Coupons and campaigns with checked sources and dates.'), nav: 'deals', index: params.size === 0 && list.length > 0,
    body: html`<h1>${L('Fırsatlar', 'Deals')}</h1><form class="bar" action="${base}" data-filters="inline"><label>${L('Mağaza', 'Store')}<select name="magaza">${opt('', params.get('magaza') ?? '', L('Tümü', 'All'))}${stores.map((s) => opt(s.slug, params.get('magaza') ?? '', s.name))}</select></label>
<label>${L('Kategori', 'Category')}<select name="kat">${opt('', params.get('kat') ?? '', L('Tümü', 'All'))}${cat.visibleCategories.map((k) => opt(k.slug, params.get('kat') ?? '', tx(c, k.name)))}</select></label>
<label>${L('Tür', 'Type')}<select name="tur">${opt('', q.kind ?? '', L('Tümü', 'All'))}${opt('code', q.kind ?? '', L('Kodlu', 'With code'))}${opt('nocode', q.kind ?? '', L('Kodsuz', 'No code'))}</select></label>
<label class="check"><input type="checkbox" name="bugun" value="1"${attr('checked', q.today)}>${L('Bugün bitenler', 'Ending today')}</label><label class="check"><input type="checkbox" name="fav" value="${q.favs?.join(',') ?? ''}" data-favs${attr('checked', q.favs)}>${L('Favori mağazalarım', 'My favourites')}</label><noscript><button class="btn">${L('Uygula', 'Apply')}</button></noscript></form>
<div id="results" data-live><p class="count" role="status">${L(`${list.length} geçerli fırsat`, `${list.length} current ${list.length === 1 ? 'deal' : 'deals'}`)}</p>
${list.length ? html`<div class="grid deals">${list.map((d) => dealCard(c, cat, d))}</div>` : empty(L('Geçerli fırsat yok', 'No current deals'), params.size ? L('Filtreleri temizlemeyi deneyin.', 'Try clearing the filters.') : L('Kaynağı ve süresi doğrulanan kampanyalar burada görünecek.', 'Campaigns with verified sources and dates will appear here.'), params.size ? html`<a class="btn" data-swap data-reset href="${base}">${L('Filtreleri temizle', 'Clear filters')}</a>` : '')}</div>` };
}

export function comparePage(c: Ctx, cat: Catalog, ids: string[], diffOnly: boolean): Page {
  const { L } = c, found = ids.map((id) => cat.store(id)).filter((s): s is Store => s?.status === 'published'), gone = ids.length - found.length, stores = found.slice(0, 4);
  const link = (list: string[], diff = diffOnly) => c.url(`/karsilastir${list.length ? `?m=${list.join(',')}${diff ? '&fark=1' : ''}` : ''}`);
  const cur = stores.map((s) => s.id), first = stores[0];
  const options = cat.data.published.filter((s) => !cur.includes(s.id)).sort((a, b) => Number(!!first && b.categories.some((k) => first.categories.includes(k))) - Number(!!first && a.categories.some((k) => first.categories.includes(k))) || a.name.localeCompare(b.name, 'tr'));
  const add = (label: string, replace?: string) => html`<form action="${c.url('/karsilastir')}" class="addcmp" data-addcmp="${replace ?? ''}"><input type="hidden" name="m" value="${replace ? cur.join(',') : cur.join(',')}"><input type="hidden" name="cikar" value="${replace ?? ''}">${diffOnly ? html`<input type="hidden" name="fark" value="1">` : ''}<label><span class="${replace ? 'sr' : ''}">${label}</span><select name="ekle"><option value="">${replace ? L('Değiştir…', 'Replace…') : L('Mağaza seçin', 'Choose a store')}</option>${options.map((s) => html`<option value="${s.id}">${s.name}</option>`)}</select></label><button class="btn small">${replace ? L('Değiştir', 'Replace') : L('Ekle', 'Add')}</button></form>`;
  const rows = [
    ...TERM_FIELDS.filter((f) => f !== 'address').map((f) => { const best = bestStores(stores, f, c.now); return { label: tx(c, TERM_LABEL[f]), cells: stores.map((s) => { const st = freshness(s.terms[f], c.now), text = termText(s.terms, f, c.lang); return { key: st === 'fresh' ? text : `?${text}`, view: html`<span class="${st === 'fresh' ? '' : 'muted'}">${text}</span>${best.has(s.id) ? html` <span class="tag ok">${L('En avantajlı', 'Best')}</span>` : ''}${st === 'stale' ? html`<br><span class="tag warn">${L('Güncel olmayabilir', 'May be outdated')}</span>` : ''}${s.terms[f] && tx(c, s.terms[f]!.note) ? html`<p class="small-t">${tx(c, s.terms[f]!.note)}</p>` : ''}` }; }) }; }),
    { label: L('Geçerli fırsat', 'Current deals'), cells: stores.map((s) => { const n = cat.liveDeals(s.id).length; return { key: String(n), view: n ? html`<a href="${c.url(`/magaza/${s.slug}#h-sd`)}">${n}</a>` : html`<span class="muted">${L('Yok', 'None')}</span>` }; }) },
    { label: L('Kullanıcı puanı', 'User rating'), cells: stores.map((s) => ({ key: String(cat.rating(s.id).average), view: ratingText(c, cat.rating(s.id)) })) },
    { label: L('Mağaza adresi', 'Store address'), cells: stores.map((s) => ({ key: s.domain, view: outLink(c, s.url, s.domain, '', s.id) })) },
  ].filter((r) => !diffOnly || new Set(r.cells.map((x) => x.key)).size > 1);
  return { title: stores.length > 1 ? stores.map((s) => s.name).join(' – ') : L('Mağaza karşılaştırma', 'Compare stores'), nav: 'home',
    body: html`<h1>${L('Mağaza karşılaştırma', 'Compare stores')}</h1><div data-compare-ids="${cur.join(',')}" data-compare-names="${stores.map((s) => s.name).join('|')}">
${gone > 0 ? html`<p class="note warn">${icon('info')}${L(`${gone} mağaza artık yayında olmadığı için gösterilmiyor.`, `${gone} ${gone === 1 ? 'store is' : 'stores are'} no longer available.`)}</p>` : ''}
${stores.length < 2 ? empty(stores.length ? L(`${first!.name} seçildi`, `${first!.name} selected`) : L('Karşılaştırılacak mağaza seçin', 'Choose stores to compare'), stores.length ? L('Karşılaştırmak için ikinci bir mağaza ekleyin. Aynı kategoridekiler üstte.', 'Add a second store. Same-category stores come first.') : L('En az iki, en çok dört mağaza ekleyebilirsiniz.', 'Add two to four stores.'), add(L('Mağaza ekle', 'Add a store')))
    : html`<div class="row cmp-tools"><a class="btn small" role="button" data-swap href="${link(cur, !diffOnly)}" aria-pressed="${diffOnly ? 'true' : 'false'}">${diffOnly ? icon('check') : ''}${L('Yalnız farklar', 'Differences only')}</a><button type="button" class="btn small" data-share="${L('Mağaza karşılaştırması', 'Store comparison')}">${icon('share-2')}${L('Paylaş', 'Share')}</button><a class="btn small" href="${link([])}" data-compare-clear>${L('Temizle', 'Clear')}</a>${stores.length < 4 ? add(L('Mağaza ekle', 'Add a store')) : html`<span class="muted small-t">${L('En çok 4 mağaza', 'Up to 4 stores')}</span>`}</div>
<div class="tablewrap" tabindex="0" role="region" aria-label="${L('Karşılaştırma tablosu', 'Comparison table')}"><table class="cmp-table n${stores.length}"><thead><tr><th scope="col">${L('Özellik', 'Feature')}</th>${stores.map((s) => html`<th scope="col"><div class="cmp-h">${mono(s, 32)}<a href="${c.url(`/magaza/${s.slug}`)}">${s.name}</a><a class="iconbtn" href="${link(cur.filter((x) => x !== s.id))}" data-compare-remove="${s.id}" aria-label="${L(`${s.name}: çıkar`, `Remove ${s.name}`)}">${icon('x')}</a></div>${add(L(`${s.name} yerine`, `Replace ${s.name}`), s.id)}</th>`)}</tr></thead>
<tbody>${rows.length ? rows.map((r) => html`<tr><th scope="row">${r.label}</th>${r.cells.map((x) => html`<td>${x.view}</td>`)}</tr>`) : html`<tr><td colspan="${stores.length + 1}">${L('Bilinen farklılık yok.', 'No known differences.')}</td></tr>`}</tbody></table></div>
<p class="small-t muted">${L('“En avantajlı” yalnızca kontrol edilmiş, güncel, istisnasız ve aynı ölçekteki değerler arasında gösterilir. Bilinmeyen değer avantaj sayılmaz.', '“Best” is shown only among checked, current, comparable values without exceptions. Unknown is never an advantage.')}</p>`}</div>` };
}

export function shell(c: Ctx, id: string, title: string, nav: string, intro: Raw | string = ''): Page {
  return { title, nav, body: html`<h1>${title}</h1>${intro}<div data-shell="${id}"><p class="muted" role="status">${c.L('Yükleniyor…', 'Loading…')}</p><noscript>${c.L('Bu sayfa için JavaScript gerekli.', 'This page needs JavaScript.')}</noscript></div>` };
}
export function authPage(c: Ctx, mode: 'giris' | 'kayit' | 'parola' | 'yeni-parola', enabled: boolean, next: string): Page {
  const { L } = c, title = { giris: L('Giriş yap', 'Sign in'), kayit: L('Hesap oluştur', 'Create account'), parola: L('Parolamı unuttum', 'Forgot password'), 'yeni-parola': L('Yeni parola belirle', 'Set a new password') }[mode];
  const email = html`<label>${L('E-posta', 'Email')}<input name="email" type="email" required autocomplete="email" maxlength="200"></label>`;
  const pass = (n: string, ac: string) => html`<label>${n}<input name="password" type="password" required minlength="10" maxlength="128" autocomplete="${ac}"></label>`;
  const closed = !enabled && mode !== 'giris';
  return { title, nav: 'account', body: html`<div class="narrow"><h1>${title}</h1>${closed ? html`<p class="note">${icon('info')}${L('Üyelik işlemleri geçici olarak kapalı. Keşif, karşılaştırma ve kuponlar üyelik gerektirmez.', 'Sign-up is temporarily closed. Browsing, comparing and coupons need no account.')}</p>` : html`<form class="stack" data-auth="${mode}" data-next="${next}" novalidate>
${mode === 'kayit' ? html`<label>${L('Görünen ad', 'Display name')}<input name="name" required minlength="2" maxlength="60" autocomplete="nickname"></label>` : ''}${mode !== 'yeni-parola' ? email : ''}${mode === 'giris' ? pass(L('Parola', 'Password'), 'current-password') : mode !== 'parola' ? html`${pass(L('Parola', 'Password'), 'new-password')}<p class="small-t muted">${L('En az 10 karakter.', 'At least 10 characters.')}</p>` : ''}
<p class="error" role="alert" data-error hidden></p><button class="btn primary">${title}</button></form>
<form class="stack" data-auth="totp" data-next="${next}" hidden><label>${L('Doğrulama uygulamasındaki 6 haneli kod', '6-digit code from your authenticator')}<input name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="24"></label><label class="check"><input type="checkbox" name="backup" value="1">${L('Yedek kod kullanıyorum', 'I am using a backup code')}</label><p class="error" role="alert" data-error hidden></p><button class="btn primary">${L('Doğrula', 'Verify')}</button></form>`}
<p>${mode === 'giris' ? html`${enabled ? html`<a href="${c.url('/kayit')}">${L('Hesap oluştur', 'Create account')}</a> · <a href="${c.url('/parola')}">${L('Parolamı unuttum', 'Forgot password')}</a>` : ''}` : html`<a href="${c.url('/giris')}">${L('Giriş yap', 'Sign in')}</a>`}</p></div>` };
}

export function contactPage(c: Ctx, cat: Catalog, params: URLSearchParams): Page {
  const { L } = c, types: Record<string, string> = { contact: L('Genel mesaj', 'General message'), suggest_store: L('Mağaza önerisi', 'Store suggestion'), wrong_info: L('Yanlış bilgi', 'Wrong information'), broken_link: L('Bozuk bağlantı', 'Broken link'), review_report: L('Yorum şikâyeti', 'Review complaint'), review_appeal: L('Yorum kararına itiraz', 'Appeal a review decision'), privacy: L('Kişisel veri talebi', 'Personal data request') };
  const type = params.get('tur') && params.get('tur')! in types ? params.get('tur')! : 'contact', s = cat.bySlug(params.get('magaza') ?? '');
  return { title: L('İletişim', 'Contact'), index: params.size === 0, body: html`<div class="narrow"><h1>${L('İletişim', 'Contact')}</h1><p>${L('Mesajınız yönetim kuyruğuna düşer ve bir takip numarası alırsınız.', 'Your message goes to our queue and you get a tracking number.')}</p>${s ? html`<p class="tag">${s.name}</p>` : ''}
<form class="stack" data-ticket><input type="hidden" name="storeId" value="${s?.id ?? ''}"><input type="hidden" name="dealId" value="${params.get('firsat') ?? ''}"><input type="hidden" name="reviewId" value="${params.get('yorum') ?? ''}">
<label>${L('Konu', 'Topic')}<select name="type">${Object.entries(types).map(([k, v]) => html`<option value="${k}"${attr('selected', k === type)}>${v}</option>`)}</select></label>
<label>${L('Mesaj', 'Message')}<textarea name="message" required minlength="10" maxlength="4000" rows="6"></textarea></label><label>${L('İlgili adres (isteğe bağlı)', 'Related URL (optional)')}<input name="url" type="url" placeholder="https://" maxlength="600"></label>
<label>${L('Adınız (isteğe bağlı)', 'Name (optional)')}<input name="name" maxlength="80" autocomplete="name"></label><label>${L('E-posta (yanıt isterseniz)', 'Email (if you want a reply)')}<input name="email" type="email" maxlength="200" autocomplete="email"></label>
<p class="error" role="alert" data-error hidden></p><button class="btn primary">${L('Gönder', 'Send')}</button></form><div data-ticket-done role="status" hidden></div>
<h2>${L('Takip', 'Track')}</h2><form class="row" action="${c.url('/takip')}"><label class="grow">${L('Takip numarası', 'Tracking number')}<input name="no" required maxlength="20" autocomplete="off"></label><button class="btn">${L('Sorgula', 'Check')}</button></form></div>` };
}
export function trackPage(c: Ctx, ref: string, t: { status: string; outcome: string; updated_at: number } | undefined): Page {
  const { L } = c, st: Record<string, string> = { new: L('Alındı', 'Received'), in_progress: L('İnceleniyor', 'In progress'), resolved: L('Sonuçlandı', 'Resolved'), rejected: L('Kabul edilmedi', 'Declined') };
  return { title: L('Başvuru takibi', 'Track request'), body: html`<div class="narrow"><h1>${L('Başvuru takibi', 'Track request')}</h1>${t ? html`<p><b>${ref}</b>: ${st[t.status]}</p><p class="muted">${formatDateTime(t.updated_at, c.lang)}</p>${t.outcome ? html`<p class="pre">${t.outcome}</p>` : ''}` : empty(L('Kayıt bulunamadı', 'Not found'), L('Takip numarasını kontrol edin.', 'Check the tracking number.'))}<p><a href="${c.url('/iletisim')}">${L('İletişim', 'Contact')}</a></p></div>` };
}
export function howPage(c: Ctx): Page {
  const { L } = c;
  return { title: L('Bilgiler nasıl doğrulanıyor?', 'How we verify'), index: true, body: html`<div class="prose"><h1>${L('Bilgiler nasıl doğrulanıyor?', 'How we verify')}</h1>
<p>${L('Her koşul ayrı kontrol edilir. Editör bilgiyi mağazanın kendi sayfasında görür; kaynağı, kontrol tarihini ve yeniden kontrol tarihini kaydeder.', 'Each term is checked separately. An editor sees it on the store’s own page and records the source, check date and re-check date.')}</p>
<h2>${L('İşaretler', 'Labels')}</h2><ul><li><b>${L('Kontrol edildi', 'Checked')}</b>: ${L('yalnızca o alan için geçerlidir. Adresin kontrol edilmesi kargo koşulunun da kontrol edildiği anlamına gelmez.', 'applies to that field only. A checked address does not mean checked shipping terms.')}</li><li><b>${L('Yeniden kontrol gerekli', 'Needs re-check')}</b>: ${L('tarihi geçmiştir; filtre ve sıralamada kullanılmaz.', 'is out of date; not used in filters or sorting.')}</li><li><b>${L('Doğrulanmadı / Bilinmiyor', 'Unverified / Unknown')}</b>: ${L('elimizde kaynaklı bilgi yoktur.', 'we have no sourced information.')}</li></ul>
<h2>${L('Puanlar ve bildirimler', 'Ratings and feedback')}</h2><p>${L('Puan yalnızca yayındaki kullanıcı yorumlarının ortalamasıdır. “Çalıştı / Çalışmadı” kullanıcı bildirimidir; 20 bildirimden az ise yüzde göstermeyiz.', 'Ratings average published user reviews only. “Worked / Did not work” is user feedback; below 20 votes we show no percentage.')}</p>
<h2>${L('Sıralama', 'Ranking')}</h2><p>${L('Ödeme sıralamayı değiştirmez. Sponsorlu ve editör seçimi içerikler etiketlidir; “Önerilen” sıralama önce editör seçimlerini, sonra geçerli fırsatı olanları ve daha çok bilgisi kontrol edilmiş mağazaları gösterir.', 'Payment does not affect ranking. Sponsored and editor’s-pick items are labelled; “Recommended” lists editor’s picks first, then stores with active deals and more checked details.')}</p>
<h2>${L('Fiyatlar', 'Prices')}</h2><p>${L('Canlı ürün fiyatı göstermiyoruz. Ürün aramasını seçtiğiniz dış sitede açarız.', 'We do not show live prices. Product searches open on the external site you choose.')}</p></div>` };
}
export function privacyPage(c: Ctx): Page {
  const { L } = c, op = c.config.contactName;
  return { title: L('Gizlilik', 'Privacy'), index: true, body: html`<div class="prose"><h1>${L('Gizlilik', 'Privacy')}</h1><p class="note">${icon('info')}${L('Taslak metindir. İşletme ve hukuk uzmanı tarafından kesinleştirilecektir.', 'Draft text, to be finalised by the operator and legal counsel.')}</p>
<p>${L('Veri sorumlusu', 'Data controller')}: ${op || L('henüz belirtilmedi', 'not stated yet')}</p>
<h2>${L('Cihazınızda kalanlar', 'Kept on your device')}</h2><p>${L('Tema, dil, misafir favorileri, karşılaştırma listesi ve son baktıklarınız tarayıcınızda tutulur.', 'Theme, language, guest favourites, comparison list and recently viewed stores stay in your browser.')}</p>
<h2>${L('Sunucuda tutulanlar', 'Kept on the server')}</h2><p>${L('Hesap açarsanız e-posta, görünen ad, parola özeti, favoriler ve yorumlar; güvenlik için oturumun IP adresi ve tarayıcı bilgisi. Başvurularda yazdığınız mesaj ve isterseniz iletişim bilginiz. Kupon bildiriminde rastgele bir cihaz kimliği.', 'If you create an account: email, display name, password hash, favourites and reviews, plus session IP and browser for security. For requests: your message and optional contact details. For coupon feedback: a random device id.')}</p>
<h2>${L('Ölçüm', 'Measurement')}</h2><p>${L('Yalnızca günlük toplam sayılar tutulur. Arama metni, kişi veya IP kaydedilmez.', 'We only keep daily totals. No search text, person or IP is recorded.')}</p>
<h2>${L('Haklarınız', 'Your rights')}</h2><p>${L('Profil sayfasından verinizi indirebilir ve hesabınızı silebilirsiniz.', 'You can download your data and delete your account from your profile.')} <a href="${c.url('/iletisim?tur=privacy')}">${L('Kişisel veri talebi gönder', 'Send a data request')}</a></p></div>` };
}
export function errorPage(c: Ctx, status: number, title: string, text: string): Page {
  void status;
  return { title, body: empty(title, text, html`<p class="row center"><a class="btn primary" href="${c.url('/')}">${c.L('Ana sayfa', 'Home')}</a><a class="btn" href="${c.url('/magazalar')}">${c.L('Mağazalar', 'Stores')}</a></p>`) };
}
export { endToLastDay, dayStart, kurusToInput, tx };
