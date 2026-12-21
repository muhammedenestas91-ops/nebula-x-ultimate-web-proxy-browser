// Paylaşılan görünüm parçaları (sunucu). Tüm dinamik değerler esc() ile kaçışlanır.
import { esc } from '../../shared/text.ts';
import { t, type Lang } from '../../shared/i18n.ts';
import { icon, type IconName } from '../../shared/icons.gen.ts';
import { FACT_LABELS, EXCEPTION_LABELS, factState, formatFactValue, paymentLabel, usable, type FactField, type PublicFact } from '../../shared/facts.ts';
import type { PublicCategory, PublicDeal, PublicStore } from '../../shared/catalog.ts';
import { copyableCode, endsTodayIstanbul, feedbackSummary } from '../../shared/deals.ts';
import { formatDate, lastDayFromEndExclusive } from '../../shared/time.ts';
import { formatKurus } from '../../shared/money.ts';
import { hostOf } from '../../shared/urls.ts';

export function monogram(s: Pick<PublicStore, 'id' | 'name'>, size: 'sm' | 'lg' = 'sm'): string {
  const letters = s.name.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toLocaleUpperCase('tr-TR') || '?';
  return `<span class="mono mono--${size} b-${esc(s.id)}" aria-hidden="true">${esc(letters)}</span>`;
}

export function displayHost(url: string): string {
  return (hostOf(url) ?? url).replace(/^www\./, '');
}

/** Dış bağlantı: yeni sekme, güvenli nitelikler, gideceği alan adı açıkça yazılı. */
export function outLink(href: string, label: string, lang: Lang, opts: { cls?: string; event?: string; dim?: string; hideHost?: boolean; context?: string } = {}): string {
  return `<a class="${opts.cls ?? 'btn btn--primary'}" href="${esc(href)}" target="_blank" rel="noopener noreferrer external"${opts.event ? ` data-event="${esc(opts.event)}" data-dim="${esc(opts.dim ?? '')}"` : ''}>`
    + `<span>${esc(label)}</span>${icon('external-link')}${opts.hideHost ? '' : `<span class="out-host">${esc(displayHost(href))}</span>`}<span class="sr-only">${opts.context ? `: ${esc(opts.context)}` : ''} ${esc(t(lang, 'opens_new_tab'))}</span></a>`;
}

export function stateChip(f: PublicFact | undefined, now: string, lang: Lang): string {
  const st = factState(f, now);
  const label = st === 'verified' ? t(lang, 'verified') : st === 'stale' ? t(lang, 'stale') : st === 'unverified' ? t(lang, 'unverified') : t(lang, 'unknown');
  return `<span class="chip chip--${st}">${esc(label)}</span>`;
}

/** Değer + açıklanabilir doğrulama rozeti (details/summary: JS gerekmez, klavyeyle açılır). */
export function factDetail(field: FactField, f: PublicFact | undefined, now: string, lang: Lang): string {
  const st = factState(f, now);
  const value = st === 'verified' || st === 'stale' ? formatFactValue(field, f!.value, lang) : null;
  const valueHtml = value ? `<span class="fact__value${st === 'stale' ? ' is-stale' : ''}">${esc(value)}</span>` : `<span class="fact__value is-unknown">${esc(t(lang, st === 'unverified' ? 'unverified' : 'unknown'))}</span>`;
  let explain: string;
  if (st === 'verified' || st === 'stale') {
    const checked = f!.checkedAt ? formatDate(f!.checkedAt, lang) : '?';
    const due = f!.recheckDue ? formatDate(f!.recheckDue, lang) : '?';
    explain = lang === 'tr'
      ? `${esc(FACT_LABELS[field].tr)} bilgisi ${esc(checked)} tarihinde editör tarafından aşağıdaki kaynaktan kontrol edildi. ${st === 'stale' ? `Yeniden kontrol tarihi (${esc(due)}) geçti; bu bilgi filtre ve sıralamada kesin bilgi olarak kullanılmıyor.` : `Bir sonraki kontrol: ${esc(due)}.`} Bu rozet yalnızca bu alanı kapsar; mağazanın diğer koşulları ayrı kontrol edilir.`
      : `The ${esc(FACT_LABELS[field].en.toLowerCase())} was checked by an editor on ${esc(checked)} against the source below. ${st === 'stale' ? `The re-check date (${esc(due)}) has passed, so it is not used as a definite fact in filters or ranking.` : `Next check: ${esc(due)}.`} This badge covers this field only.`;
    if (f!.sourceUrl) explain += ` <a href="${esc(f!.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(t(lang, 'source'))}: ${esc(displayHost(f!.sourceUrl))}</a>`;
  } else {
    explain = lang === 'tr' ? 'Bu bilgi henüz bir editör tarafından kaynağından doğrulanmadı. Kesin bilgi için mağazanın kendi sayfasını kontrol edin.' : 'This has not yet been verified by an editor. Check the store’s own page for definite information.';
  }
  const exc = (st === 'verified' || st === 'stale') && f!.exceptions.length
    ? `<ul class="fact__exceptions">${f!.exceptions.map((e) => `<li><strong>${esc(EXCEPTION_LABELS[e.type]?.[lang] ?? e.type)}:</strong> ${esc(lang === 'en' && e.en ? e.en : e.tr)}</li>`).join('')}</ul>` : '';
  return `<div class="fact" data-field="${field}"><dt>${esc(FACT_LABELS[field][lang])}</dt><dd>${valueHtml}${exc}
    <details class="badge-help"><summary>${stateChip(f, now, lang)}<span class="sr-only"> — ${lang === 'tr' ? 'ne anlama geliyor?' : 'what does this mean?'}</span></summary><p>${explain}</p></details></dd></div>`;
}

export function categoryName(cats: PublicCategory[], id: string | undefined, lang: Lang): string {
  const c = cats.find((x) => x.id === id);
  return c ? c.name[lang] : '';
}

function cardFact(field: FactField, s: PublicStore, now: string, lang: Lang): string {
  const f = s.facts[field];
  const st = factState(f, now);
  const v = st === 'verified' ? formatFactValue(field, f!.value, lang) : null;
  return `<li><span class="kv__k">${esc(FACT_LABELS[field][lang])}</span> <span class="kv__v${v ? '' : ' is-unknown'}">${esc(v ?? t(lang, st === 'stale' ? 'stale' : st === 'unverified' ? 'unverified' : 'unknown'))}</span></li>`;
}

/** Kategori → simge. Kapak görseli yoksa da kart boş görünmez. */
const CATEGORY_ICONS: Record<string, IconName> = {
  pazaryerleri: 'shopping-bag', elektronik: 'cpu', moda: 'shirt', 'ev-mobilya': 'sofa', supermarket: 'shopping-cart', kozmetik: 'flower-2',
  spor: 'dumbbell', 'anne-bebek': 'baby', 'kitap-hobi': 'book-open', 'ayakkabi-canta': 'footprints', 'yapi-bahce': 'hammer', petshop: 'paw-print',
};
export const categoryIcon = (id: string | undefined): IconName => (id && CATEGORY_ICONS[id]) || 'store';

export function storeCard(s: PublicStore, cats: PublicCategory[], now: string, lang: Lang, dealCountN = 0): string {
  const catId = s.categories[0];
  const cat = categoryName(cats, catId, lang);
  const feat = s.featured === 'sponsored' ? `<span class="tag tag--sponsored">${esc(t(lang, 'featured_sponsored'))}</span>` : s.featured === 'editor_pick' ? `<span class="tag tag--pick">${icon('star')}${esc(t(lang, 'featured_editor'))}</span>` : '';
  const pay = usable(s.facts.payment_methods as PublicFact<'payment_methods'> | undefined, now);
  const avg = s.rating.avg;
  return `<article class="store-card b-${esc(s.id)}" data-store-id="${esc(s.id)}" data-cats="${esc(s.categories.join(' '))}">
  <div class="cover cover--${esc(catId ?? 'none')}">
    <div class="cover__top">${feat}${dealCountN ? `<a class="tag tag--deal" href="/magaza/${esc(s.id)}#firsatlar">${icon('ticket-percent')}${dealCountN} ${esc(lang === 'tr' ? 'fırsat' : dealCountN === 1 ? 'deal' : 'deals')}</a>` : ''}
      <span class="cover__actions"><button type="button" class="coverbtn" data-compare="${esc(s.id)}" aria-pressed="false" aria-label="${esc(t(lang, 'add_compare'))}: ${esc(s.name)}">${icon('scale')}</button><button type="button" class="coverbtn coverbtn--fav" data-fav="${esc(s.id)}" aria-pressed="false" aria-label="${esc(t(lang, 'add_fav'))}: ${esc(s.name)}">${icon('heart')}</button></span></div>
    <div class="cover__id">${monogram(s)}<div><h3><a href="/magaza/${esc(s.id)}" class="stretch">${esc(s.name)}</a></h3><p>${esc(cat)}</p></div></div>
  </div>
  <div class="store-card__body">
    <p class="store-card__rating">${avg == null ? `<span class="muted">${esc(t(lang, 'no_reviews'))}</span>` : `${icon('star', 'icon icon--star')}<strong>${avg.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-GB')}</strong> <span class="muted">(${s.rating.count})</span><span class="sr-only"> / 5</span>`}<span class="muted store-card__host">${esc(displayHost(s.url))}</span></p>
    <p class="store-card__desc">${esc(s.desc[lang])}</p>
    <ul class="kv">${cardFact('shipping', s, now, lang)}${cardFact('returns', s, now, lang)}${cardFact('delivery', s, now, lang)}</ul>
    ${pay ? `<ul class="paytags" aria-label="${esc(t(lang, 'payment'))}">${pay.codes.filter((x) => x !== 'card').map((x) => `<li>${esc(paymentLabel(x, lang))}</li>`).join('')}</ul>` : ''}
    <div class="store-card__foot"><a class="btn btn--soft btn--sm" href="/magaza/${esc(s.id)}">${lang === 'tr' ? 'İncele' : 'Details'}<span class="sr-only">: ${esc(s.name)}</span></a>${outLink(s.url, t(lang, 'visit_site'), lang, { cls: 'btn btn--primary btn--sm', event: 'outbound_store', dim: s.id, hideHost: true, context: s.name })}</div>
  </div>
</article>`;
}

export function dealKindLabel(d: PublicDeal, lang: Lang): string {
  return t(lang, d.kind === 'code' ? 'kind_code' : d.kind === 'auto_cart' ? 'kind_auto_cart' : d.kind === 'free_shipping' ? 'kind_free_shipping' : 'kind_general');
}

export function discountLabel(d: PublicDeal, lang: Lang): string | null {
  if (d.discountType === 'percent' && d.discountValue != null) return `%${d.discountValue / 100}${lang === 'tr' ? ' indirim' : ' off'}`;
  if (d.discountType === 'fixed' && d.discountValue != null) return `${formatKurus(d.discountValue, lang)}${lang === 'tr' ? ' indirim' : ' off'}`;
  if (d.discountType === 'free_shipping') return t(lang, 'kind_free_shipping');
  return null;
}

export function conditionChips(d: PublicDeal, lang: Lang): string {
  const c = d.conditions;
  const chips: string[] = [];
  if (c.newMembersOnly) chips.push(lang === 'tr' ? 'Yalnız yeni üyeler' : 'New members only');
  if (c.bank) chips.push(`${lang === 'tr' ? 'Banka' : 'Bank'}: ${c.bank}`);
  if (c.appOnly) chips.push(lang === 'tr' ? 'Yalnız uygulamada' : 'App only');
  if (c.brandsOrCategories) chips.push(`${lang === 'tr' ? 'Kapsam' : 'Scope'}: ${c.brandsOrCategories}`);
  if (c.sellerScope === 'store_only') chips.push(lang === 'tr' ? 'Yalnız mağazanın kendi ürünleri' : 'Store’s own items only');
  if (c.sellerScope === 'some_sellers') chips.push(lang === 'tr' ? 'Yalnız bazı satıcılar' : 'Some sellers only');
  if (c.stackable === false) chips.push(lang === 'tr' ? 'Başka indirimle birleşmez' : 'Cannot be combined');
  if (c.stackable === true) chips.push(lang === 'tr' ? 'Diğer indirimlerle birleşebilir' : 'Can be combined');
  return chips.length ? `<ul class="chips">${chips.map((x) => `<li class="chip">${esc(x)}</li>`).join('')}</ul>` : '';
}

export function endsLabel(d: PublicDeal, now: string, lang: Lang): string {
  if (d.endsAt) {
    if (endsTodayIstanbul(d, now)) return `<span class="ends ends--today">${icon('clock')}${esc(t(lang, 'ends_today'))}</span>`;
    return `<span class="ends">${icon('calendar')}${esc(t(lang, 'ends'))}: <time datetime="${esc(lastDayFromEndExclusive(d.endsAt))}">${esc(formatDate(new Date(new Date(d.endsAt).getTime() - 1).toISOString(), lang))}</time></span>`;
  }
  return `<span class="ends">${icon('calendar')}${esc(t(lang, 'open_ended'))}</span>`;
}

export function codeBox(d: PublicDeal, lang: Lang): string {
  const code = copyableCode(d);
  if (!code) return `<p class="nocode">${icon('check')}${esc(t(lang, 'no_code_needed'))}</p>`;
  return `<div class="codebox"><code class="codebox__code" translate="no">${esc(code)}</code>
    <button type="button" class="codebox__btn" data-copy="${esc(code)}" data-deal="${esc(d.id)}">${icon('copy')}<span>${esc(t(lang, 'copy_code'))}</span></button>
    <input class="codebox__fallback" type="text" readonly value="${esc(code)}" aria-label="${esc(t(lang, 'kind_code'))}" hidden></div>`;
}

export function feedbackBlock(d: PublicDeal, lang: Lang): string {
  const s = feedbackSummary(d.feedback.worked, d.feedback.failed);
  const sample = s.total === 0
    ? (lang === 'tr' ? 'Henüz kullanıcı bildirimi yok.' : 'No user reports yet.')
    : `${s.total} ${t(lang, 'feedback_count')}${d.feedback.lastAt ? ` · ${lang === 'tr' ? 'son' : 'last'}: ${formatDate(d.feedback.lastAt, lang)}` : ''}${s.ratio == null ? (lang === 'tr' ? ' · oran için yeterli bildirim yok' : ' · not enough reports for a rate') : ''}`;
  return `<div class="feedback" data-feedback="${esc(d.id)}">
    <span class="feedback__q">${lang === 'tr' ? 'Bu kampanya sizin için çalıştı mı?' : 'Did this work for you?'}</span>
    <button type="button" class="votebtn" data-vote="1" aria-pressed="false">${icon('check')}${esc(t(lang, 'worked'))} <span class="n">${d.feedback.worked}</span></button>
    <button type="button" class="votebtn" data-vote="0" aria-pressed="false">${icon('x')}${esc(t(lang, 'not_worked'))} <span class="n">${d.feedback.failed}</span></button>
    <p class="muted feedback__meta">${esc(sample)}</p></div>`;
}

export function dealCard(d: PublicDeal, store: PublicStore | undefined, now: string, lang: Lang, opts: { calc?: boolean } = {}): string {
  const disc = discountLabel(d, lang);
  const meta: string[] = [];
  if (d.minCartKurus != null) meta.push(`<li><span class="kv__k">${esc(t(lang, 'min_cart'))}</span> <span class="kv__v">${esc(formatKurus(d.minCartKurus, lang))}</span></li>`);
  if (d.maxDiscountKurus != null) meta.push(`<li><span class="kv__k">${esc(t(lang, 'max_discount'))}</span> <span class="kv__v">${esc(formatKurus(d.maxDiscountKurus, lang))}</span></li>`);
  if (d.lastCheckedAt) meta.push(`<li><span class="kv__k">${esc(t(lang, 'last_checked'))}</span> <span class="kv__v">${esc(formatDate(d.lastCheckedAt, lang))}</span></li>`);
  return `<article class="deal-card b-${esc(d.storeId)}" data-deal-id="${esc(d.id)}" data-store="${esc(d.storeId)}" data-ends-at="${esc(d.endsAt ?? '')}" data-review-due="${esc(d.reviewDue ?? '')}" data-kind="${d.kind}">
  <div class="deal-card__head">${store ? `${monogram(store)}<a class="deal-card__store" href="/magaza/${esc(store.id)}">${esc(store.name)}</a>` : ''}<span class="deal-card__disc">${esc(disc ?? dealKindLabel(d, lang))}</span></div>
  <h3><a href="/firsat/${esc(d.slug)}">${esc(d.title[lang])}</a></h3>
  ${d.terms[lang] ? `<p class="deal-card__terms">${esc(d.terms[lang])}</p>` : ''}
  ${conditionChips(d, lang)}
  <ul class="kv kv--row">${meta.join('')}</ul>
  <div class="deal-card__bottom">
    ${codeBox(d, lang)}
    ${feedbackBlock(d, lang)}
    ${opts.calc && d.discountType !== 'other' ? `<label class="addcalc"><input type="checkbox" data-calc="${esc(d.id)}"> ${esc(t(lang, 'cart_calc'))}</label>` : ''}
    <div class="deal-card__foot"><div class="deal-card__ends">${endsLabel(d, now, lang)}</div>${outLink(d.targetUrl, t(lang, 'go_to_store'), lang, { cls: 'golink', event: 'outbound_store', dim: d.storeId })}</div>
  </div>
</article>`;
}

export function emptyState(title: string, body: string, actions = ''): string {
  return `<div class="empty">${icon('info')}<h2>${esc(title)}</h2><p>${body}</p>${actions}</div>`;
}

export function breadcrumbs(items: { href?: string; label: string }[], lang: Lang): string {
  return `<nav class="crumbs" aria-label="${lang === 'tr' ? 'Konum' : 'Breadcrumb'}"><ol>${items.map((i, n) => `<li>${i.href && n < items.length - 1 ? `<a href="${esc(i.href)}">${esc(i.label)}</a>` : `<span aria-current="page">${esc(i.label)}</span>`}</li>`).join('')}</ol></nav>`;
}
