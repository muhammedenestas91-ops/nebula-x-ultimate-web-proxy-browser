// VitrinTR özgün arayüzü (v3.2 işaretlemesi ve etkileşimleri), v4 sunucusuna bağlı.
// Kurallar (süre, arama, filtre, sıralama, sepet) sunucuyla aynı src/shared modüllerinden gelir.
import { drop, migrateLegacy, read, write } from '../client/store.ts';
import { api, auth, GUEST, mergeGuestFavs, track } from '../client/api.ts';
import { initPwa, install, offlineText } from '../client/pwa.ts';
import { makeDoc, search } from '../shared/search.ts';
import { compareStores } from '../shared/sort.ts';
import { bestStores, filterChecks, freshness, freshValue, PAYMENT_LABELS, termText } from '../shared/terms.ts';
import { TERM_FIELDS } from '../shared/types.ts';
import { endsToday, successRate } from '../shared/deals.ts';
import { basket } from '../shared/basket.ts';
import { formatTry, parseTry } from '../shared/money.ts';
import { formatDate } from '../shared/time.ts';
import { bareHost, fillSearch, PRICE_ENGINES } from '../shared/urls.ts';
import { ARIA_EN, I18N } from './i18n.js';
import { art, createIcons, escapeHtml, faviconUrl, fallbackImg, renderStoreLogo, safeHexColor, safeHttpsUrl, showMonogramFallback, verifyLogoElement, verifyLogosIn } from './art.js';

const boot = JSON.parse(document.getElementById('katalog').textContent);
const $ = id => document.getElementById(id);
const migrated = migrateLegacy();

// ------------------------------------------------------------
// 1. DURUM
// ------------------------------------------------------------
const ENGINE_COLORS = { akakce: '#1E66B2', cimri: '#0082E6', epey: '#E11D48' };
const MARKETPLACES = ['trendyol', 'hepsiburada', 'amazon-tr', 'n11'];
const NO_FILTERS = { minVitrin: 0, delivery: 'all', returns: 'all', payment: 'all', freeShipping: 'all', hasActiveCoupon: false, featuredOnly: false, verifiedOnly: false };
let searchDebounceTimer = null;
let toastTimer = null;

const state = {
    lang: /^\/en(\/|$)/.test(location.pathname) ? 'en' : 'tr',
    settings: boot.site, categories: [], stores: [], deals: [],
    me: GUEST, meReady: false,
    compareIds: read('compare', []).map(x => x.id),
    reviews: {}, // mağaza kimliği → { status, items }
    query: '', activeCat: 'all', favOnly: false, sort: 'popular', filters: { ...NO_FILTERS },
    visibleLimit: 24, dealsExpanded: false, showExpiredDeals: false,
    activeStoreId: null, focusDealId: null, lastScrollY: 0,
    editingReviewId: null, selectedStar: 0, reviewSort: 'newest', profileTab: 'favorites',
    compareDiff: false, basketRaw: '',
    acActiveIndex: -1, acSource: null, usedFuzzy: false, unknownExcluded: 0
};
const t = key => (I18N[state.lang] && I18N[state.lang][key]) || I18N.tr[key] || key;
const L = (tr, en) => (state.lang === 'en' ? en : tr);
const href = p => (state.lang === 'en' ? (p === '/' ? '/en' : '/en' + p) : p);
const storeById = id => state.stores.find(s => s.id === id);
const tx = v => v[state.lang] || v.tr;

// Sunucu saati: süre kararlarında cihaz saatine güvenilmez.
let clock = document.documentElement.dataset.cachedAt ? { server: Date.now(), at: performance.now() } : { server: boot.now, at: 0 };
const now = () => clock.server + (performance.now() - clock.at);
let catalogAt = document.documentElement.dataset.cachedAt ? 0 : Date.now();

let docs = new Map(), catDocs = [], dataRev = 0;
function hydrateCatalog(p) {
    state.settings = p.site;
    state.categories = p.categories.map(c => ({ ...c, tr: c.name.tr, en: c.name.en }));
    state.stores = p.stores.map(s => ({ ...s, category: s.categories[0] }));
    state.deals = p.deals;
    const byId = new Map(state.categories.map(c => [c.id, c]));
    docs = new Map(state.stores.map(s => [s.id, makeDoc(s.id, s.name, s.domain, [...s.tags, ...s.categories.flatMap(id => { const c = byId.get(id); return c ? [c.tr, c.en, c.keywords] : []; })])]));
    catDocs = state.categories.map(c => makeDoc(c.id, c[state.lang], '', [c.tr, c.en, c.keywords]));
    art.remote = p.site.photos;
    dataRev++;
}

const isDealExpired = d => d.expired || (d.validUntil != null && now() >= d.validUntil);
const getActiveStoreDeals = storeId => state.deals.filter(d => d.storeId === storeId && !isDealExpired(d));
let expiryTimer = 0;
/** Bir fırsatın süresi sayfa açıkken dolarsa ekran kendiliğinden düzelir. */
function armExpiry() {
    clearTimeout(expiryTimer);
    const next = Math.min(...state.deals.filter(d => !isDealExpired(d) && d.validUntil).map(d => d.validUntil));
    if (!Number.isFinite(next)) return;
    expiryTimer = setTimeout(() => { if (now() >= next) { dataRev++; renderAll(); refreshStoreModal(); } armExpiry(); }, Math.min(Math.max(next - now() + 50, 250), 2_000_000_000));
}
async function refreshCatalog() {
    try {
        const r = await api('GET', '/api/v1/catalog');
        clock = { server: r.now, at: performance.now() };
        catalogAt = Date.now();
        hydrateCatalog(r);
        applySiteSettings(); renderAll(); refreshStoreModal(); armExpiry();
    } catch { /* çevrimdışı: eldeki kopya gösterilir */ }
}

// ------------------------------------------------------------
// 2. OTURUM
// ------------------------------------------------------------
function getUser() {
    const u = state.me.user;
    if (!u) return null;
    const w = u.name.trim().split(/\s+/);
    return { ...u, first: w.length > 1 ? w.slice(0, -1).join(' ') : w[0], last: w.length > 1 ? w.at(-1) : '' };
}
const initials = u => ((u.first[0] || 'V') + (u.last[0] || '')).toLocaleUpperCase('tr');
const favIds = () => (state.me.user ? state.me.favorites : read('favs', []));
async function loadMe() {
    try { state.me = await api('GET', '/api/v1/me'); state.meReady = true; } catch { state.me = GUEST; }
}
function afterMe() {
    renderHeaderUser(); syncCardButtons(); renderDealsSection();
    if (state.favOnly) renderStores();
    refreshStoreModal();
}

// ------------------------------------------------------------
// 3. DOM YARDIMCILARI
// ------------------------------------------------------------
/** CSP satır içi stil özniteliğine izin vermez; şablondaki data-css burada uygulanır. */
function paint(root) {
    root.querySelectorAll('[data-css]').forEach(el => { el.style.cssText = el.dataset.css; el.removeAttribute('data-css'); });
    verifyLogosIn(root);
    createIcons(root);
}
function focusKey(root) {
    const a = document.activeElement;
    if (!a || a === document.body || !root.contains(a)) return null;
    if (a.id) return '#' + CSS.escape(a.id);
    if (!a.dataset.action) return null;
    return ['action', 'id', 'value', 'vote', 'key', 'tab'].map(k => (a.dataset[k] != null ? `[data-${k}="${CSS.escape(a.dataset[k])}"]` : '')).join('');
}
/** İçeriği yeniler, klavye odağını aynı düğmede tutar. */
function setHtml(root, html) {
    const key = focusKey(root);
    root.innerHTML = html;
    paint(root);
    if (key) { const el = root.querySelector(key); if (el) el.focus({ preventScroll: true }); }
}
async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
const setErr = (id, m) => { const el = $(id); el.textContent = m || ''; el.classList.toggle('hidden', !m); };
async function busy(form, errId, run) {
    const b = form.querySelector('button[type=submit]');
    if (b.disabled) return;
    b.disabled = true; setErr(errId, '');
    try { await run(); } catch (e) { setErr(errId, e.message); } finally { b.disabled = false; }
}

function showToast(msg, isError = false) {
    const el = $('toast'), box = $('toastBox');
    box.textContent = msg;
    box.className = isError
        ? 'px-4 py-3 rounded-xl bg-red-700 text-white text-xs font-semibold shadow-2xl flex items-center gap-2'
        : 'px-4 py-3 rounded-xl bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-semibold shadow-2xl flex items-center gap-2';
    el.classList.remove('translate-y-24', 'opacity-0', 'pointer-events-none');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('translate-y-24', 'opacity-0', 'pointer-events-none'), Math.max(3200, msg.length * 65));
}
const storageFail = () => showToast(L('Tarayıcı depolaması kapalı veya dolu; tercih kaydedilemedi.', 'Browser storage is off or full; not saved.'), true);

// ------------------------------------------------------------
// 4. PENCERELER
// ------------------------------------------------------------
const FOCUSABLE_SELECTOR = [
    'a[href]:not([tabindex="-1"])',
    'button:not([disabled]):not([tabindex="-1"])',
    'input:not([disabled]):not([type="hidden"]):not(.hp-field):not([tabindex="-1"])',
    'select:not([disabled]):not([tabindex="-1"])',
    'textarea:not([disabled]):not([tabindex="-1"])',
    '[tabindex]:not([tabindex="-1"])'
].join(',');
const modalStack = [];
function getVisibleFocusables(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(el => {
        if (el.offsetParent === null && getComputedStyle(el).position !== 'fixed') return false;
        return !el.closest('.hidden');
    });
}
/** Yalnızca en üstteki pencere etkileşime açıktır. */
function syncInert() {
    const top = modalStack.at(-1)?.id;
    $('page').inert = Boolean(top);
    modalStack.forEach(m => { $(m.id).inert = m.id !== top; });
}
function registerModalOpen(modalId) {
    const el = $(modalId);
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const i = modalStack.findIndex(m => m.id === modalId);
    const old = i > -1 ? modalStack.splice(i, 1)[0] : null;
    modalStack.push({ id: modalId, prevFocus: old ? old.prevFocus : prev });
    syncInert();
    if (el.contains(document.activeElement)) return;
    requestAnimationFrame(() => {
        const list = getVisibleFocusables(el), field = list.find(x => x.matches('input, textarea'));
        const first = modalId === 'authModal' && field ? field : list[0];
        if (first) first.focus();
    });
}
function registerModalClose(modalId) {
    const i = modalStack.findIndex(m => m.id === modalId);
    if (i === -1) return;
    const [entry] = modalStack.splice(i, 1);
    $(modalId).inert = false;
    syncInert();
    const back = entry.prevFocus && document.contains(entry.prevFocus) ? entry.prevFocus : null;
    if (back) requestAnimationFrame(() => back.focus({ preventScroll: true }));
}
function handleModalFocusTrap(e) {
    if (e.key !== 'Tab' || !modalStack.length) return;
    const top = modalStack[modalStack.length - 1];
    const container = document.getElementById(top.id);
    if (!container || container.classList.contains('hidden')) return;
    const focusables = getVisibleFocusables(container);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
        if (document.activeElement === first || !container.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
        }
    } else {
        if (document.activeElement === last || !container.contains(document.activeElement)) {
            e.preventDefault();
            first.focus();
        }
    }
}
function openModal(id) {
    const m = $(id);
    m.classList.remove('hidden');
    m.classList.add('flex');
    registerModalOpen(id);
}
function closeModal(id) {
    const m = $(id);
    if (m.classList.contains('hidden')) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
    registerModalClose(id);
    if (id === 'compareModal') leaveOverlay();
}
const isOpen = id => !$(id).classList.contains('hidden');

// ------------------------------------------------------------
// 5. ADRESLER: her durum paylaşılabilir ve geri düğmesiyle dönülebilir
// ------------------------------------------------------------
const hasListState = () => state.query.trim() || state.sort !== 'popular' || Object.keys(NO_FILTERS).some(k => state.filters[k] !== NO_FILTERS[k]);
function listUrl() {
    const p = new URLSearchParams(), f = state.filters, cat = state.categories.find(c => c.id === state.activeCat);
    if (state.query.trim()) p.set('q', state.query.trim());
    if (cat && state.favOnly) p.set('kat', cat.slug);
    if (f.payment !== 'all') p.set('odeme', f.payment);
    if (f.returns !== 'all') p.set('iade', f.returns);
    if (f.delivery !== 'all') p.set('teslimat', f.delivery);
    if (f.freeShipping !== 'all') p.set('kargo', f.freeShipping === 'always' ? 'free' : f.freeShipping);
    if (f.minVitrin) p.set('puan', String(f.minVitrin));
    if (f.hasActiveCoupon) p.set('firsat', '1');
    if (f.featuredOnly) p.set('secim', '1');
    if (f.verifiedOnly) p.set('kontrollu', '1');
    if (state.sort !== 'popular') p.set('sirala', state.sort);
    const base = state.favOnly ? '/favoriler' : cat ? `/kategori/${cat.slug}` : p.size ? '/magazalar' : '/';
    return href(base) + (p.size ? `?${p}` : '');
}
function setUrl(url, push, st = null) {
    if (location.pathname + location.search === url && !location.hash) return;
    history[push ? 'pushState' : 'replaceState'](st, '', url);
}
const syncListUrl = (push = false) => { if (!state.activeStoreId && !isOpen('compareModal')) setUrl(listUrl(), push); updateDocumentTitle(); };
/** Mağaza veya karşılaştırma penceresi kapanınca listenin adresine döner. */
function leaveOverlay() {
    if (history.state && history.state.over) history.back();
    else setUrl(state.activeStoreId ? href(`/magaza/${storeById(state.activeStoreId).slug}`) : listUrl(), false);
}
function readListParams(p, catSlug) {
    const one = (k, all) => (all.includes(p.get(k)) ? p.get(k) : null);
    state.query = (p.get('q') || '').slice(0, 100);
    const cat = state.categories.find(c => c.slug === (catSlug || p.get('kat')));
    state.activeCat = cat ? cat.id : 'all';
    state.sort = one('sirala', ['rating', 'returns', 'reviews', 'az']) || 'popular';
    const ship = one('kargo', ['free', 'lte500']);
    state.filters = {
        minVitrin: Number(one('puan', ['3', '4', '4.5']) || 0), delivery: one('teslimat', ['same-day', 'fast']) || 'all', returns: one('iade', ['14', '30']) || 'all',
        payment: one('odeme', Object.keys(PAYMENT_LABELS)) || 'all', freeShipping: ship === 'free' ? 'always' : ship || 'all',
        hasActiveCoupon: p.get('firsat') === '1', featuredOnly: p.get('secim') === '1', verifiedOnly: p.get('kontrollu') === '1'
    };
    state.visibleLimit = 24;
}
/** v3.2 paylaşım adresleri: #magaza/x, #ara/x, #kategori/x, #firsatlar */
function legacyHash() {
    let h = '';
    try { h = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const [k, ...rest] = h.split('/'), v = rest.join('/').trim();
    if (k === 'magaza' && storeById(v)) history.replaceState(null, '', href(`/magaza/${storeById(v).slug}`));
    else if (k === 'kategori' && state.categories.some(c => c.id === v)) history.replaceState(null, '', href(`/kategori/${v}`));
    else if (k === 'ara' && v) history.replaceState(null, '', href(`/magazalar?q=${encodeURIComponent(v)}`));
    else if (h === 'firsatlar') history.replaceState(null, '', href('/firsatlar'));
}
const scrollToId = (id, smooth = true) => $(id).scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });

function applyRoute(initial) {
    legacyHash();
    const lang = /^\/en(\/|$)/.test(location.pathname) ? 'en' : 'tr';
    if (lang !== state.lang) { state.lang = lang; dataRev++; applyTranslations(); applySiteSettings(); }
    const path = location.pathname.replace(/^\/en(?=\/|$)/, '').replace(/\/$/, '') || '/', p = new URLSearchParams(location.search);
    const [, kind, slug] = path.split('/');
    if (kind === 'magaza' || kind === 'firsat') {
        const deal = kind === 'firsat' ? state.deals.find(d => d.slug === slug) : null;
        const s = deal ? storeById(deal.storeId) : state.stores.find(x => x.slug === slug);
        if (initial) { renderAll(); state.basketRaw = (p.get('sepet') || '').slice(0, 16); }
        if (isOpen('compareModal')) hideCompare();
        if (s) openStoreModal(s.id, false, deal ? deal.id : null);
        else if (initial) location.reload();
        return;
    }
    if (kind === 'karsilastir') {
        if (initial) renderAll();
        if (state.activeStoreId) closeStoreModal(false);
        const ids = [...new Set((p.get('m') || '').split(','))].filter(id => storeById(id)).slice(0, 4);
        if (ids.length) setCompare(ids);
        state.compareDiff = p.get('fark') === '1';
        openCompareModal(false);
        return;
    }
    if (isOpen('compareModal')) hideCompare();
    const wasOpen = Boolean(state.activeStoreId);
    if (wasOpen) closeStoreModal(false);
    readListParams(p, kind === 'kategori' ? slug : null);
    state.favOnly = kind === 'favoriler';
    if (kind === 'firsatlar') state.dealsExpanded = true;
    paintSearchInputs();
    renderAll();
    updateDocumentTitle();
    if (wasOpen) return;
    const target = location.hash === '#categoriesSection' ? 'categoriesSection' : kind === 'firsatlar' ? 'dealsSection' : kind ? 'storesSection' : null;
    if (initial && target) requestAnimationFrame(() => scrollToId(target, false));
}

function updateDocumentTitle() {
    const site = 'VitrinTR', s = state.activeStoreId && storeById(state.activeStoreId), c = state.categories.find(x => x.id === state.activeCat);
    document.title = isOpen('compareModal') ? `${t('compare_modal_title')} · ${site}` : s ? `${s.name} · ${site}` : c ? `${c[state.lang]} · ${site}`
        : L(`${site} · Alışveriş ve Mağaza Rehberi`, `${site} · Online Shopping & Store Directory`);
}

// ------------------------------------------------------------
// 6. PUAN VE KOŞUL METİNLERİ
// ------------------------------------------------------------
/** Puan yalnızca yayınlanmış yorumlardan gelir; yorum yoksa sayı üretilmez. */
function getStoreStats(storeId) {
    const r = storeById(storeId).rating;
    return { avg: r.average == null ? null : r.average.toLocaleString(L('tr-TR', 'en-GB'), { minimumFractionDigits: 1 }), numericAvg: r.average, count: r.count, dist: [...r.dist].reverse() };
}
const ratingHtml = s => {
    const st = getStoreStats(s.id);
    return st.avg == null ? `<span class="v-muted font-normal text-[11px]">${t('no_rating')}</span>`
        : `<span class="text-amber-500" aria-hidden="true">★</span><span aria-label="${L(`5 üzerinden ${st.avg}`, `${st.avg} out of 5`)}">${st.avg}</span><span class="v-muted font-normal text-[11px]">(${st.count})</span>`;
};
function renderStars(score, sizeClass = 'w-3.5 h-3.5') {
    const n = Math.round(Number(score) || 0);
    let html = `<span class="inline-flex items-center gap-0.5 text-amber-400" role="img" aria-label="${escapeHtml(score)} / 5">`;
    for (let i = 1; i <= 5; i++) {
        html += `<svg class="${sizeClass} ${i <= n ? 'text-amber-400' : 'text-gray-300 dark:text-gray-600'}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
    }
    html += '</span>';
    return html;
}
const formatPaymentMethod = (code, short = false) => (short ? t(`pay_short_${code}`) : PAYMENT_LABELS[code][state.lang]);
const known = (s, f) => freshness(s.terms[f], now()) === 'fresh';
const termValue = (s, f) => termText(s.terms, f, state.lang);
/** Değer, süresi geçtiyse uyarıyla; hiç yoksa "Bilinmiyor". */
const termHtml = (s, f, cls = 'v-text') => {
    const st = freshness(s.terms[f], now());
    return `<span class="${st === 'unknown' ? 'v-muted' : cls}">${escapeHtml(termValue(s, f))}</span>${st === 'stale' ? ` <span class="text-amber-700 dark:text-amber-300 text-[11px]">(${t('stale')})</span>` : ''}`;
};
const isFree = s => freshValue(s, 'shipping', now())?.kind === 'free';
const TERM_LABEL = { address: 'official_addr_lbl', delivery: 'delivery', shipping: 'shipping_fee', returns: 'returns', installments: 'installment', payments: 'payment_methods_lbl' };
function placementBadge(s) {
    if (s.placement === 'sponsored') return `<span class="px-2 py-0.5 rounded-full bg-white text-gray-950 text-[10px] font-extrabold shadow-sm">${t('sponsored_badge')}</span>`;
    return s.placement === 'editor' ? `<span class="px-2 py-0.5 rounded-full bg-amber-400 text-gray-950 text-[10px] font-extrabold shadow-sm">★ ${t('featured_badge')}</span>` : '';
}
const coverPhoto = (s, w, text = true) => (state.settings.photos && s.photo ? s.photo.replace(/([?&]w=)\d+/, `$1${w}`) : fallbackImg(s.name, s.brandColor, text));

const discountText = d => (d.discountKind === 'percent' ? L(`%${d.discountValue / 100} İndirim`, `${d.discountValue / 100}% off`)
    : d.discountKind === 'fixed' ? L(`${formatTry(d.discountValue, 'tr')} İndirim`, `${formatTry(d.discountValue, 'en')} off`)
        : d.type === 'shipping' ? t('free_shipping_lbl') : t('deal_generic'));
const minText = d => (d.minBasketState === 'amount' ? formatTry(d.minBasket, state.lang) : d.minBasketState === 'none' ? L('Yok', 'None') : t('unknown'));
const dealWhen = d => (d.endsAt == null ? L('Bitiş tarihi belirtilmemiş', 'No end date stated') : endsToday(d, now()) ? L('Bugün bitiyor', 'Ends today') : formatDate(d.endsAt - 1, state.lang));
function dealFactsHtml(d, open) {
    const tri = v => (v === 'yes' ? L('Evet', 'Yes') : v === 'no' ? L('Hayır', 'No') : t('unknown'));
    const rows = [
        [L('Alt limit', 'Minimum basket'), minText(d)],
        [L('En yüksek indirim', 'Maximum discount'), d.capState === 'amount' ? formatTry(d.cap, state.lang) : d.capState === 'none' ? L('Sınır yok', 'No cap') : t('unknown')],
        [L('Başka kampanyayla birleşir', 'Can be combined'), tri(d.stackable)], [L('Yalnızca yeni üyeler', 'New members only'), tri(d.newMember)], [L('Yalnızca uygulamada', 'App only'), tri(d.appOnly)],
        ...(d.bank ? [[L('Banka / kart', 'Bank / card'), d.bank]] : []), ...(d.membership ? [[L('Üyelik', 'Membership'), d.membership]] : []),
        ...(tx(d.scope) ? [[L('Kapsam', 'Scope'), tx(d.scope)]] : []), ...(tx(d.exclusions) ? [[L('Hariç', 'Excluded'), tx(d.exclusions)]] : []),
        [L('Başlangıç', 'Starts'), d.startsAt ? formatDate(d.startsAt, state.lang) : t('unknown')], [t('deals_expires'), dealWhen(d)],
        [t('last_check'), d.checkedAt ? `${formatDate(d.checkedAt, state.lang)} · ${d.checkedBy}` : t('unknown')]
    ];
    const src = safeHttpsUrl(d.sourceUrl);
    return `<details class="text-xs" ${open ? 'open' : ''}><summary class="cursor-pointer font-semibold text-brand py-1">${t('deal_terms')}</summary>
        <dl class="mt-2 divide-y v-border">${rows.map(([k, v]) => `<div class="py-1.5 flex justify-between gap-3"><dt class="v-muted">${escapeHtml(k)}</dt><dd class="font-semibold v-text text-right">${escapeHtml(v)}</dd></div>`).join('')}</dl>
        ${src ? `<a href="${escapeHtml(src)}" target="_blank" rel="noopener noreferrer" class="inline-block mt-2 font-semibold text-brand hover:underline">${t('source')}: ${escapeHtml(bareHost(new URL(src).hostname))} ↗</a>` : ''}</details>`;
}

// ------------------------------------------------------------
// 7. ÇEVİRİ, SİTE AYARLARI, BAŞLIK ÇUBUĞU
// ------------------------------------------------------------
function applyTranslations() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (key) el.textContent = t(key);
    });
    const heroInput = document.getElementById('heroSearch');
    const headerInput = document.getElementById('headerSearch');
    if (heroInput) heroInput.placeholder = t('search_placeholder');
    if (headerInput) headerInput.placeholder = t('header_search_ph');

    const isTR = state.lang === 'tr';
    const trBtn = document.getElementById('langBtnTR');
    const enBtn = document.getElementById('langBtnEN');
    if (trBtn && enBtn) {
        trBtn.className = isTR
            ? 'px-2 py-1 rounded-lg bg-white dark:bg-[#0D1117] text-gray-900 dark:text-white shadow-sm transition-colors'
            : 'px-2 py-1 rounded-lg v-muted hover:text-gray-900 dark:hover:text-white transition-colors';
        enBtn.className = !isTR
            ? 'px-2 py-1 rounded-lg bg-white dark:bg-[#0D1117] text-gray-900 dark:text-white shadow-sm transition-colors'
            : 'px-2 py-1 rounded-lg v-muted hover:text-gray-900 dark:hover:text-white transition-colors';
    }

    for (const [b, on] of [[trBtn, isTR], [enBtn, !isTR]]) b.setAttribute('aria-pressed', String(on));
    document.querySelectorAll('a[data-local]').forEach(a => { const p = a.getAttribute('href').replace(/^\/en(?=\/|$)/, '') || '/'; a.setAttribute('href', href(p)); });
    for (const attr of ['aria-label', 'title', 'placeholder']) document.querySelectorAll(`[${attr}]`).forEach(el => {
        const key = 'tr' + attr.replace('-', ''), tr = el.dataset[key] || el.getAttribute(attr);
        if (!(tr in ARIA_EN)) return;
        el.dataset[key] = tr;
        el.setAttribute(attr, L(tr, ARIA_EN[tr]));
    });

    const chipsWrap = document.getElementById('quickChipsContainer');
    if (chipsWrap) {
        chipsWrap.innerHTML = (t('quick_chips') || []).map(ch => `
            <button type="button" data-action="quick-search" data-value="${escapeHtml(ch)}" class="px-3 py-1 rounded-full v-elev hover:border-brand border v-border text-xs font-medium v-sub hover:v-text transition-colors">${escapeHtml(ch)}</button>
        `).join('');
    }
    updateDocumentTitle();
}
function applySiteSettings() {
    const s = state.settings;
    const annBar = $('announcementBar');
    annBar.classList.toggle('hidden', !s.showAnnouncement);
    $('announcementText').textContent = L(s.announcementTr, s.announcementEn);
    $('heroTitleEl').textContent = L(s.heroTitleTr, s.heroTitleEn);
    $('heroSubEl').textContent = L(s.heroSubTr, s.heroSubEn);
    document.querySelectorAll('[data-email-link]').forEach(el => { el.textContent = s.contactEmail; if (s.contactEmail) el.href = 'mailto:' + s.contactEmail; });
    document.querySelectorAll('[data-email-box]').forEach(el => { el.classList.toggle('hidden', !s.contactEmail); el.classList.toggle('flex', Boolean(s.contactEmail)); });
    $('heroStatsBadge').textContent = L(`${state.stores.length} Mağaza · ${state.categories.length} Kategori`, `${state.stores.length} Stores · ${state.categories.length} Categories`);
}
function setLang(lang) {
    if (lang === state.lang) return;
    state.lang = lang === 'en' ? 'en' : 'tr';
    write('lang', state.lang);
    dataRev++;
    catDocs = state.categories.map(c => makeDoc(c.id, c[state.lang], '', [c.tr, c.en, c.keywords]));
    const bare = location.pathname.replace(/^\/en(?=\/|$)/, '') || '/';
    history.replaceState(history.state, '', href(bare) + location.search);
    applyTranslations(); applySiteSettings(); renderAll(); refreshStoreModal(); renderOffline();
}
function renderHeaderUser() {
    const u = getUser(), hAdmin = $('headerAdminBtn');
    $('guestControls').classList.toggle('hidden', Boolean(u));
    $('memberControls').classList.toggle('hidden', !u);
    hAdmin.classList.toggle('hidden', !u?.staff);
    hAdmin.classList.toggle('inline-flex', Boolean(u?.staff));
    $('ddAdminBtn').classList.toggle('hidden', !u?.staff);
    if (!u) return;
    $('userAvatarBadge').textContent = initials(u);
    $('userNameLabel').textContent = u.first;
    $('ddFullName').textContent = u.name;
    $('ddEmail').textContent = u.email;
}
function renderOffline() {
    const m = offlineText(), b = $('offlineBar');
    b.classList.toggle('hidden', !m);
    b.textContent = m || '';
}

// ------------------------------------------------------------
// 8. ANA BÖLÜMLER
// ------------------------------------------------------------
function recordRecentlyViewed(s) {
    if (read('norecent', false)) return;
    write('recent', [{ id: s.id, name: s.name, slug: s.slug }, ...read('recent', []).filter(x => x.id !== s.id)].slice(0, 8));
    renderRecentlyViewed();
}
function renderRecentlyViewed() {
    const sec = $('recentlyViewedSection');
    const items = read('recent', []).map(x => storeById(x.id)).filter(Boolean);
    sec.classList.toggle('hidden', !items.length);
    setHtml($('recentlyViewedList'), items.map(s => `
        <a href="${href(`/magaza/${s.slug}`)}" data-action="open-store" data-id="${escapeHtml(s.id)}" data-css="--store-brand:${safeHexColor(s.brandColor)}" class="shrink-0 flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl v-card border v-border hover:border-brand transition-colors text-left min-w-[190px] max-w-[230px]">
            ${renderStoreLogo(s, 'sm', false)}
            <div class="min-w-0 flex-1">
                <div class="text-xs font-bold v-text truncate">${escapeHtml(s.name)}</div>
                <div class="text-[11px] v-muted flex items-center gap-1 mt-0.5">
                    ${s.rating.average == null ? '' : `<span class="text-amber-700 dark:text-amber-400 font-bold">★ ${getStoreStats(s.id).avg}</span><span>·</span>`}
                    <span class="truncate">${escapeHtml(termValue(s, 'delivery'))}</span>
                </div>
            </div>
        </a>
    `).join(''));
}

function renderCouponVoteRow(d) {
    const { worked, failed } = d.votes, total = worked + failed, pct = successRate(d.votes), vote = state.me.votes[d.id];
    const rateCls = pct === null ? 'v-muted' : pct >= 75 ? 'text-emerald-700 dark:text-emerald-400' : pct >= 45 ? 'text-amber-700 dark:text-amber-400' : 'text-red-700 dark:text-red-400';
    // Az oyda yüzde yanıltır; yalnızca sayı gösterilir.
    const text = pct !== null ? L(`✓ %${pct} ${t('deals_success_rate')} · ${total} oy`, `✓ ${pct}% ${t('deals_success_rate')} · ${total} votes`)
        : total ? L(`${total} oy · oran için henüz az`, `${total} ${total === 1 ? 'vote' : 'votes'} · too few for a rate`) : t('no_votes');
    const btn = (kind, on, icon, label, n, onCls, hover) => `
                <button type="button" data-action="vote-coupon" data-id="${escapeHtml(d.id)}" data-vote="${kind}" aria-pressed="${on}"
                    class="px-2 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center gap-1 transition-colors ${on ? onCls : `v-border v-elev v-sub ${hover}`}">
                    <span aria-hidden="true">${icon}</span><span>${label}</span><span>(${n})</span>
                </button>`;
    return `
        <div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2 text-[11px]"><span class="font-semibold ${rateCls}">${text}</span></div>
            ${isDealExpired(d) ? '' : `<div class="grid grid-cols-2 gap-1.5">
                ${btn('worked', vote === true, '👍', t('deals_worked'), worked, 'border-emerald-500 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300', 'hover:border-emerald-400')}
                ${btn('failed', vote === false, '👎', t('deals_failed'), failed, 'border-red-500 bg-red-50 dark:bg-red-500/20 text-red-700 dark:text-red-300', 'hover:border-red-400')}
            </div>`}
        </div>
    `;
}
async function voteCoupon(dealId, kind) {
    const d = state.deals.find(x => x.id === dealId), want = kind === 'worked', withdraw = state.me.votes[dealId] === want;
    try {
        const r = await api('POST', `/api/v1/deals/${encodeURIComponent(dealId)}/vote`, { worked: withdraw ? null : want });
        d.votes = { worked: r.worked, failed: r.failed, lastAt: r.lastAt };
        const votes = { ...state.me.votes };
        if (withdraw) delete votes[dealId]; else votes[dealId] = want;
        state.me = { ...state.me, votes };
        renderDealsSection(); refreshStoreModal();
        showToast(withdraw ? L('Oyunuz geri alındı.', 'Your vote was withdrawn.') : t('toast_coupon_voted'));
    } catch (e) { showToast(e.message, true); }
}
async function copyCoupon(code) {
    const d = state.deals.find(x => x.code === code);
    if (d && isDealExpired(d)) { dataRev++; renderDealsSection(); refreshStoreModal(); showToast(L('Bu kuponun süresi doldu.', 'This coupon has expired.'), true); return; }
    if (!(await copyText(code))) { showToast(L(`Pano izni yok. Kodu elle kopyalayın: ${code}`, `Clipboard is blocked. Copy it manually: ${code}`), true); return; }
    showToast(`${t('toast_coupon_copied')} ${code}${navigator.onLine ? '' : L(' (çevrimdışısınız; geçerliliği yeniden kontrol edilmedi)', ' (offline; validity not re-checked)')}`);
    if (d) track('coupon_copy', d.storeId);
}

function renderDealsSection() {
    const grid = $('dealsGrid'), btn = $('toggleAllDealsBtn'), expBtn = $('toggleExpiredDealsBtn');
    const expiredDeals = state.deals.filter(isDealExpired), liveDeals = state.deals.filter(d => !isDealExpired(d));
    $('dealsSection').classList.toggle('hidden', !state.deals.length);
    const visiblePool = state.showExpiredDeals ? [...liveDeals, ...expiredDeals] : liveDeals;
    expBtn.classList.toggle('hidden', !expiredDeals.length);
    expBtn.setAttribute('aria-pressed', String(state.showExpiredDeals));
    expBtn.textContent = state.showExpiredDeals ? t('deals_hide_expired') : `${t('deals_show_expired')} (${expiredDeals.length})`;
    const shown = state.dealsExpanded ? visiblePool : visiblePool.slice(0, 4);
    btn.classList.toggle('hidden', visiblePool.length <= 4);
    btn.textContent = state.dealsExpanded ? t('deals_show_less') : `${t('deals_show_all')} (${visiblePool.length})`;

    setHtml(grid, shown.length ? shown.map(d => {
        const st = storeById(d.storeId), expired = isDealExpired(d), safeLink = safeHttpsUrl(d.targetUrl) || safeHttpsUrl(st.url);
        return `
            <article data-deal="${escapeHtml(d.id)}" data-css="--store-brand:${safeHexColor(st.brandColor)}" class="min-w-0 max-w-full v-card border v-border rounded-2xl overflow-hidden flex flex-col justify-between transition-colors ${expired ? 'deal-card-expired border-red-200 dark:border-red-500/30' : 'hover:border-brand/60'}">
                <div class="store-card-accent"></div>
                <div class="p-4 flex-1 flex flex-col justify-between gap-3">
                    <div class="space-y-2.5">
                        <div class="flex items-center justify-between gap-2">
                            <a href="${href(`/magaza/${st.slug}`)}" data-action="open-store" data-id="${escapeHtml(st.id)}" class="flex items-center gap-2 min-w-0 text-left hover:opacity-85">
                                ${renderStoreLogo(st, 'sm', false)}
                                <span class="text-xs font-bold v-text truncate">${escapeHtml(st.name)}</span>
                            </a>
                            <div class="flex items-center gap-1 shrink-0">
                                ${expired ? `<span class="px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-300 text-[10px] font-extrabold">${t('deals_expired_badge')}</span>` : `<span class="px-2.5 py-1 rounded-full bg-brand-soft text-brand text-[11px] font-extrabold">${escapeHtml(discountText(d))}</span>`}
                            </div>
                        </div>
                        <div>
                            <h3 class="text-sm font-bold v-text leading-snug">${expired ? escapeHtml(tx(d.title)) : `<a href="${href(`/firsat/${d.slug}`)}" data-action="open-deal" data-id="${escapeHtml(d.id)}" class="hover:underline">${escapeHtml(tx(d.title))}</a>`}</h3>
                            <p class="text-xs v-muted mt-1 leading-relaxed line-clamp-2">${escapeHtml(tx(d.summary))}</p>
                            <p class="text-[11px] v-sub mt-1.5">${L('Alt limit', 'Minimum')}: <strong>${escapeHtml(minText(d))}</strong></p>
                        </div>
                    </div>

                    <div class="space-y-2.5 pt-2.5 border-t v-border">
                        ${d.code && !expired ? `
                            <button type="button" data-action="copy-coupon" data-code="${escapeHtml(d.code)}" aria-label="${L(`${escapeHtml(d.code)} kodunu kopyala`, `Copy code ${escapeHtml(d.code)}`)}" class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-dashed border-brand/50 bg-brand-soft hover:opacity-90 transition-opacity">
                                <span class="font-mono text-xs font-extrabold tracking-wider text-brand">${escapeHtml(d.code)}</span>
                                <span class="text-[11px] font-semibold v-text inline-flex items-center gap-1"><i data-lucide="copy" class="w-3 h-3"></i>${t('btn_copy')}</span>
                            </button>
                        ` : ''}

                        ${renderCouponVoteRow(d)}

                        <div class="flex items-center justify-between gap-2 text-[11px] pt-1">
                            <span class="v-muted">${t('deals_expires')}: <strong class="${expired ? 'text-red-700 dark:text-red-400' : 'v-sub'}">${escapeHtml(dealWhen(d))}</strong></span>
                            <a href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(st.id)}" class="font-bold text-brand hover:underline">${t('visit_store')}</a>
                        </div>
                    </div>
                </div>
            </article>
        `;
    }).join('') : `<p class="text-sm v-muted col-span-full">${t('deals_none')}</p>`);
}

const inCategory = id => state.stores.filter(s => s.categories.includes(id)).length;
function renderCategoryGrid() {
    setHtml($('categoryGrid'), state.categories.map(c => {
        const active = state.activeCat === c.id, name = c[state.lang];
        const photo = state.settings.photos && c.photo ? c.photo.replace(/([?&]w=)\d+/, '$1480') : fallbackImg(name);
        return `
            <a href="${href(`/kategori/${c.slug}`)}" data-action="select-category" data-id="${escapeHtml(c.id)}" data-scroll="true" ${active ? 'aria-current="true"' : ''} class="cat-card min-w-0 max-w-full group relative block h-28 sm:h-36 rounded-2xl overflow-hidden text-left border-2 ${active ? 'border-brand shadow-lg ring-2 ring-red-500/20' : 'border-transparent'} bg-gray-900">
                <img src="${escapeHtml(photo)}" alt="" loading="lazy" decoding="async" data-fallback="svg" data-fallback-label="${escapeHtml(name)}" class="absolute inset-0 w-full h-full object-cover opacity-80">
                <div class="absolute inset-0 bg-gradient-to-t from-gray-950/90 via-gray-950/40 to-transparent"></div>
                <div class="relative z-10 h-full p-3.5 sm:p-4 flex flex-col justify-end">
                    <span class="text-xs sm:text-sm font-extrabold text-white leading-tight drop-shadow">${escapeHtml(name)}</span>
                    <span class="text-[11px] font-medium text-gray-200 mt-0.5">${inCategory(c.id)} ${t('stores_unit')}</span>
                </div>
                ${active ? '<span class="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-brand-static ring-4 ring-white/30"></span>' : ''}
            </a>
        `;
    }).join(''));
}
function renderCategoryPills() {
    const pill = (id, url, name) => {
        const on = state.activeCat === id;
        return `<a href="${href(url)}" data-action="select-category" data-id="${escapeHtml(id)}" data-scroll="false" ${on ? 'aria-current="true"' : ''} class="px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${on ? 'bg-brand-static text-white shadow-sm' : 'v-card border v-border v-sub hover:border-brand'}">${escapeHtml(name)}</a>`;
    };
    setHtml($('catPillBar'), pill('all', '/magazalar', t('all_stores')) + state.categories.map(c => pill(c.id, `/kategori/${c.slug}`, c[state.lang])).join(''));
}

function renderDirectSearchBar() {
    const bar = $('directSearchBar'), q = state.query.trim();
    bar.classList.toggle('hidden', q.length < 2);
    if (q.length < 2) return;
    const pool = state.stores.filter(s => s.searchUrl), hit = search(pool.map(s => docs.get(s.id)), q);
    const matched = hit.fuzzy ? [] : pool.filter(s => hit.scores.has(s.id)).sort((a, b) => hit.scores.get(b.id) - hit.scores.get(a.id));
    const inCat = state.activeCat === 'all' ? [] : pool.filter(s => s.categories.includes(state.activeCat));
    const top = [...new Set([...matched, ...inCat, ...MARKETPLACES.map(id => pool.find(s => s.id === id)).filter(Boolean)])].slice(0, 6);
    $('directSearchLabel').innerHTML = `<span class="text-brand">"${escapeHtml(q)}"</span> ${t('direct_search_prefix')}<span class="block text-[11px] font-normal v-muted mt-0.5">${t('external_note')}</span>`;
    setHtml($('directSearchLinks'), top.map(s => `
        <a href="${escapeHtml(fillSearch(s.searchUrl, q))}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl v-card border v-border hover:border-brand text-xs font-semibold v-text transition-colors">
            ${state.settings.photos ? `<img src="${escapeHtml(faviconUrl(s.domain))}" loading="lazy" decoding="async" data-fallback="hide" alt="" class="w-4 h-4 rounded-sm object-contain">` : ''}
            <span>${escapeHtml(s.name)} ↗</span>
        </a>
    `).join(''));
    setHtml($('priceCompareLinks'), PRICE_ENGINES.map(eng => `
        <a href="${escapeHtml(fillSearch(eng.url, q))}" target="_blank" rel="noopener noreferrer" data-css="--engine-color:${ENGINE_COLORS[eng.id]}" class="compare-engine-pill inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold">
            <span class="w-2 h-2 rounded-full shrink-0" data-css="background:${ENGINE_COLORS[eng.id]}"></span>
            <span>${escapeHtml(eng.name)}</span><span aria-hidden="true">↗</span>
        </a>
    `).join(''));
}

// ------------------------------------------------------------
// 9. MAĞAZA LİSTESİ
// ------------------------------------------------------------
function getFilteredStores() {
    const f = state.filters, at = now(), favs = state.favOnly ? new Set(favIds()) : null;
    const terms = { payments: f.payment === 'all' ? [] : [f.payment], minReturns: f.returns === 'all' ? null : Number(f.returns), delivery: f.delivery === 'all' ? null : f.delivery, shipping: f.freeShipping === 'all' ? null : f.freeShipping === 'always' ? 'free' : 'lte500', minRating: null };
    let list = state.stores.filter(s => (state.activeCat === 'all' || s.categories.includes(state.activeCat)) && (!favs || favs.has(s.id)) && (!f.minVitrin || (s.rating.average ?? 0) >= f.minVitrin)
        && (!f.featuredOnly || s.placement === 'editor') && (!f.verifiedOnly || known(s, 'address')) && (!f.hasActiveCoupon || getActiveStoreDeals(s.id).length));
    let scores = null;
    state.usedFuzzy = false;
    if (state.query.trim()) {
        const r = search(list.map(s => docs.get(s.id)), state.query);
        scores = r.scores; state.usedFuzzy = r.fuzzy;
        list = list.filter(s => scores.has(s.id));
    }
    state.unknownExcluded = 0;
    list = list.filter(s => {
        const c = filterChecks(s, terms, at);
        if (c.includes(false)) return false;
        if (c.includes(null)) { state.unknownExcluded++; return false; }
        return true;
    });
    const order = state.sort === 'popular' ? (scores ? 'relevance' : 'recommended') : state.sort;
    return list.sort(compareStores(order, at, id => storeById(id).rating, scores, id => getActiveStoreDeals(id).length > 0));
}

function renderActiveFilterChips() {
    const wrap = $('activeFilterChips'), badge = $('advFilterCountBadge'), toggleBtn = $('advFilterToggleBtn'), f = state.filters, chips = [];
    const cat = state.categories.find(x => x.id === state.activeCat);
    if (cat) chips.push({ label: cat[state.lang], action: 'select-category', id: 'all' });
    if (state.query.trim()) chips.push({ label: `"${state.query.trim()}"`, action: 'clear-search' });
    if (state.favOnly) chips.push({ label: t('filter_favs'), action: 'toggle-fav-filter' });
    const before = chips.length, add = (label, key, val) => chips.push({ label, action: 'clear-filter', key, val });
    if (f.minVitrin) add(`VitrinTR ${f.minVitrin}+ ★`, 'minVitrin', '0');
    if (f.delivery !== 'all') add(f.delivery === 'same-day' ? t('f_del_sameday') : t('f_del_fast'), 'delivery', 'all');
    if (f.returns !== 'all') add(`${t('returns')}: ${f.returns === '30' ? t('f_ret_30') : t('f_ret_14')}`, 'returns', 'all');
    if (f.payment !== 'all') add(formatPaymentMethod(f.payment), 'payment', 'all');
    if (f.freeShipping !== 'all') add(f.freeShipping === 'always' ? t('f_ship_always') : `${t('free_shipping_lbl')}: ${t('f_ship_500')}`, 'freeShipping', 'all');
    if (f.hasActiveCoupon) add(t('f_active_coupon'), 'hasActiveCoupon', 'false');
    if (f.featuredOnly) add(t('f_featured_only'), 'featuredOnly', 'false');
    if (f.verifiedOnly) add(t('f_verified_only'), 'verifiedOnly', 'false');
    const advCount = chips.length - before;
    badge.textContent = advCount;
    badge.classList.toggle('hidden', advCount === 0);
    toggleBtn.classList.toggle('border-brand', advCount > 0);
    toggleBtn.classList.toggle('text-brand', advCount > 0);
    $('couponQuickBtn').className = f.hasActiveCoupon
        ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-brand bg-brand-soft text-xs font-semibold text-brand transition-colors'
        : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border v-border v-card hover:opacity-90 text-xs font-semibold v-sub transition-colors';
    $('couponQuickBtn').setAttribute('aria-pressed', String(f.hasActiveCoupon));
    for (const [id, v] of [['fMinVitrin', f.minVitrin], ['fDelivery', f.delivery], ['fReturns', f.returns], ['fPayment', f.payment], ['fFreeShip', f.freeShipping], ['sortSelect', state.sort]]) $(id).value = String(v);
    $('fActiveCoupon').checked = f.hasActiveCoupon; $('fFeatured').checked = f.featuredOnly; $('fVerified').checked = f.verifiedOnly;

    wrap.classList.toggle('hidden', !chips.length);
    wrap.classList.toggle('flex', chips.length > 0);
    setHtml(wrap, chips.length ? chips.map(ch => `
        <button type="button" data-action="${ch.action}" ${ch.id ? `data-id="${escapeHtml(ch.id)}"` : ''} ${ch.key ? `data-key="${escapeHtml(ch.key)}" data-value="${escapeHtml(ch.val)}"` : ''} aria-label="${escapeHtml(L(`${ch.label} filtresini kaldır`, `Remove filter ${ch.label}`))}" class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-brand-soft text-brand text-xs font-semibold hover:opacity-80 transition-opacity">
            <span>${escapeHtml(ch.label)}</span>
            <span aria-hidden="true" class="font-bold">×</span>
        </button>
    `).join('') + `<button type="button" data-action="reset-filters" class="text-xs font-semibold v-muted hover:text-brand underline ml-1">${t('btn_reset')}</button>` : '');
}

const CARD_BTN = 'card-btn w-9 h-9 rounded-lg backdrop-blur-md flex items-center justify-center transition-colors';
function storeCard(s) {
    const c = state.categories.find(x => x.id === s.category), cName = c ? c[state.lang] : '', brand = safeHexColor(s.brandColor), nm = escapeHtml(s.name), url = href(`/magaza/${s.slug}`);
    const coupons = getActiveStoreDeals(s.id).length, checked = TERM_FIELDS.filter(f => known(s, f)).length;
    const pays = (freshValue(s, 'payments', now())?.accepted ?? []).filter(p => p !== 'card').slice(0, 3);
    const chip = (f, cls = 'v-sub font-medium') => (known(s, f) ? `<span class="px-2 py-0.5 rounded-md v-elev ${cls} max-w-full truncate">${escapeHtml(termValue(s, f))}${f === 'returns' ? L(' iade', ' returns') : ''}</span>` : '');
    const facts = chip('delivery') + chip('returns', 'v-muted') + (known(s, 'shipping') ? `<span class="px-2 py-0.5 rounded-md max-w-full truncate ${isFree(s) ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 font-semibold' : 'v-elev v-muted'}"><span aria-hidden="true">🚚</span> ${escapeHtml(termValue(s, 'shipping'))}</span>` : '');
    return `
            <article data-store="${escapeHtml(s.id)}" data-css="--store-brand:${brand}" class="store-card min-w-0 max-w-full rounded-2xl border overflow-hidden flex flex-col">
                <div class="store-card-cover relative h-32 w-full max-w-full overflow-hidden cursor-pointer" data-action="open-store" data-id="${escapeHtml(s.id)}">
                    <img src="${escapeHtml(coverPhoto(s, 480))}" alt="" loading="lazy" decoding="async" data-fallback="svg" data-fallback-label="${nm}" data-brand-color="${brand}" class="store-cover-img w-full h-full object-cover opacity-85">
                    <div class="store-cover-overlay absolute inset-0"></div>
                    <div class="store-cover-brand-line absolute inset-x-0 bottom-0 z-20"></div>
                    <div class="absolute top-2.5 left-2.5 right-2.5 z-10 min-w-0 flex items-start justify-between gap-2">
                        <div class="min-w-0 flex items-center gap-1 flex-wrap">
                            ${placementBadge(s)}
                            ${known(s, 'address') ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-700 text-white text-[10px] font-bold" role="img" aria-label="${t('verified_badge')}" title="${t('verified_badge')}">✓</span>` : ''}
                            ${coupons ? `<span class="px-2 py-0.5 rounded-full bg-brand-static text-white text-[10px] font-extrabold shadow-sm inline-flex items-center gap-1"><i data-lucide="ticket-percent" class="w-3 h-3"></i>${coupons} ${t('active_coupon_badge')}</span>` : ''}
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <button type="button" data-action="toggle-compare" data-id="${escapeHtml(s.id)}" aria-pressed="false" title="${t('compare_btn')}" aria-label="${L(`${nm}: karşılaştır`, `Compare ${nm}`)}" class="${CARD_BTN}">
                                <i data-lucide="scale" class="w-4 h-4"></i>
                            </button>
                            <button type="button" data-action="toggle-favorite" data-id="${escapeHtml(s.id)}" aria-pressed="false" title="${t('add_to_fav')}" aria-label="${L(`${nm}: favorilere ekle`, `Add ${nm} to favorites`)}" class="${CARD_BTN}">
                                <i data-lucide="heart" class="w-4 h-4"></i>
                            </button>
                        </div>
                    </div>
                    <div class="absolute bottom-2.5 left-3 right-3 z-10 min-w-0 flex items-center gap-2.5">
                        ${renderStoreLogo(s, 'md', true)}
                        <div class="min-w-0 flex-1 text-white">
                            <h3 class="text-sm font-extrabold truncate leading-tight drop-shadow-sm"><a href="${url}" data-action="open-store" data-id="${escapeHtml(s.id)}">${nm}</a></h3>
                            <p class="text-[11px] text-gray-200 truncate">${escapeHtml(cName)}</p>
                        </div>
                    </div>
                </div>

                <div class="p-3.5 pt-3 min-w-0 flex-1 flex flex-col justify-between gap-3">
                    <div class="min-w-0 space-y-2.5">
                        <div class="min-w-0 flex items-center justify-between gap-2 text-xs">
                            <div class="min-w-0 inline-flex items-center gap-1 font-bold v-text">${ratingHtml(s)}</div>
                            <span title="${t('checked_hint')}" class="px-2 py-0.5 rounded-lg border text-[11px] font-bold shrink-0 ${checked === TERM_FIELDS.length ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30' : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-500/30'}">${L(`${checked}/${TERM_FIELDS.length} bilgi kontrollü`, `${checked}/${TERM_FIELDS.length} checked`)}</span>
                        </div>

                        <p class="text-xs v-sub leading-relaxed line-clamp-2 break-words">${escapeHtml(tx(s.desc))}</p>

                        <div class="min-w-0 flex flex-wrap items-center gap-1.5 text-[11px]">${facts || `<span class="px-2 py-0.5 rounded-md v-elev v-muted">${t('terms_unknown')}</span>`}</div>

                        ${pays.length ? `<div class="min-w-0 flex flex-wrap items-center gap-1 text-[10px]">${pays.map(pm => `<span class="px-1.5 py-0.5 rounded border v-border v-muted font-semibold">${escapeHtml(formatPaymentMethod(pm, true))}</span>`).join('')}</div>` : ''}
                    </div>

                    <div class="pt-2.5 border-t v-border min-w-0 flex items-center gap-2">
                        <a href="${url}" data-action="open-store" data-id="${escapeHtml(s.id)}" aria-label="${L(`${nm} mağazasını incele`, `${nm} details`)}" class="min-w-0 flex-1 py-2 px-3 rounded-xl v-elev hover:opacity-85 text-xs font-semibold v-text text-center truncate transition-opacity">${t('inspect')}</a>
                        <a href="${escapeHtml(safeHttpsUrl(s.url))}" target="_blank" rel="noopener noreferrer${s.placement === 'sponsored' ? ' sponsored' : ''}" data-action="track-store-click" data-id="${escapeHtml(s.id)}" class="min-w-0 flex-1 py-2 px-3 rounded-xl bg-brand text-white text-xs font-semibold text-center truncate transition-colors">${t('visit_store')}</a>
                    </div>
                </div>
            </article>
        `;
}
/** Favori/karşılaştır değişince kartlar yeniden kurulmaz, yalnızca düğmeleri güncellenir. */
function syncCardButtons() {
    const favs = new Set(favIds()), cmp = new Set(state.compareIds);
    $('storesGrid').querySelectorAll('.card-btn').forEach(b => {
        const isFav = b.dataset.action === 'toggle-favorite', on = (isFav ? favs : cmp).has(b.dataset.id);
        b.setAttribute('aria-pressed', String(on));
        b.className = `${CARD_BTN} ${on ? 'is-on bg-brand-static text-white' : 'bg-gray-950/60 hover:bg-gray-950/80 text-white'}`;
    });
}

const cards = new Map(); // mağaza kimliği → { rev, el }: yazarken yalnızca gereken kartlar kurulur
function renderStores() {
    const grid = $('storesGrid'), empty = $('emptyState'), loadWrap = $('loadMoreWrap'), note = $('unknownNote');
    const catObj = state.categories.find(c => c.id === state.activeCat);
    $('storesHeading').textContent = state.favOnly ? t('filter_favs') : catObj ? catObj[state.lang] : t('all_stores');
    $('resetCatBtn').classList.toggle('hidden', state.activeCat === 'all');
    $('favFilterBtn').className = state.favOnly
        ? 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-brand bg-brand-soft text-xs font-semibold text-brand transition-colors'
        : 'inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border v-border v-card hover:opacity-90 text-xs font-semibold v-sub transition-colors';
    $('favFilterBtn').setAttribute('aria-pressed', String(state.favOnly));

    const list = getFilteredStores(), n = list.length;
    renderActiveFilterChips();
    $('storesCountPill').textContent = n;
    $('storesCountPill').setAttribute('aria-label', L(`${n} mağaza`, `${n} ${n === 1 ? 'store' : 'stores'}`));
    const fuzzy = state.usedFuzzy && n > 0;
    $('fuzzyNoticeBadge').textContent = fuzzy ? `${t('fuzzy_badge')}: ${list[0].name}` : '';
    $('fuzzyNoticeBadge').classList.toggle('hidden', !fuzzy);
    note.classList.toggle('hidden', !state.unknownExcluded);
    note.textContent = state.unknownExcluded ? L(`${state.unknownExcluded} mağazada seçtiğiniz koşul doğrulanmadığı için listelenmedi.`, `${state.unknownExcluded} ${state.unknownExcluded === 1 ? 'store is' : 'stores are'} not listed because the chosen terms are unverified.`) : '';

    empty.classList.toggle('hidden', n > 0);
    if (!n) {
        const noFavs = state.favOnly && !favIds().length;
        empty.querySelector('h3').textContent = !state.stores.length ? t('empty_none') : noFavs ? t('empty_favs') : t('empty_title');
        empty.querySelector('p').textContent = !state.stores.length ? t('empty_none_sub') : noFavs ? t('empty_favs_sub') : t('empty_sub');
    }
    const visible = list.slice(0, state.visibleLimit), remaining = n - visible.length;
    loadWrap.classList.toggle('hidden', remaining <= 0);
    if (remaining > 0) $('loadMoreLabel').textContent = `${t('load_more')} (+${Math.min(24, remaining)} / ${remaining})`;

    const fresh = visible.filter(s => cards.get(s.id)?.rev !== dataRev);
    if (fresh.length) {
        const tpl = document.createElement('template');
        tpl.innerHTML = fresh.map(storeCard).join('');
        paint(tpl.content);
        [...tpl.content.querySelectorAll('article')].forEach((el, i) => cards.set(fresh[i].id, { rev: dataRev, el }));
    }
    const key = focusKey(grid), next = visible.map(s => cards.get(s.id).el);
    if (next.length !== grid.children.length || next.some((el, i) => grid.children[i] !== el)) {
        grid.replaceChildren(...next);
        if (key) grid.querySelector(key)?.focus({ preventScroll: true });
    }
    verifyLogosIn(grid);
    syncCardButtons();
}

function renderAll() {
    renderHeaderUser();
    renderRecentlyViewed();
    renderDealsSection();
    renderCategoryGrid();
    renderCategoryPills();
    renderDirectSearchBar();
    renderStores();
    renderCompareBar();
}

// ------------------------------------------------------------
// 10. ARAMA VE KLAVYEYLE GEZİLEN ÖNERİLER
// ------------------------------------------------------------
function paintSearchInputs() {
    for (const id of ['heroSearch', 'headerSearch']) if ($(id).value !== state.query) $(id).value = state.query;
    $('heroClearBtn').classList.toggle('hidden', !state.query.trim());
}
function handleSearchInput(val, source) {
    state.query = val;
    paintSearchInputs();
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
        renderAutocomplete(source);
        state.visibleLimit = 24;
        renderDirectSearchBar();
        renderStores();
        syncListUrl();
    }, 140);
}
function openAutocomplete(source) {
    if (state.query.trim()) renderAutocomplete(source);
}
function closeAllAutocompletes() {
    state.acActiveIndex = -1;
    state.acSource = null;
    ['heroAutocomplete', 'headerAutocomplete'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });
    ['heroSearch', 'headerSearch'].forEach(id => {
        const inp = document.getElementById(id);
        if (inp) {
            inp.setAttribute('aria-expanded', 'false');
            inp.removeAttribute('aria-activedescendant');
        }
    });
}
function setAutocompleteActiveIndex(idx) {
    if (!state.acSource) return;
    const panelId = state.acSource === 'header' ? 'headerAutocomplete' : 'heroAutocomplete';
    const inputId = state.acSource === 'header' ? 'headerSearch' : 'heroSearch';
    const panel = document.getElementById(panelId);
    const input = document.getElementById(inputId);
    if (!panel || panel.classList.contains('hidden')) return;

    const items = Array.from(panel.querySelectorAll('.ac-item'));
    if (!items.length) {
        state.acActiveIndex = -1;
        return;
    }
    const wrapped = ((idx % items.length) + items.length) % items.length;
    state.acActiveIndex = wrapped;

    items.forEach((el, i) => {
        const active = i === wrapped;
        el.classList.toggle('ac-item-active', active);
        el.setAttribute('aria-selected', active ? 'true' : 'false');
        if (active) {
            el.scrollIntoView({ block: 'nearest' });
            if (input) input.setAttribute('aria-activedescendant', el.id);
        }
    });
}
function handleAutocompleteKeydown(e, source) {
    const panelId = source === 'header' ? 'headerAutocomplete' : 'heroAutocomplete';
    const panel = document.getElementById(panelId);
    const isOpen = panel && !panel.classList.contains('hidden');

    if (e.key === 'ArrowDown') {
        if (!isOpen && state.query.trim().length >= 1) renderAutocomplete(source);
        e.preventDefault();
        setAutocompleteActiveIndex(state.acActiveIndex + 1);
        return true;
    }
    if (e.key === 'ArrowUp') {
        if (!isOpen) return false;
        e.preventDefault();
        setAutocompleteActiveIndex(state.acActiveIndex <= 0 ? -1 : state.acActiveIndex - 1);
        return true;
    }
    if (e.key === 'Enter' && isOpen && state.acActiveIndex >= 0) {
        const items = Array.from(panel.querySelectorAll('.ac-item'));
        const activeItem = items[state.acActiveIndex];
        if (activeItem) {
            e.preventDefault();
            activeItem.click();
            return true;
        }
    }
    if (e.key === 'Escape' && isOpen) {
        e.preventDefault();
        closeAllAutocompletes();
        return true;
    }
    return false;
}
function renderAutocomplete(source) {
    const panel = $(source === 'header' ? 'headerAutocomplete' : 'heroAutocomplete'), input = $(source === 'header' ? 'headerSearch' : 'heroSearch');
    $(source === 'header' ? 'heroAutocomplete' : 'headerAutocomplete').classList.add('hidden');
    const q = state.query.trim();
    if (!q || document.activeElement !== input) { closeAllAutocompletes(); return; }

    const best = (r, list) => list.filter(x => r.scores.has(x.id)).sort((a, b) => r.scores.get(b.id) - r.scores.get(a.id));
    const rs = search(docs.values(), q), rc = search(catDocs, q);
    const matchedStores = best(rs, state.stores).slice(0, 5), matchedCats = rs.fuzzy && rc.fuzzy ? [] : best(rc, state.categories).slice(0, 3);
    const directTargets = MARKETPLACES.map(storeById).filter(s => s && s.searchUrl);

    let optIdx = 0;
    const optId = () => `ac-opt-${source}-${optIdx++}`;
    const group = (title, body) => `<div class="p-2.5" role="group" aria-label="${title}"><div class="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-wider v-muted" aria-hidden="true">${title}</div>${body}</div>`;
    let html = '';
    if (matchedStores.length) html += group(t('ac_stores'), matchedStores.map(s => `
                    <a id="${optId()}" role="option" aria-selected="false" tabindex="-1" href="${href(`/magaza/${s.slug}`)}" data-action="ac-open-store" data-id="${escapeHtml(s.id)}" data-css="--store-brand:${safeHexColor(s.brandColor)}" class="ac-item w-full px-2.5 py-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#1F2630] flex items-center justify-between gap-2.5 text-left">
                        <div class="flex items-center gap-2.5 min-w-0">
                            ${renderStoreLogo(s, 'sm', false)}
                            <div class="min-w-0">
                                <div class="text-xs font-bold v-text truncate">${escapeHtml(s.name)}</div>
                                <div class="text-[11px] v-muted truncate">${escapeHtml(s.domain)}</div>
                            </div>
                        </div>
                        ${s.rating.average == null ? '' : `<span class="text-xs font-bold text-amber-700 dark:text-amber-400 shrink-0">★ ${getStoreStats(s.id).avg}</span>`}
                    </a>
                `).join(''));
    if (matchedCats.length) html += group(t('ac_categories'), matchedCats.map(c => `
                    <a id="${optId()}" role="option" aria-selected="false" tabindex="-1" href="${href(`/kategori/${c.slug}`)}" data-action="ac-select-cat" data-id="${escapeHtml(c.id)}" class="ac-item w-full px-2.5 py-2 rounded-xl hover:bg-gray-100 dark:hover:bg-[#1F2630] flex items-center justify-between gap-2 text-left">
                        <span class="text-xs font-semibold v-text">${escapeHtml(c[state.lang])}</span>
                        <span class="text-[11px] v-muted">${inCategory(c.id)} ${t('stores_unit')}</span>
                    </a>
                `).join(''));
    if (directTargets.length) html += group(matchedStores.length || matchedCats.length ? t('ac_direct') : t('ac_no_match'), `<div class="flex flex-wrap gap-1.5 px-1.5 pt-0.5">${directTargets.map(s => `
                    <a id="${optId()}" role="option" aria-selected="false" tabindex="-1" href="${escapeHtml(fillSearch(s.searchUrl, q))}" target="_blank" rel="noopener noreferrer" data-action="ac-direct-link" data-id="${escapeHtml(s.id)}" class="ac-item inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl v-elev border v-border hover:border-brand text-xs font-semibold v-text">
                        <span>${escapeHtml(s.name)}: "${escapeHtml(q.slice(0, 18))}" ↗</span>
                    </a>
                `).join('')}</div>`);
    html += group(t('ac_price_compare'), `<div class="flex flex-wrap gap-1.5 px-1.5 pt-0.5">${PRICE_ENGINES.map(eng => `
                    <a id="${optId()}" role="option" aria-selected="false" tabindex="-1" href="${escapeHtml(fillSearch(eng.url, q))}" target="_blank" rel="noopener noreferrer" data-css="--engine-color:${ENGINE_COLORS[eng.id]}" data-action="ac-price-compare" class="ac-item compare-engine-pill inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold">
                        <span class="w-2 h-2 rounded-full shrink-0" data-css="background:${ENGINE_COLORS[eng.id]}"></span>
                        <span>${escapeHtml(eng.name)}: "${escapeHtml(q.slice(0, 16))}" ↗</span>
                    </a>
                `).join('')}</div>`);
    panel.innerHTML = html;
    paint(panel);
    panel.classList.remove('hidden');
    state.acActiveIndex = -1;
    state.acSource = source;
    input.setAttribute('aria-expanded', 'true');
}
function focusSmartSearch() {
    const headerEl = document.getElementById('headerSearch');
    const heroEl = document.getElementById('heroSearch');
    if (window.scrollY > 260 && headerEl && window.innerWidth >= 768) {
        headerEl.focus();
        headerEl.select();
    } else if (heroEl) {
        heroEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => { heroEl.focus(); heroEl.select(); }, 180);
    }
}

// ------------------------------------------------------------
// 11. KARŞILAŞTIRMA (EN ÇOK 4)
// ------------------------------------------------------------
const compareList = () => state.compareIds.map(storeById).filter(Boolean);
function setCompare(ids) {
    state.compareIds = ids;
    if (!write('compare', ids.map(id => ({ id, name: storeById(id)?.name || id })))) storageFail();
    renderCompareBar();
    syncCardButtons();
    refreshStoreModal();
}
function toggleCompare(storeId) {
    const ids = compareList().map(s => s.id);
    if (ids.includes(storeId)) { setCompare(ids.filter(x => x !== storeId)); return; }
    if (ids.length >= 4) { showToast(t('compare_limit'), true); return; }
    setCompare([...ids, storeId]);
    track('compare_add', storeId);
}
function renderCompareBar() {
    const valid = compareList();
    $('compareBar').classList.toggle('hidden', !valid.length);
    document.body.classList.toggle('has-compare', valid.length > 0);
    if (!valid.length) return;
    $('compareBarBtnText').textContent = `${t('compare_btn')} (${valid.length}/4)`;
    setHtml($('compareBarItems'), valid.map(s => `
        <div class="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-xl v-elev border v-border shrink-0">
            <span class="w-2 h-2 rounded-full shrink-0" data-css="background:${safeHexColor(s.brandColor)}"></span>
            <span class="text-xs font-semibold v-text max-w-[90px] truncate">${escapeHtml(s.name)}</span>
            <button type="button" data-action="toggle-compare" data-id="${escapeHtml(s.id)}" class="hit w-6 h-6 rounded-md hover:bg-red-500/15 v-muted flex items-center justify-center font-bold" aria-label="${L(`${escapeHtml(s.name)} seçimini kaldır`, `Remove ${escapeHtml(s.name)}`)}">×</button>
        </div>
    `).join(''));
}
const compareUrl = () => href(`/karsilastir?m=${compareList().map(s => encodeURIComponent(s.id)).join(',')}${state.compareDiff ? '&fark=1' : ''}`);
const storeOptions = skip => [...state.stores].filter(s => !skip.has(s.id)).sort((a, b) => a.name.localeCompare(b.name, 'tr')).map(s => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');

function openCompareModal(push = true) {
    renderCompareModal();
    if (!isOpen('compareModal')) openModal('compareModal');
    if (push) setUrl(compareUrl(), true, { over: true });
    updateDocumentTitle();
}
function hideCompare() {
    const m = $('compareModal');
    m.classList.add('hidden'); m.classList.remove('flex');
    registerModalClose('compareModal');
}
function renderCompareModal() {
    const valid = compareList(), body = $('compareModalBody'), used = new Set(valid.map(s => s.id)), at = now();
    const plain = v => `<span class="text-xs font-semibold v-text">${v}</span>`;
    const term = f => ({ label: t(TERM_LABEL[f]), key: s => termValue(s, f) + freshness(s.terms[f], at), best: bestStores(valid, f, at), render: s => `<span class="text-xs font-semibold">${termHtml(s, f)}</span>${tx(s.terms[f]?.note || { tr: '' }) ? `<span class="block text-[11px] v-muted mt-0.5">${escapeHtml(tx(s.terms[f].note))}</span>` : ''}` });
    let rows = [
        { label: t('vitrintr_score'), key: s => `${s.rating.average}/${s.rating.count}`, render: s => `<div class="flex items-center gap-1.5 font-extrabold text-sm v-text">${ratingHtml(s)}</div>` },
        { label: t('category_lbl'), key: s => s.categories.join(), render: s => plain(escapeHtml(s.categories.map(id => state.categories.find(c => c.id === id)?.[state.lang]).filter(Boolean).join(', ') || '-')) },
        term('delivery'), term('shipping'),
        { ...term('payments'), render: s => { const v = s.terms.payments?.value.accepted ?? []; return v.length ? `<div class="flex flex-wrap gap-1">${v.map(pm => `<span class="px-2 py-0.5 rounded-md v-elev text-[11px] font-medium v-sub">${escapeHtml(formatPaymentMethod(pm, true))}</span>`).join('')}</div>` : `<span class="text-xs v-muted">${t('unknown')}</span>`; } },
        term('installments'), term('returns'),
        { label: t('active_deals_lbl'), key: s => getActiveStoreDeals(s.id).length, render: s => { const n = getActiveStoreDeals(s.id).length; return n ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-brand-soft text-brand text-xs font-bold">🎟️ ${n}</span>` : `<span class="text-xs v-muted">${L('Yok', 'None')}</span>`; } },
        term('address')
    ];
    const total = rows.length;
    if (state.compareDiff && valid.length > 1) rows = rows.filter(r => new Set(valid.map(r.key)).size > 1);
    const bestTag = `<span class="ml-1 inline-block px-1.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">${t('best')}</span>`;
    const adder = valid.length < 4 ? `<label class="inline-flex items-center gap-2 text-xs font-semibold v-sub">${t('compare_add')}
                <select data-change-action="compare-add" class="px-3 py-2 rounded-xl border v-border v-input text-xs font-semibold max-w-[190px]"><option value="">${t('choose')}</option>${storeOptions(used)}</select></label>` : '';

    setHtml(body, `
        <div class="flex flex-wrap items-center gap-3 pb-3 border-b v-border">
            <label class="inline-flex items-center gap-2 text-xs font-semibold v-sub cursor-pointer"><input id="compareDiffBox" type="checkbox" data-change-action="compare-diff" class="rounded accent-brand w-4 h-4" ${state.compareDiff ? 'checked' : ''} ${valid.length < 2 ? 'disabled' : ''}> ${t('compare_diff')}</label>
            ${adder}
            ${valid.length ? `<button type="button" data-action="share-compare" class="ml-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border v-border v-card text-xs font-semibold v-sub hover:border-brand"><i data-lucide="share-2" class="w-3.5 h-3.5"></i>${t('btn_share')}</button>` : ''}
        </div>
        ${valid.length < 2 ? `<p class="py-4 text-sm v-muted">${t('compare_need_two')}</p>` : ''}
        ${state.compareDiff && valid.length > 1 ? `<p class="pt-3 text-xs v-muted" role="status">${L(`${total} satırdan farklı olan ${rows.length} tanesi gösteriliyor.`, `Showing ${rows.length} differing rows of ${total}.`)}</p>` : ''}
        ${valid.length ? `<div class="overflow-x-auto" tabindex="0" role="region" aria-label="${t('compare_modal_title')}">
            <table class="w-full border-collapse text-left" data-css="min-width:${150 + valid.length * 165}px">
                <thead>
                    <tr class="border-b v-border">
                        <th scope="col" class="py-3 pr-4 text-xs font-bold uppercase tracking-wider v-muted w-40 align-bottom">${L('Özellik', 'Feature')}</th>
                        ${valid.map(s => `
                            <th scope="col" class="py-3 px-3 align-top min-w-[165px]">
                                <div class="flex items-start justify-between gap-2">
                                    <div class="flex items-center gap-2 min-w-0">
                                        ${renderStoreLogo(s, 'md', false)}
                                        <div class="min-w-0">
                                            <div class="text-sm font-extrabold v-text truncate">${escapeHtml(s.name)}</div>
                                            <div class="text-[11px] font-normal v-muted truncate">${escapeHtml(s.domain)}</div>
                                        </div>
                                    </div>
                                    <button type="button" data-action="remove-compare-modal" data-id="${escapeHtml(s.id)}" aria-label="${L(`${escapeHtml(s.name)} mağazasını çıkar`, `Remove ${escapeHtml(s.name)}`)}" class="hit text-sm v-muted font-bold w-6 h-6">×</button>
                                </div>
                                <select data-change-action="compare-replace" data-id="${escapeHtml(s.id)}" aria-label="${L(`${escapeHtml(s.name)} yerine başka mağaza`, `Replace ${escapeHtml(s.name)}`)}" class="mt-2 w-full px-2 py-1.5 rounded-lg border v-border v-input text-[11px] font-medium"><option value="">${t('replace')}</option>${storeOptions(used)}</select>
                            </th>
                        `).join('')}
                    </tr>
                </thead>
                <tbody class="divide-y v-border">
                    ${rows.map(r => `
                        <tr>
                            <th scope="row" class="py-3 pr-4 text-xs font-bold v-sub align-top">${escapeHtml(r.label)}</th>
                            ${valid.map(s => `<td class="py-3 px-3 align-top">${r.render(s)}${r.best?.has(s.id) ? bestTag : ''}</td>`).join('')}
                        </tr>
                    `).join('')}
                    <tr>
                        <td class="py-4 pr-4"></td>
                        ${valid.map(s => `
                                <td class="py-4 px-3">
                                    <div class="flex flex-col gap-1.5">
                                        <a href="${escapeHtml(safeHttpsUrl(s.url))}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" class="w-full py-2 px-3 rounded-xl bg-brand text-white text-xs font-semibold text-center">${t('visit_store')}</a>
                                        <button type="button" data-action="open-store-from-modal" data-id="${escapeHtml(s.id)}" data-close="compareModal" class="w-full py-2 px-3 rounded-xl v-elev text-xs font-semibold v-text">${t('inspect')}</button>
                                    </div>
                                </td>
                            `).join('')}
                    </tr>
                </tbody>
            </table>
        </div>` : ''}
    `);
}
function changeCompare(ids) {
    setCompare(ids);
    renderCompareModal();
    setUrl(compareUrl(), false, history.state);
}

// ------------------------------------------------------------
// 12. MAĞAZA DETAYI
// ------------------------------------------------------------
function openStoreModal(storeId, push = true, dealId = null) {
    const modal = $('storeModal'), wasHidden = modal.classList.contains('hidden'), s = storeById(storeId);
    if (!s) return;
    if (wasHidden) state.lastScrollY = window.scrollY;
    if (state.activeStoreId !== storeId) { state.editingReviewId = null; state.selectedStar = 0; if (push) state.basketRaw = ''; }
    state.activeStoreId = storeId;
    state.focusDealId = dealId;
    recordRecentlyViewed(s);
    modal.classList.remove('hidden');
    renderStoreModal(true);
    modal.setAttribute('aria-label', s.name);
    modal.scrollTop = 0;
    document.body.style.overflow = 'hidden';
    if (wasHidden) registerModalOpen('storeModal');
    else modal.querySelector('[data-action="close-store"]').focus({ preventScroll: true });
    if (push) {
        const over = wasHidden || Boolean(history.state?.over);
        setUrl(href(dealId ? `/firsat/${state.deals.find(d => d.id === dealId).slug}` : `/magaza/${s.slug}`), wasHidden, { over });
    }
    if (dealId) requestAnimationFrame(() => { const el = $(`firsat-${dealId}`); if (el) el.scrollIntoView({ block: 'center' }); });
    updateDocumentTitle();
    void loadReviews(storeId);
}
function closeStoreModal(updateUrl = true) {
    if (!state.activeStoreId) return;
    $('storeModal').classList.add('hidden');
    state.activeStoreId = null;
    state.focusDealId = null;
    document.body.style.overflow = '';
    registerModalClose('storeModal');
    if (updateUrl) leaveOverlay();
    updateDocumentTitle();
    window.scrollTo(0, state.lastScrollY);
}
const refreshStoreModal = () => { if (state.activeStoreId) { if (storeById(state.activeStoreId)) renderStoreModal(); else closeStoreModal(); } };
async function share(title, url) {
    if (navigator.share) { try { await navigator.share({ title, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    if (await copyText(url)) showToast(t('toast_link_copied')); else window.prompt(t('copy_manual'), url);
}
async function loadReviews(storeId, force = false) {
    if (state.reviews[storeId]?.status === 'ok' && !force) return;
    state.reviews[storeId] = { status: 'loading', items: state.reviews[storeId]?.items || [] };
    try {
        const r = await api('GET', `/api/v1/stores/${storeById(storeId).slug}`);
        state.reviews[storeId] = { status: 'ok', items: r.reviews };
        const s = storeById(storeId);
        if (s) s.rating = r.rating;
    } catch { state.reviews[storeId] = { status: 'error', items: [] }; }
    if (state.activeStoreId === storeId) renderStoreModal();
}

function basketHtml(s, deals) {
    const raw = state.basketRaw, amount = raw ? parseTry(raw) || null : null, T = k => formatTry(k, state.lang), name = id => escapeHtml(tx(deals.find(d => d.id === id).title));
    let out = '';
    if (raw && amount == null) out = `<p id="basketErr" role="alert" class="text-xs font-semibold text-red-700 dark:text-red-400">${L('Tutarı 1.200 veya 1.200,50 biçiminde yazın.', 'Enter an amount like 1200 or 1200.50.')}</p>`;
    else if (amount != null) {
        const r = basket(deals, amount, freshValue(s, 'shipping', now()));
        const cond = { new_member: L('yeni üye olmanız', 'being a new member'), app_only: L('uygulamadan alışveriş', 'ordering in the app'), bank: L('banka/kart koşulu', 'a bank/card condition'), membership: L('üyelik/kart programı', 'a membership'), scope: L('kapsama giren ürünler', 'items in scope'), exclusions: L('hariç tutulan ürün olmaması', 'no excluded items') };
        const unk = { min_basket: L('alt limit', 'minimum'), cap: L('üst indirim sınırı', 'discount cap'), discount: L('indirim tutarı', 'discount'), new_member: L('yeni üye koşulu', 'new-member rule'), app_only: L('uygulama koşulu', 'app-only rule') };
        const ship = { free: L('Kargo ücretsiz görünüyor.', 'Shipping appears free.'), paid: L('Kargo ücretli; tutarı mağazada görürsünüz.', 'Shipping is paid; see the store for the fee.'), below_threshold: L('Ücretsiz kargo limitinin altında, kargo ücreti eklenebilir.', 'Below the free-shipping threshold; a fee may apply.'), depends: L('Limitin indirim öncesi mi sonrası mı arandığı bilinmediği için ücretsiz kargo garanti edilemez.', 'Free shipping is not guaranteed: it is unknown whether the threshold applies before or after the discount.'), unknown: L('Kargo koşulu bilinmiyor.', 'Shipping terms are unknown.') };
        const line = l => (l.verdict === 'eligible' ? L(`${T(l.saving)} kazanç`, `${T(l.saving)} off`) + (l.conditions.length ? ` (${L('şartı', 'requires')}: ${l.conditions.map(x => cond[x]).join(', ')})` : '')
            : l.verdict === 'below_min' ? L(`alt limite ${T(l.missing)} kaldı`, `${T(l.missing)} below the minimum`) : l.verdict === 'no_amount' ? L('tutar indirimi içermiyor', 'no price discount')
                : L(`kesin hesaplanamıyor; bilinmeyen: ${l.unknowns.map(u => unk[u]).join(', ')}`, `cannot be calculated; unknown: ${l.unknowns.map(u => unk[u]).join(', ')}`));
        out = `<div role="status" class="p-4 rounded-xl v-elev border v-border space-y-2 text-xs v-sub">
            ${r.best ? `<div class="flex flex-wrap gap-6"><div><div class="v-muted">${L('Tahmini kazanç', 'Estimated saving')}</div><div data-saving="${r.best.saving}" class="text-xl font-extrabold text-emerald-700 dark:text-emerald-400">${T(r.best.saving)}</div></div><div><div class="v-muted">${L('Ara toplam (kargo hariç)', 'Subtotal (excl. shipping)')}</div><div data-subtotal="${r.best.subtotal}" class="text-xl font-extrabold v-text">${T(r.best.subtotal)}</div></div></div>
            <p>${r.best.combined ? L('Birleşebilen kampanyalar', 'Combined deals') : L('En yüksek kazanç', 'Best saving')}: <strong>${r.best.dealIds.map(name).join(' + ')}</strong></p>` : `<p>${L('Bu tutarda kesin hesaplanabilen bir indirim yok.', 'No discount can be calculated for this amount.')}</p>`}
            <ul class="space-y-1 list-disc pl-4">${r.lines.map(l => `<li><strong>${name(l.dealId)}</strong>: ${line(l)}</li>`).join('')}</ul>
            <p class="v-muted">${ship[r.shipping]} ${L('Son tutarı mağazanın ödeme sayfası belirler.', 'The store’s checkout has the final say.')}</p></div>`;
    }
    return `
                        <div class="v-card p-5 sm:p-6 rounded-2xl border v-border space-y-3.5">
                            <h2 class="text-base font-extrabold v-text">${L('Sepet Hesabı', 'Basket Estimate')}</h2>
                            <p class="text-xs v-muted">${L('Kampanyaya uygun ürünlerin toplamını yazın, tahmini kazancı görün.', 'Enter the total of eligible items to estimate your saving.')}</p>
                            <form data-form="basket" class="flex gap-2" novalidate>
                                <input id="basketAmount" type="text" inputmode="decimal" maxlength="16" autocomplete="off" value="${escapeHtml(raw)}" placeholder="1.200" aria-label="${L('Uygun sepet tutarı (TL)', 'Eligible basket (TL)')}" ${raw && amount == null ? 'aria-invalid="true" aria-describedby="basketErr"' : ''} class="min-w-0 flex-1 px-4 py-2.5 rounded-xl border v-border v-input text-sm ring-brand">
                                <button type="submit" class="px-5 py-2.5 rounded-xl bg-brand text-white text-sm font-semibold shrink-0">${L('Hesapla', 'Calculate')}</button>
                            </form>${out}
                        </div>`;
}
/** Bir alanın değeri, kaynağı, kontrol tarihi ve kontrol edeni. */
function termRow(s, f) {
    const term = s.terms[f], st = freshness(term, now()), no = f === 'payments' ? term?.value.notAccepted ?? [] : [];
    const badge = st === 'fresh' ? `<span class="text-emerald-700 dark:text-emerald-400">✓ ${t('checked')}</span>` : st === 'stale' ? `<span class="text-amber-700 dark:text-amber-300">${t('stale')}</span>` : `<span class="v-muted">${t('unverified')}</span>`;
    const src = term && safeHttpsUrl(term.sourceUrl);
    const basis = f === 'shipping' && term?.value.kind === 'threshold' ? { before_discount: L('Limit indirim öncesi tutara bakar.', 'Threshold uses the pre-discount amount.'), after_discount: L('Limit indirim sonrası tutara bakar.', 'Threshold uses the post-discount amount.'), unknown: L('Limitin indirim öncesi mi sonrası mı arandığı bilinmiyor.', 'Unknown whether the threshold applies before or after discounts.') }[term.value.basis] : '';
    return `
                                <div class="py-2.5">
                                    <div class="flex items-start justify-between gap-3">
                                        <span class="v-muted shrink-0">${t(TERM_LABEL[f])}</span>
                                        <span class="font-semibold text-right">${termHtml(s, f)}</span>
                                    </div>
                                    ${no.length ? `<p class="mt-1 v-muted">${L('Kabul edilmeyen', 'Not accepted')}: ${no.map(p => escapeHtml(formatPaymentMethod(p, true))).join(', ')}</p>` : ''}
                                    ${term && tx(term.note) ? `<p class="mt-1 v-sub"><strong>${L('İstisna', 'Exception')}:</strong> ${escapeHtml(tx(term.note))}</p>` : ''}
                                    <details class="mt-1"><summary class="cursor-pointer font-semibold py-1">${badge}</summary><div class="mt-1 v-sub leading-relaxed">
                                        ${term ? `${basis ? `<p>${basis}</p>` : ''}<p>${t('source')}: <a href="${escapeHtml(src)}" target="_blank" rel="noopener noreferrer" class="text-brand font-semibold hover:underline">${escapeHtml(bareHost(new URL(src).hostname))} ↗</a></p><p>${t('last_check')}: ${formatDate(term.checkedAt, state.lang)} · ${escapeHtml(term.checkedBy)}</p><p>${L('Yeniden kontrol', 'Re-check by')}: ${formatDate(term.recheckAt, state.lang)}</p><p class="v-muted">${L('Bu işaret yalnızca bu bilgi içindir; mağazanın tamamı için güvence değildir.', 'This covers this item only; it is not an endorsement of the store.')}</p>`
                                            : `<p>${L('Bu bilgi henüz bir kaynaktan kontrol edilmedi. Mağazanın kendi sayfasına bakın.', 'Not checked against a source yet. See the store’s own page.')}</p>`}</div></details>
                                </div>`;
}

function renderStoreModal(isNew = false) {
    const s = storeById(state.activeStoreId), body = $('storeModalBody'), modal = $('storeModal');
    // Yazılmakta olan metin ve açık ayrıntılar yeniden çizimde kaybolmaz.
    const keep = isNew ? [] : ['revText', 'inStoreQ', 'basketAmount'].map(id => [id, $(id)?.value]).filter(x => x[1] != null);
    const opened = isNew ? [] : [...body.querySelectorAll('details')].map(d => d.open), top = modal.scrollTop;
    const stats = getStoreStats(s.id), u = getUser(), isFav = favIds().includes(s.id), isCmp = state.compareIds.includes(s.id);
    const catObj = state.categories.find(c => c.id === s.category), catName = catObj ? catObj[state.lang] : '';
    const safeLink = escapeHtml(safeHttpsUrl(s.url)), svLink = s.complaintSlug ? `https://www.sikayetvar.com/${encodeURIComponent(s.complaintSlug)}` : '';
    const storeDeals = getActiveStoreDeals(s.id), brand = safeHexColor(s.brandColor);

    const box = state.reviews[s.id] || { status: 'loading', items: [] };
    const by = { highest: (a, b) => b.rating - a.rating || b.at - a.at, helpful: (a, b) => b.helpful - a.helpful || b.at - a.at, newest: (a, b) => b.at - a.at }[state.reviewSort];
    const revs = [...box.items].sort(by);
    const myRev = u ? state.me.reviews.find(r => r.storeId === s.id) : null;
    const similar = state.stores.filter(x => x.id !== s.id && x.categories.some(c => s.categories.includes(c))).slice(0, 5);

    let reviewFormHtml = '';
    if (!u) {
        reviewFormHtml = `
            <div class="p-6 rounded-2xl v-elev border v-border text-center space-y-3">
                <p class="text-sm font-medium v-sub">${t('review_gate_title')}</p>
                <div class="flex items-center justify-center gap-2.5">
                    <button type="button" data-action="open-auth" data-tab="login" class="px-4 py-2.5 rounded-xl border v-border v-card text-xs font-semibold v-text hover:border-brand">${t('btn_login')}</button>
                    <button type="button" data-action="open-auth" data-tab="register" class="px-4 py-2.5 rounded-xl bg-brand text-white text-xs font-semibold">${t('btn_register')}</button>
                </div>
            </div>
        `;
    } else if (!myRev || state.editingReviewId === myRev.id) {
        reviewFormHtml = `
            <form data-form="review" novalidate class="p-5 rounded-2xl v-elev border v-border space-y-3.5">
                <div class="flex items-center justify-between gap-2">
                    <h3 class="text-sm font-bold v-text">${myRev ? t('edit_review') : t('write_review')}</h3>
                    <div class="flex items-center gap-1" role="group" aria-label="${L('Puanınız', 'Your rating')}">
                        ${[1, 2, 3, 4, 5].map(n => `
                            <button type="button" data-action="select-star" data-value="${n}" aria-pressed="${n === state.selectedStar}" aria-label="${L(`${n} yıldız`, `${n} ${n === 1 ? 'star' : 'stars'}`)}" class="hit p-0.5 ${n <= state.selectedStar ? 'text-amber-500' : 'text-gray-400 dark:text-gray-500'}">
                                <svg class="w-5 h-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                            </button>
                        `).join('')}
                    </div>
                </div>
                <textarea id="revText" rows="3" required minlength="10" maxlength="2000" aria-label="${t('write_review')}" placeholder="${t('review_ph')}" class="w-full px-3.5 py-2.5 rounded-xl border v-border v-input text-sm ring-brand">${myRev ? escapeHtml(myRev.body) : ''}</textarea>
                <p class="text-[11px] v-muted">${t('review_rule')}</p>
                <p id="reviewErr" role="alert" class="hidden text-xs font-semibold text-red-700 dark:text-red-400"></p>
                <div class="flex justify-end gap-2">
                    ${myRev ? `<button type="button" data-action="cancel-edit-review" class="px-4 py-2 rounded-xl border v-border v-card text-xs font-semibold v-sub">${t('btn_cancel')}</button>` : ''}
                    <button type="submit" class="px-5 py-2 rounded-xl bg-brand text-white text-xs font-semibold">${myRev ? t('btn_save') : t('btn_publish')}</button>
                </div>
            </form>
        `;
    } else {
        const st = { pending: L('Onay bekliyor', 'Awaiting approval'), published: L('Yayında', 'Published'), hidden: L('Gizlendi', 'Hidden') }[myRev.status];
        reviewFormHtml = `
            <div class="p-4 rounded-2xl v-elev border v-border space-y-2 text-xs">
                <div class="flex flex-wrap items-center justify-between gap-2"><strong class="v-text">${L('Yorumunuz', 'Your review')} · ${myRev.rating}★ · ${st}</strong>
                    <span class="flex items-center gap-3 font-semibold">
                        <button type="button" data-action="edit-review" data-id="${escapeHtml(myRev.id)}" data-rating="${myRev.rating}" class="hit text-brand hover:underline">${t('btn_edit')}</button>
                        <button type="button" data-action="delete-review" data-id="${escapeHtml(myRev.id)}" class="hit text-red-700 dark:text-red-400 hover:underline">${t('btn_delete')}</button></span></div>
                <p class="v-sub whitespace-pre-line">${escapeHtml(myRev.body)}</p>
                ${myRev.reason ? `<p class="v-muted">${L('Gerekçe', 'Reason')}: ${escapeHtml(myRev.reason)} <a class="text-brand font-semibold" href="${href(`/iletisim?tur=review_appeal&magaza=${s.slug}&yorum=${myRev.id}`)}">${L('İtiraz et', 'Appeal')}</a></p>` : ''}
            </div>`;
    }

    const html = `
            <div class="sticky top-0 z-30 bg-white/95 dark:bg-[#161B22]/95 backdrop-blur-md border-b v-border">
                <div class="max-w-[1200px] mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <button type="button" data-action="close-store" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl v-elev hover:opacity-85 text-xs sm:text-sm font-semibold v-text transition-opacity shrink-0">
                            <i data-lucide="arrow-left" class="w-4 h-4"></i>
                            <span class="sr-only sm:not-sr-only">${t('back_to_stores')}</span>
                        </button>
                        <div class="hidden min-[375px]:flex items-center gap-2 pl-2 sm:pl-3 border-l v-border min-w-0">
                            ${renderStoreLogo(s, 'sm', false)}
                            <span class="text-sm font-bold v-text truncate">${escapeHtml(s.name)}</span>
                        </div>
                    </div>
                    <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
                        <button type="button" data-action="share-store" data-id="${escapeHtml(s.id)}" title="${t('btn_share')}" aria-label="${t('btn_share')}" class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border v-border v-card hover:border-brand text-xs font-semibold v-sub">
                            <i data-lucide="share-2" class="w-4 h-4"></i>
                            <span class="hidden md:inline">${t('btn_share')}</span>
                        </button>
                        <button type="button" data-action="toggle-compare" data-id="${escapeHtml(s.id)}" title="${t('compare_btn')}" aria-label="${t('compare_btn')}" aria-pressed="${isCmp}" class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold ${isCmp ? 'border-brand bg-brand-soft text-brand' : 'v-border v-card v-sub'}">
                            <i data-lucide="scale" class="w-4 h-4"></i>
                            <span class="hidden md:inline">${isCmp ? t('compare_added') : t('compare_btn')}</span>
                        </button>
                        <button type="button" data-action="toggle-favorite" data-id="${escapeHtml(s.id)}" aria-label="${t('add_to_fav')}" aria-pressed="${isFav}" class="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-semibold ${isFav ? 'text-red-700 dark:text-red-400 border-red-300 dark:border-red-500/40 bg-red-50 dark:bg-red-500/10' : 'v-border v-card v-sub'}">
                            <svg class="w-4 h-4" viewBox="0 0 24 24" fill="${isFav ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                            <span class="hidden lg:inline">${isFav ? t('in_favs') : t('add_to_fav')}</span>
                        </button>
                        <a href="${safeLink}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" class="px-3.5 sm:px-4 py-2 rounded-xl bg-brand text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors">
                            ${t('visit_official')}
                        </a>
                    </div>
                </div>
            </div>

            <div class="max-w-[1200px] mx-auto w-full px-4 sm:px-6 py-6 sm:py-8 space-y-6 flex-1">
                <div data-css="--store-brand:${brand}" class="store-detail-hero relative min-h-[220px] sm:min-h-[260px] rounded-3xl overflow-hidden flex items-end shadow-md border border-white/10">
                    <img src="${escapeHtml(coverPhoto(s, 1200, false))}"
                         alt=""
                         decoding="async"
                         data-fallback="art"
                         data-fallback-label="${escapeHtml(s.name)}"
                         data-brand-color="${brand}"
                         class="absolute inset-0 w-full h-full object-cover opacity-70">
                    <div class="store-detail-overlay absolute inset-0"></div>
                    <div class="store-cover-brand-line absolute inset-x-0 bottom-0 z-20"></div>
                    <div class="relative z-10 w-full p-6 sm:p-8 flex flex-col md:flex-row md:items-end justify-between gap-5">
                        <div class="flex items-start sm:items-end gap-4">
                            ${renderStoreLogo(s, 'lg', true)}
                            <div class="text-white space-y-1.5">
                                <div class="flex flex-wrap items-center gap-2">
                                    <span class="inline-block px-2.5 py-0.5 rounded-full bg-white/15 backdrop-blur-sm text-xs font-semibold">${escapeHtml(catName)}</span>
                                    ${placementBadge(s)}
                                    ${known(s, 'address') ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-700 text-white text-xs font-semibold">✓ ${t('verified_badge')}</span>` : ''}
                                    ${storeDeals.length ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-400 text-gray-950 text-xs font-extrabold">🎟️ ${storeDeals.length} ${t('active_coupon_badge')}</span>` : ''}
                                </div>
                                <h1 class="text-2xl sm:text-4xl font-extrabold tracking-tight">${escapeHtml(s.name)}</h1>
                                <p class="text-xs sm:text-sm text-gray-200 max-w-2xl leading-relaxed">${escapeHtml(tx(s.desc))}</p>
                            </div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                            <a href="${safeLink}" target="_blank" rel="noopener noreferrer" data-action="track-store-click" data-id="${escapeHtml(s.id)}" class="px-5 py-3 rounded-xl bg-brand text-white text-xs sm:text-sm font-semibold shadow-md transition-colors">${t('visit_official')}</a>
                            ${svLink ? `<a href="${svLink}" target="_blank" rel="noopener noreferrer" class="px-4 py-3 rounded-xl bg-gray-950/50 hover:bg-gray-950/70 backdrop-blur-sm text-white text-xs sm:text-sm font-semibold border border-white/25 transition-colors">${t('view_on_sikayetvar')}</a>` : ''}
                        </div>
                    </div>
                </div>

                <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('vitrintr_score')}</div>
                        ${stats.avg == null ? `<p class="mt-2 text-sm font-semibold v-sub">${t('no_rating')}</p>` : `<div class="mt-2 flex items-baseline gap-2">
                            <span class="text-2xl sm:text-3xl font-extrabold v-text">${stats.avg}</span>
                            <span class="text-xs font-semibold v-muted">/ 5</span>
                        </div>
                        <div class="mt-1.5 flex items-center gap-1.5">
                            ${renderStars(stats.numericAvg, 'w-3.5 h-3.5')}
                            <span class="text-xs v-muted">(${stats.count})</span>
                        </div>`}
                    </div>

                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('checked_title')}</div>
                        <div class="mt-2 flex items-baseline gap-2">
                            <span class="text-2xl sm:text-3xl font-extrabold v-text">${TERM_FIELDS.filter(f => known(s, f)).length}</span>
                            <span class="text-xs font-semibold v-muted">/ ${TERM_FIELDS.length}</span>
                        </div>
                        <p class="mt-1.5 text-xs v-muted">${t('checked_hint')}</p>
                    </div>

                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('delivery')} & ${t('shipping_fee')}</div>
                        <div class="mt-2 text-lg sm:text-xl font-extrabold v-text">${termHtml(s, 'delivery')}</div>
                        <div class="mt-1 text-xs font-semibold"><span aria-hidden="true">🚚</span> ${termHtml(s, 'shipping', isFree(s) ? 'text-emerald-700 dark:text-emerald-400' : 'v-sub')}</div>
                    </div>

                    <div class="v-card p-4 sm:p-5 rounded-2xl border v-border">
                        <div class="text-[11px] font-bold uppercase tracking-wider v-muted">${t('returns')} & ${t('installment')}</div>
                        <div class="mt-2 text-lg sm:text-xl font-extrabold v-text">${termHtml(s, 'returns')}</div>
                        <div class="mt-1 text-xs">${termHtml(s, 'installments', 'v-sub')}</div>
                    </div>
                </div>

                <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                    <div class="lg:col-span-8 space-y-6">
                        <div class="v-card p-5 sm:p-6 rounded-2xl border v-border space-y-3.5">
                            <h2 class="text-base font-extrabold v-text">${t('search_in_store')}</h2>
                            <form data-form="in-store-search" data-store-id="${escapeHtml(s.id)}" class="flex gap-2">
                                <input id="inStoreQ" type="text" maxlength="100" aria-label="${t('search_in_store')}" placeholder="${t('search_in_store_ph')}" class="min-w-0 flex-1 px-4 py-2.5 rounded-xl border v-border v-input text-sm ring-brand">
                                <button type="submit" class="px-5 py-2.5 rounded-xl bg-brand text-white text-sm font-semibold shrink-0">${t('btn_search')} ↗</button>
                            </form>
                            <div class="flex flex-wrap gap-1.5">
                                ${(s.tags || []).map(tag => `
                                    <button type="button" data-action="search-tag-in-store" data-id="${escapeHtml(s.id)}" data-value="${escapeHtml(tag)}" class="px-3 py-1 rounded-full v-elev hover:border-brand border v-border text-xs font-medium v-sub transition-colors">${escapeHtml(tag)} ↗</button>
                                `).join('')}
                            </div>
                        </div>

                        ${storeDeals.length ? `
                            <div class="v-card p-5 sm:p-6 rounded-2xl border border-brand/30 space-y-3">
                                <div class="flex items-center gap-2">
                                    <i data-lucide="ticket-percent" class="w-4 h-4 text-brand"></i>
                                    <h2 class="text-base font-extrabold v-text">${t('store_coupons')}</h2>
                                </div>
                                <div class="space-y-3">
                                    ${storeDeals.map(d => `
                                        <div id="firsat-${escapeHtml(d.id)}" class="p-4 rounded-xl v-elev border space-y-3 ${d.id === state.focusDealId ? 'border-brand' : 'v-border'}">
                                            <div class="flex flex-wrap items-center justify-between gap-3">
                                                <div>
                                                    <div class="flex items-center gap-2">
                                                        <span class="px-2 py-0.5 rounded-md bg-brand-soft text-brand text-[11px] font-extrabold">${escapeHtml(discountText(d))}</span>
                                                        <span class="text-xs font-bold v-text">${escapeHtml(tx(d.title))}</span>
                                                    </div>
                                                    <p class="text-xs v-muted mt-1">${escapeHtml(tx(d.summary))}</p>
                                                </div>
                                                ${d.code ? `<button type="button" data-action="copy-coupon" data-code="${escapeHtml(d.code)}" class="px-3.5 py-2 rounded-xl border border-dashed border-brand text-brand bg-brand-soft font-mono text-xs font-extrabold">${escapeHtml(d.code)} · ${t('btn_copy')}</button>` : `<span class="text-xs v-muted">${t('no_code')}</span>`}
                                            </div>
                                            <p class="text-xs v-sub">${L('Alt limit', 'Minimum')}: <strong>${escapeHtml(minText(d))}</strong> · ${t('deals_expires')}: <strong>${escapeHtml(dealWhen(d))}</strong></p>
                                            ${dealFactsHtml(d, d.id === state.focusDealId)}
                                            <button type="button" data-action="share-deal" data-id="${escapeHtml(d.id)}" class="hit text-xs font-semibold text-brand hover:underline">${t('share_deal')}</button>
                                            <div class="pt-2 border-t v-border">
                                                ${renderCouponVoteRow(d)}
                                            </div>
                                        </div>
                                    `).join('')}
                                </div>
                            </div>
${basketHtml(s, storeDeals)}
                        ` : ''}

                        <div class="v-card p-5 sm:p-6 rounded-2xl border v-border space-y-3">
                            <h2 class="text-base font-extrabold v-text">${t('about_store')}</h2>
                            <p class="text-sm v-sub leading-relaxed">${escapeHtml(tx(s.desc))}</p>
                            ${svLink ? `<p class="text-xs v-muted leading-relaxed">${t('sikayetvar_note')}</p>` : ''}
                        </div>

                        <div class="v-card p-5 sm:p-6 rounded-2xl border v-border space-y-5">
                            <div class="flex flex-wrap items-center justify-between gap-2">
                                <h2 class="text-base font-extrabold v-text">${t('reviews_title')} (${stats.count})</h2>
                                <div class="flex items-center gap-2">
                                    <select data-change-action="review-sort" aria-label="${L('Yorum sıralama', 'Sort reviews')}" class="px-3 py-1.5 rounded-xl border v-border v-input text-xs font-semibold">
                                        <option value="newest" ${state.reviewSort==='newest'?'selected':''}>${t('rev_sort_newest')}</option>
                                        <option value="highest" ${state.reviewSort==='highest'?'selected':''}>${t('rev_sort_highest')}</option>
                                        <option value="helpful" ${state.reviewSort==='helpful'?'selected':''}>${t('rev_sort_helpful')}</option>
                                    </select>
                                    ${stats.avg == null ? '' : `<span class="text-sm font-bold v-text">${stats.avg} / 5</span>`}
                                </div>
                            </div>

                            <div class="p-4 rounded-2xl v-elev border v-border space-y-1.5 ${stats.count ? '' : 'hidden'}">
                                ${[5,4,3,2,1].map((st, idx) => {
                                    const cnt = stats.dist[idx] || 0;
                                    const pct = stats.count ? Math.round((cnt / stats.count) * 100) : 0;
                                    return `
                                        <div class="flex items-center gap-3 text-xs">
                                            <span class="w-7 v-sub font-semibold">${st}★</span>
                                            <div class="flex-1 h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden"><div class="h-full bg-amber-400 rounded-full" data-css="width:${pct}%"></div></div>
                                            <span class="w-7 text-right v-muted font-medium">${cnt}</span>
                                        </div>
                                    `;
                                }).join('')}
                            </div>

                            ${reviewFormHtml}

                            <div class="space-y-3">
                                ${!revs.length ? `<p class="text-sm v-muted py-6 text-center" role="status">${box.status === 'loading' ? L('Yorumlar yükleniyor…', 'Loading reviews…') : box.status === 'error' ? `${L('Yorumlar yüklenemedi.', 'Reviews could not be loaded.')} <button type="button" data-action="retry-reviews" class="hit font-semibold text-brand underline">${L('Yeniden dene', 'Retry')}</button>` : t('no_reviews')}</p>` : revs.map(r => {
                                    const isOwn = myRev && myRev.id === r.id;
                                    const voted = state.me.helpful.includes(r.id);
                                    return `
                                        <div class="p-4 rounded-2xl border v-border space-y-2.5">
                                            <div class="flex items-center justify-between gap-2">
                                                <div class="flex items-center gap-2">
                                                    <span class="text-sm font-bold v-text">${escapeHtml(r.author)}</span>
                                                    <span class="text-xs v-muted">${formatDate(r.at, state.lang)}</span>
                                                </div>
                                                ${renderStars(r.rating)}
                                            </div>
                                            <p class="text-sm v-sub leading-relaxed whitespace-pre-line">${escapeHtml(r.body)}</p>
                                            <div class="pt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
                                                <button type="button" data-action="vote-helpful" data-id="${escapeHtml(r.id)}" aria-pressed="${voted}" ${isOwn ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-colors font-semibold ${voted ? 'border-brand bg-brand-soft text-brand' : 'v-border v-elev v-sub hover:border-brand'}">
                                                    <span aria-hidden="true">👍</span>
                                                    <span>${t('helpful_btn')}</span>
                                                    <span>(${r.helpful})</span>
                                                </button>
                                                <a href="${href(`/iletisim?tur=review_report&magaza=${s.slug}&yorum=${encodeURIComponent(r.id)}`)}" class="hit v-muted font-semibold hover:underline">${L('Bildir', 'Report')}</a>
                                            </div>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    </div>

                    <div class="lg:col-span-4 space-y-6">
                        <div class="v-card p-5 rounded-2xl border v-border space-y-3.5">
                            <h2 class="text-sm font-extrabold v-text">${t('store_info')}</h2>
                            <div class="divide-y v-border text-xs">
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('official_domain')}</span>
                                    <a href="${safeLink}" target="_blank" rel="noopener noreferrer" class="font-semibold text-brand hover:underline truncate">${escapeHtml(s.domain)}</a>
                                </div>
                                <div class="py-2.5 flex items-center justify-between gap-2">
                                    <span class="v-muted">${t('category_lbl')}</span>
                                    <span class="font-semibold v-text">${escapeHtml(catName)}</span>
                                </div>
                                ${TERM_FIELDS.map(f => termRow(s, f)).join('')}
                            </div>
                            <div class="pt-2 space-y-2">
                                <button type="button" data-action="share-store" data-id="${escapeHtml(s.id)}" class="w-full py-2.5 px-3 rounded-xl v-elev hover:opacity-85 border v-border text-xs font-semibold v-text inline-flex items-center justify-center gap-2">
                                    <i data-lucide="share-2" class="w-3.5 h-3.5"></i>
                                    <span>${t('btn_share')}</span>
                                </button>
                                <button type="button" data-action="open-report" data-id="${escapeHtml(s.id)}" class="w-full py-2.5 px-3 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50/70 dark:bg-red-500/10 hover:opacity-85 text-xs font-semibold text-red-700 dark:text-red-400 inline-flex items-center justify-center gap-2">
                                    <i data-lucide="flag" class="w-3.5 h-3.5"></i>
                                    <span>${t('btn_report')}</span>
                                </button>
                            </div>
                        </div>

                        ${similar.length ? `
                            <div class="v-card p-5 rounded-2xl border v-border space-y-3">
                                <h2 class="text-sm font-extrabold v-text">${t('similar_stores')}</h2>
                                <div class="space-y-2">
                                    ${similar.map(sim => `
                                        <a href="${href(`/magaza/${sim.slug}`)}" data-action="open-store" data-id="${escapeHtml(sim.id)}" data-css="--store-brand:${safeHexColor(sim.brandColor)}" class="w-full p-3 rounded-xl border v-border v-elev hover:border-brand text-left flex items-center justify-between gap-3 transition-colors">
                                            <div class="flex items-center gap-2.5 min-w-0">
                                                ${renderStoreLogo(sim, 'sm', false)}
                                                <div class="min-w-0">
                                                    <div class="text-xs font-bold v-text truncate">${escapeHtml(sim.name)}</div>
                                                    <div class="text-[11px] v-muted truncate">${escapeHtml(sim.domain)}</div>
                                                </div>
                                            </div>
                                            <i data-lucide="chevron-right" class="w-4 h-4 v-muted shrink-0"></i>
                                        </a>
                                    `).join('')}
                                </div>
                            </div>
                        ` : ''}
                    </div>
                </div>
            </div>
        `;
    setHtml(body, html);
    for (const [id, v] of keep) if ($(id)) $(id).value = v;
    if (!isNew) { [...body.querySelectorAll('details')].forEach((d, i, all) => { if (all.length === opened.length) d.open = opened[i]; }); modal.scrollTop = top; }
}

function handleInStoreSearch(storeId) {
    const q = $('inStoreQ').value.trim(), s = storeById(storeId);
    track('store_out', s.id);
    window.open(q && s.searchUrl ? fillSearch(s.searchUrl, q) : s.url, '_blank', 'noopener,noreferrer');
}
async function handleReviewSubmit(form) {
    const s = storeById(state.activeStoreId), text = $('revText').value.trim();
    if (!state.selectedStar) return setErr('reviewErr', L('Önce yıldızlardan puanınızı seçin.', 'Choose a star rating first.'));
    if (text.length < 10) return setErr('reviewErr', L('En az 10 karakter yazın.', 'Write at least 10 characters.'));
    await busy(form, 'reviewErr', async () => {
        await api('POST', '/api/v1/reviews', { storeId: s.id, rating: state.selectedStar, body: text });
        await loadMe();
        state.editingReviewId = null;
        await loadReviews(s.id, true);
        showToast(t('toast_review_saved'));
    });
}
async function deleteReview(id) {
    if (!window.confirm(L('Yorumunuz silinsin mi?', 'Delete your review?'))) return;
    try { await api('DELETE', `/api/v1/reviews/${id}`); state.editingReviewId = null; state.selectedStar = 0; await loadMe(); await loadReviews(state.activeStoreId, true); showToast(t('toast_review_deleted')); }
    catch (e) { showToast(e.message, true); }
}
async function toggleHelpful(id) {
    try {
        const r = await api('POST', `/api/v1/reviews/${id}/helpful`), rev = state.reviews[state.activeStoreId].items.find(x => x.id === id);
        rev.helpful = r.count;
        state.me = { ...state.me, helpful: r.helpful ? [...state.me.helpful, id] : state.me.helpful.filter(x => x !== id) };
        renderStoreModal();
    } catch (e) { showToast(e.message, true); }
}

// ------------------------------------------------------------
// 13. BİLDİRİM VE İLETİŞİM: başvurular takip numarasıyla kaydedilir
// ------------------------------------------------------------
let ticketKey = crypto.randomUUID();
function openReportModal(storeId) {
    $('reportForm').reset();
    setErr('reportErr', '');
    $('repStoreId').value = storeId;
    $('repStoreName').textContent = storeById(storeId).name;
    $('repEmail').value = getUser()?.email || '';
    ticketKey = crypto.randomUUID();
    openModal('reportModal');
}
async function handleReportSubmit(form) {
    if ($('repHp').value) return;
    const reason = $('repReason'), note = $('repNote').value.trim(), email = $('repEmail').value.trim();
    if (note.length < 10) return setErr('reportErr', L('Açıklamaya en az 10 karakter yazın.', 'Write at least 10 characters.'));
    if (!$('repEmail').checkValidity()) return setErr('reportErr', L('Geçerli bir e-posta yazın veya boş bırakın.', 'Enter a valid email or leave it blank.'));
    await busy(form, 'reportErr', async () => {
        const r = await api('POST', '/api/v1/tickets', { key: ticketKey, type: reason.selectedIndex === 0 ? 'broken_link' : 'wrong_info', storeId: $('repStoreId').value, email, message: `${reason.selectedOptions[0].textContent}: ${note}` });
        closeModal('reportModal');
        showToast(`${t('toast_report_sent')} ${r.ref}`);
    });
}
function openContactModal() {
    resetContactForm();
    const u = getUser();
    if (u) { $('cName').value = u.name; $('cEmail').value = u.email; }
    openModal('contactModal');
}
const toggleSuggestUrlField = () => $('cStoreUrlWrap').classList.toggle('hidden', $('cType').value !== 'store');
function resetContactForm() {
    $('contactForm').reset();
    $('contactForm').classList.remove('hidden');
    $('contactSuccessBox').classList.add('hidden');
    setErr('contactErr', '');
    toggleSuggestUrlField();
    ticketKey = crypto.randomUUID();
}
async function handleContactSubmit(form) {
    if ($('cHp').value) return;
    const type = $('cType'), msg = $('cMsg').value.trim(), url = type.value === 'store' ? $('cStoreUrl').value.trim() : '';
    if (msg.length < 10) return setErr('contactErr', L('Mesaja en az 10 karakter yazın.', 'Write at least 10 characters.'));
    if (!$('cEmail').checkValidity()) return setErr('contactErr', L('Geçerli bir e-posta yazın veya boş bırakın.', 'Enter a valid email or leave it blank.'));
    if (url && !safeHttpsUrl(url)) return setErr('contactErr', L('Mağaza adresi https:// ile başlamalı.', 'The store URL must start with https://.'));
    await busy(form, 'contactErr', async () => {
        const r = await api('POST', '/api/v1/tickets', { key: ticketKey, type: type.value === 'store' ? 'suggest_store' : 'contact', name: $('cName').value.trim(), email: $('cEmail').value.trim(), url, message: `${type.selectedOptions[0].textContent}: ${msg}` });
        $('contactRef').textContent = r.ref;
        $('contactTrackLink').href = href(`/takip?no=${r.ref}`);
        form.classList.add('hidden');
        $('contactSuccessBox').classList.remove('hidden');
    });
}

// ------------------------------------------------------------
// 14. ÜYELİK
// ------------------------------------------------------------
function openAuthModal(tab = 'login') { switchAuthTab(tab); openModal('authModal'); }
function switchAuthTab(tab) {
    const isLogin = tab === 'login', closed = !state.me.signUp;
    $('authTitle').textContent = isLogin ? t('btn_login') : t('btn_register');
    $('loginForm').classList.toggle('hidden', !isLogin);
    $('registerForm').classList.toggle('hidden', isLogin || closed);
    $('signupClosed').classList.toggle('hidden', isLogin || !closed);
    $('registerDone').classList.add('hidden');
    $('totpForm').classList.add('hidden');
    $('authTabLogin').className = isLogin ? 'py-3 text-brand border-b-2 border-brand' : 'py-3 v-muted';
    $('authTabReg').className = !isLogin ? 'py-3 text-brand border-b-2 border-brand' : 'py-3 v-muted';
    $('authTabLogin').setAttribute('aria-pressed', String(isLogin));
    $('authTabReg').setAttribute('aria-pressed', String(!isLogin));
    for (const id of ['loginErr', 'regErr', 'totpErr']) setErr(id, '');
}
function updateStrength(pw) {
    let score = 0;
    if (pw.length >= 8) score++;
    if (/[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(pw)) score++;
    if (/\d/.test(pw)) score++;
    if (/[^a-zA-Z0-9]/.test(pw) || pw.length >= 12) score++;
    const colors = ['bg-red-500', 'bg-orange-400', 'bg-blue-500', 'bg-emerald-500'];
    for (let i = 1; i <= 4; i++) {
        document.getElementById('sb' + i).className = 'h-1 rounded ' + (i <= score ? colors[score - 1] : 'bg-gray-200 dark:bg-gray-700');
    }
}
async function signedIn() {
    const merged = await mergeGuestFavs();
    await loadMe();
    for (const id of ['loginForm', 'registerForm', 'totpForm']) $(id).reset();
    closeModal('authModal');
    afterMe();
    showToast(merged || t('toast_welcome'));
}
const handleLogin = form => busy(form, 'loginErr', async () => {
    if ($('loginHp').value) return;
    const r = await auth('sign-in/email', { email: $('loginEmail').value.trim(), password: $('loginPass').value });
    if (!r?.twoFactorRedirect) return signedIn();
    form.classList.add('hidden');
    $('totpForm').classList.remove('hidden');
    $('totpCode').focus();
});
const handleTotp = form => busy(form, 'totpErr', async () => {
    const backup = $('totpBackup').checked;
    await auth(backup ? 'two-factor/verify-backup-code' : 'two-factor/verify-totp', { code: $('totpCode').value.replace(backup ? /\s/g : /\D/g, '') });
    await signedIn();
});
async function handleRegister(form) {
    if ($('regHp').value) return;
    const first = $('regFirst').value.trim(), last = $('regLast').value.trim(), pw = $('regPass').value, bad = m => setErr('regErr', m);
    if (!first || !last) return bad(L('Adınızı ve soyadınızı yazın.', 'Enter your first and last name.'));
    if (!$('regEmail').checkValidity()) return bad(L('Geçerli bir e-posta yazın.', 'Enter a valid email.'));
    if (pw.length < 10) return bad(t('pass_hint'));
    if (pw !== $('regPass2').value) return bad(L('Şifreler aynı değil.', 'Passwords do not match.'));
    if (!$('regTerms').checked) return bad(L('Gizlilik metnini okuduğunuzu işaretleyin.', 'Confirm that you have read the privacy notice.'));
    await busy(form, 'regErr', async () => {
        await auth('sign-up/email', { name: `${first} ${last}`, email: $('regEmail').value.trim(), password: pw, callbackURL: href('/hesap') });
        form.reset();
        form.classList.add('hidden');
        $('registerDone').classList.remove('hidden');
    });
}
async function logout() {
    try { await auth('sign-out'); } catch (e) { showToast(e.message, true); return; }
    state.me = { ...GUEST, signUp: state.me.signUp };
    closeModal('profileModal');
    afterMe();
    showToast(t('toast_logout'));
}
function openProfileModal(tab) {
    const u = getUser();
    if (!u) return openAuthModal('login');
    if (tab === 'favorites' || tab === 'reviews') state.profileTab = tab;
    toggleUserMenu(false);
    const favStores = favIds().map(storeById).filter(Boolean), myRevs = state.me.reviews, isFavTab = state.profileTab !== 'reviews';
    const tabBtn = (id, on, label) => `<button type="button" data-action="open-profile" data-tab="${id}" aria-pressed="${on}" class="py-3 border-b-2 transition-colors ${on ? 'border-brand text-brand' : 'border-transparent v-muted'}">${label}</button>`;
    setHtml($('profileModalBody'), `
        <div class="flex items-center justify-between gap-3 pb-4 border-b v-border">
            <div class="flex items-center gap-3 min-w-0">
                <div class="w-12 h-12 rounded-2xl bg-brand-static text-white text-base font-bold flex items-center justify-center shrink-0">${escapeHtml(initials(u))}</div>
                <div class="min-w-0">
                    <div class="text-base font-bold v-text truncate">${escapeHtml(u.name)}</div>
                    <div class="text-xs v-muted truncate">${escapeHtml(u.email)}</div>
                </div>
            </div>
            <button type="button" data-action="logout" class="px-3 py-1.5 rounded-xl bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-400 text-xs font-semibold shrink-0">${t('menu_logout')}</button>
        </div>
        <div class="flex flex-wrap gap-4 pt-3 text-xs font-semibold"><a href="${href('/hesap')}" class="hit text-brand hover:underline">${t('menu_account')}</a>${u.staff ? `<a href="/yonetim" class="hit text-brand hover:underline">${t('admin_panel_btn')}</a>` : ''}</div>
        <div class="grid grid-cols-2 border-b v-border text-xs font-semibold mt-2">${tabBtn('favorites', isFavTab, `${t('menu_favorites')} (${favStores.length})`)}${tabBtn('reviews', !isFavTab, `${t('menu_reviews')} (${myRevs.length})`)}</div>
        <div class="mt-4">
            ${isFavTab ? (!favStores.length
        ? `<p class="text-xs v-muted py-8 text-center">${L('Henüz favori mağaza eklemediniz.', 'No favorite stores yet.')}</p>`
        : `<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        ${favStores.map(s => `
                            <div class="p-3 rounded-xl border v-border v-elev flex items-center justify-between gap-2">
                                <div class="flex items-center gap-2.5 min-w-0">
                                    <span class="w-2.5 h-2.5 rounded-full shrink-0" data-css="background:${safeHexColor(s.brandColor)}"></span>
                                    <span class="text-xs font-bold v-text truncate">${escapeHtml(s.name)}</span>
                                </div>
                                <div class="flex items-center gap-3 shrink-0 text-xs">
                                    <button type="button" data-action="open-store-from-modal" data-id="${escapeHtml(s.id)}" data-close="profileModal" class="hit text-brand font-semibold">${t('inspect')}</button>
                                    <button type="button" data-action="remove-fav-profile" data-id="${escapeHtml(s.id)}" aria-label="${L(`${escapeHtml(s.name)} favorilerden çıkar`, `Remove ${escapeHtml(s.name)}`)}" class="hit text-red-700 dark:text-red-400 font-bold w-6 h-6">×</button>
                                </div>
                            </div>
                        `).join('')}
                    </div>`) : (!myRevs.length
        ? `<p class="text-xs v-muted py-8 text-center">${L('Henüz değerlendirme yazmadınız.', 'No reviews written yet.')}</p>`
        : `<div class="space-y-2.5">
                        ${myRevs.map(r => `
                                <div class="p-3.5 rounded-xl border v-border v-elev flex items-start justify-between gap-3">
                                    <div class="min-w-0">
                                        <div class="text-xs font-bold v-text">${escapeHtml(r.store)} · <span class="text-amber-700 dark:text-amber-400">${r.rating}★</span> <span class="font-normal v-muted ml-1">${formatDate(r.updatedAt, state.lang)}${r.status === 'pending' ? ` · ${L('onay bekliyor', 'awaiting approval')}` : r.status === 'hidden' ? ` · ${L('gizlendi', 'hidden')}` : ''}</span></div>
                                        <p class="text-xs v-sub mt-1 leading-relaxed">${escapeHtml(r.body)}</p>
                                    </div>
                                    <button type="button" data-action="open-store-from-modal" data-id="${escapeHtml(r.storeId)}" data-close="profileModal" class="hit text-xs font-semibold text-brand shrink-0">${t('inspect')}</button>
                                </div>
                            `).join('')}
                    </div>`)}
        </div>
    `);
    if (!isOpen('profileModal')) openModal('profileModal');
}
function toggleUserMenu(on) {
    const d = $('userDropdown'), open = on ?? d.classList.contains('hidden');
    d.classList.toggle('hidden', !open);
    $('userMenuBtn').setAttribute('aria-expanded', String(open));
}

// ------------------------------------------------------------
// 15. KULLANICI İŞLEMLERİ
// ------------------------------------------------------------
function syncSearch(val, push = true) {
    clearTimeout(searchDebounceTimer);
    state.query = val.slice(0, 100);
    paintSearchInputs();
    state.visibleLimit = 24;
    renderDirectSearchBar();
    renderStores();
    syncListUrl(push);
}
function clearSearch() { closeAllAutocompletes(); syncSearch(''); }
function submitSearch(val) {
    closeAllAutocompletes();
    syncSearch(val);
    if (val.trim()) track($('storesGrid').children.length ? 'search' : 'search_empty');
    scrollToId('storesSection');
}
function selectCategory(catId, scroll) {
    state.activeCat = catId;
    state.visibleLimit = 24;
    renderCategoryGrid();
    renderCategoryPills();
    renderDirectSearchBar();
    renderStores();
    syncListUrl(true);
    if (scroll) scrollToId('storesSection');
}
async function toggleFavorite(storeId) {
    const on = favIds().includes(storeId);
    if (state.me.user) {
        try { state.me = { ...state.me, favorites: (await api(on ? 'DELETE' : 'PUT', `/api/v1/me/favorites/${encodeURIComponent(storeId)}`)).favorites }; }
        catch (e) { showToast(e.message, true); return; }
    } else if (!write('favs', on ? favIds().filter(x => x !== storeId) : [storeId, ...favIds()])) { storageFail(); return; }
    showToast(on ? t('toast_fav_rem') : state.me.user ? t('toast_fav_add') : t('toast_fav_local'));
    syncCardButtons();
    if (state.favOnly) renderStores();
    refreshStoreModal();
    if (isOpen('profileModal')) openProfileModal();
}
function setFavOnly(on) {
    state.favOnly = on;
    state.visibleLimit = 24;
    renderStores();
    syncListUrl(true);
}
function updateFilter(key, val) {
    state.filters[key] = val;
    state.visibleLimit = 24;
    renderStores();
    syncListUrl();
}
function resetFilters() {
    clearTimeout(searchDebounceTimer);
    Object.assign(state, { activeCat: 'all', favOnly: false, sort: 'popular', filters: { ...NO_FILTERS }, query: '', visibleLimit: 24 });
    paintSearchInputs();
    renderAll();
    setUrl(href('/'), true);
    updateDocumentTitle();
}
function setMobileTab(tab) {
    document.querySelectorAll('#mobileBottomNav [data-mob-tab]').forEach(btn => {
        btn.classList.toggle('mob-nav-active', btn.getAttribute('data-mob-tab') === tab);
        if (btn.getAttribute('data-mob-tab') === tab) btn.setAttribute('aria-current', 'true'); else btn.removeAttribute('aria-current');
    });
}
function paintTheme() {
    const dark = document.documentElement.classList.contains('dark');
    $('themeIconSun').classList.toggle('hidden', !dark);
    $('themeIconMoon').classList.toggle('hidden', dark);
    $('themeToggleBtn').setAttribute('aria-pressed', String(dark));
    document.querySelector('meta[name="theme-color"]').setAttribute('content', dark ? '#0D1117' : '#ffffff');
}
function toggleTheme() {
    const dark = document.documentElement.classList.toggle('dark');
    if (!write('theme', dark ? 'dark' : 'light')) storageFail();
    paintTheme();
}

// ------------------------------------------------------------
// 16. OLAYLAR
// ------------------------------------------------------------
const ACTIONS = {
    'reset-filters': () => resetFilters(),
    'go-section': el => {
        const id = el.dataset.value;
        if (id === 'dealsSection') { state.dealsExpanded = true; renderDealsSection(); if (!hasListState() && state.activeCat === 'all' && !state.favOnly) setUrl(href('/firsatlar'), true); }
        scrollToId(id);
    },
    'toggle-theme': () => toggleTheme(),
    'set-lang': el => setLang(el.dataset.value),
    'install-pwa': async () => { if (!(await install())) showToast(t('ios_install')); },
    'open-auth': el => openAuthModal(el.dataset.tab),
    'switch-auth-tab': el => switchAuthTab(el.dataset.tab),
    'toggle-pass': el => { const i = $(el.dataset.target); i.type = i.type === 'password' ? 'text' : 'password'; el.setAttribute('aria-pressed', String(i.type === 'text')); },
    'toggle-user-dropdown': () => toggleUserMenu(),
    'open-admin': () => { location.href = '/yonetim'; },
    'open-profile': el => openProfileModal(el.dataset.tab),
    'logout': () => logout(),
    'open-contact': () => openContactModal(),
    'reset-contact-form': () => resetContactForm(),
    'copy-contact-email': async () => { const ok = await copyText(state.settings.contactEmail); showToast(ok ? t('toast_copied') : state.settings.contactEmail, !ok); },
    'clear-search': () => { clearSearch(); if (!modalStack.length) $('heroSearch').focus({ preventScroll: true }); },
    'quick-search': el => submitSearch(el.dataset.value),
    'clear-recent': () => { drop('recent'); renderRecentlyViewed(); },
    'toggle-expired-deals': () => { state.showExpiredDeals = !state.showExpiredDeals; if (state.showExpiredDeals) state.dealsExpanded = true; renderDealsSection(); },
    'toggle-deals-expanded': () => { state.dealsExpanded = !state.dealsExpanded; renderDealsSection(); },
    'copy-coupon': el => copyCoupon(el.dataset.code),
    'vote-coupon': el => voteCoupon(el.dataset.id, el.dataset.vote),
    'select-category': el => selectCategory(el.dataset.id, el.dataset.scroll === 'true'),
    'toggle-adv-filters': el => { const hidden = $('advancedFilterPanel').classList.toggle('hidden'); el.setAttribute('aria-expanded', String(!hidden)); },
    'toggle-coupon-filter': () => updateFilter('hasActiveCoupon', !state.filters.hasActiveCoupon),
    'toggle-fav-filter': () => setFavOnly(!state.favOnly),
    'nav-favorites': () => { setFavOnly(true); scrollToId('storesSection'); },
    'clear-filter': el => { const { key, value } = el.dataset; updateFilter(key, key === 'minVitrin' ? 0 : value === 'false' ? false : value); },
    'load-more': () => { state.visibleLimit += 24; renderStores(); },
    'show-all-remaining': () => { state.visibleLimit = 500; renderStores(); },
    'open-store': el => openStoreModal(el.dataset.id),
    'open-deal': el => openStoreModal(state.deals.find(d => d.id === el.dataset.id).storeId, true, el.dataset.id),
    'open-store-from-modal': el => {
        if (el.dataset.close === 'compareModal') hideCompare(); else closeModal(el.dataset.close);
        openStoreModal(el.dataset.id);
        setUrl(href(`/magaza/${storeById(el.dataset.id).slug}`), false, { over: Boolean(history.state?.over) });
    },
    'close-store': () => closeStoreModal(),
    'track-store-click': el => track('store_out', el.dataset.id),
    'toggle-compare': el => toggleCompare(el.dataset.id),
    'remove-compare-modal': el => { changeCompare(compareList().map(s => s.id).filter(x => x !== el.dataset.id)); $('compareModal').querySelector('button').focus(); },
    'clear-compare': () => setCompare([]),
    'open-compare': () => openCompareModal(),
    'share-compare': () => share(t('compare_modal_title'), location.origin + compareUrl()),
    'toggle-favorite': el => toggleFavorite(el.dataset.id),
    'remove-fav-profile': el => toggleFavorite(el.dataset.id),
    'share-store': el => { const s = storeById(el.dataset.id); return share(`${s.name} · VitrinTR`, `${location.origin}${href(`/magaza/${s.slug}`)}`); },
    'share-deal': el => { const d = state.deals.find(x => x.id === el.dataset.id); return share(tx(d.title), `${location.origin}${href(`/firsat/${d.slug}`)}`); },
    'open-report': el => openReportModal(el.dataset.id),
    'close-modal': el => closeModal(el.dataset.modal),
    'search-tag-in-store': el => { $('inStoreQ').value = el.dataset.value; handleInStoreSearch(el.dataset.id); },
    'select-star': el => { state.selectedStar = Number(el.dataset.value); renderStoreModal(); },
    'cancel-edit-review': () => { state.editingReviewId = null; renderStoreModal(true); },
    'edit-review': el => { state.editingReviewId = el.dataset.id; state.selectedStar = Number(el.dataset.rating); renderStoreModal(); $('revText').focus(); },
    'delete-review': el => deleteReview(el.dataset.id),
    'vote-helpful': el => toggleHelpful(el.dataset.id),
    'retry-reviews': () => loadReviews(state.activeStoreId, true),
    'ac-open-store': el => { closeAllAutocompletes(); openStoreModal(el.dataset.id); },
    'ac-select-cat': el => { closeAllAutocompletes(); state.query = ''; paintSearchInputs(); selectCategory(el.dataset.id, true); },
    'ac-direct-link': el => { track('store_out', el.dataset.id); closeAllAutocompletes(); },
    'ac-price-compare': () => closeAllAutocompletes(),
    'mobile-tab': el => {
        const tab = el.dataset.mobTab;
        if (tab === 'account') { if (getUser()) openProfileModal('favorites'); else openAuthModal('login'); return; }
        setMobileTab(tab);
        if (tab === 'explore') window.scrollTo({ top: 0, behavior: 'smooth' });
        else if (tab === 'categories') scrollToId('categoriesSection');
        else if (tab === 'deals') ACTIONS['go-section']({ dataset: { value: 'dealsSection' } });
        else { setFavOnly(true); scrollToId('storesSection'); }
    }
};
const FORMS = {
    search: f => submitSearch($(f.dataset.inputId).value), 'in-store-search': f => handleInStoreSearch(f.dataset.storeId), review: handleReviewSubmit,
    basket: () => { state.basketRaw = $('basketAmount').value.trim(); renderStoreModal(); }, login: handleLogin, totp: handleTotp, register: handleRegister, contact: handleContactSubmit, report: handleReportSubmit
};
const CHANGES = {
    'sort-stores': el => { state.sort = el.value; state.visibleLimit = 24; renderStores(); syncListUrl(); },
    'review-sort': el => { state.reviewSort = el.value; renderStoreModal(); },
    'contact-type': toggleSuggestUrlField,
    'compare-diff': el => { state.compareDiff = el.checked; renderCompareModal(); setUrl(compareUrl(), false, history.state); },
    'compare-add': el => { if (el.value) { track('compare_add', el.value); changeCompare([...compareList().map(s => s.id), el.value]); } },
    'compare-replace': el => { if (el.value) changeCompare(compareList().map(s => (s.id === el.dataset.id ? el.value : s.id))); }
};

function initEventDelegation() {
    document.addEventListener('load', e => {
        const img = e.target;
        if (img instanceof HTMLImageElement && img.dataset.brandLogo === 'true') verifyLogoElement(img);
    }, true);
    document.addEventListener('error', e => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement)) return;
        if (img.dataset.brandLogo === 'true') { showMonogramFallback(img); return; }
        if (!img.dataset.fallback || img.dataset.fallbackDone) return;
        img.dataset.fallbackDone = '1';
        if (img.dataset.fallback === 'hide') img.style.display = 'none';
        else img.src = fallbackImg(img.dataset.fallbackLabel, img.dataset.brandColor, img.dataset.fallback !== 'art');
    }, true);

    document.addEventListener('click', e => {
        const target = e.target;
        if (!target.closest('#heroSearchWrap') && !target.closest('#headerSearchWrap')) closeAllAutocompletes();
        if (!target.closest('#memberControls')) toggleUserMenu(false);
        if (target.dataset?.backdropClose) { closeModal(target.dataset.backdropClose); return; }
        const el = target.closest('[data-action]'), run = el && ACTIONS[el.dataset.action];
        if (!run) return;
        // Kart içindeki dış bağlantı, kartın kendi tıklamasını tetiklemez.
        const link = target.closest('a[href]');
        if (link && link !== el) return;
        if (link && link.target !== '_blank') {
            if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
            e.preventDefault();
        }
        void run(el);
    });
    document.addEventListener('submit', e => { const run = FORMS[e.target.dataset.form]; if (run) { e.preventDefault(); void run(e.target); } });
    document.addEventListener('input', e => {
        if (e.target.dataset.searchSource) handleSearchInput(e.target.value, e.target.dataset.searchSource);
        else if (e.target.dataset.inputAction === 'pass-strength') updateStrength(e.target.value);
    });
    document.addEventListener('focusin', e => { if (e.target.dataset?.searchSource) openAutocomplete(e.target.dataset.searchSource); });
    document.addEventListener('focusout', e => { if (e.target.dataset?.searchSource && !e.relatedTarget?.closest?.('[role="listbox"]')) setTimeout(() => { if (!document.activeElement?.dataset.searchSource) closeAllAutocompletes(); }, 150); });
    document.addEventListener('change', e => {
        const el = e.target, key = el.dataset.filterKey;
        if (key) updateFilter(key, el.dataset.filterType === 'float' ? Number(el.value) : el.dataset.filterType === 'bool' ? el.checked : el.value);
        else CHANGES[el.dataset.changeAction]?.(el);
    });
    document.addEventListener('keydown', e => {
        const src = document.activeElement?.dataset?.searchSource;
        if (src && handleAutocompleteKeydown(e, src)) return;
        handleModalFocusTrap(e);
        const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName);
        if (!modalStack.length && (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing))) { e.preventDefault(); focusSmartSearch(); return; }
        if (e.key !== 'Escape') return;
        closeAllAutocompletes();
        if (isOpen('userDropdown')) { toggleUserMenu(false); $('userMenuBtn').focus(); return; }
        const top = modalStack.at(-1)?.id;
        if (top === 'storeModal') closeStoreModal(); else if (top) closeModal(top);
    });

    addEventListener('popstate', () => applyRoute(false));
    addEventListener('hashchange', () => { if (/^#(magaza|kategori|ara)\/|^#firsatlar$/.test(location.hash)) applyRoute(true); });
    addEventListener('online', () => { renderOffline(); void refreshCatalog(); });
    addEventListener('offline', renderOffline);
    // Uzun süre açık kalan veya geri gelen sekme güncel kataloğu alır.
    const wake = () => { if (!document.hidden && Date.now() - catalogAt > 300_000) void refreshCatalog(); };
    document.addEventListener('visibilitychange', wake);
    addEventListener('pageshow', e => { if (e.persisted) wake(); });

    let tick = false;
    addEventListener('scroll', () => {
        if (tick || innerWidth >= 768) return;
        tick = true;
        requestAnimationFrame(() => {
            const y = scrollY + 140, at = id => $(id).getBoundingClientRect().top + scrollY;
            setMobileTab(state.favOnly && y >= at('storesSection') ? 'favorites' : y >= at('categoriesSection') ? 'categories' : !$('dealsSection').classList.contains('hidden') && y >= at('dealsSection') ? 'deals' : 'explore');
            tick = false;
        });
    }, { passive: true });
}

// ------------------------------------------------------------
// 17. BAŞLANGIÇ
// ------------------------------------------------------------
{
    const saved = migrated?.lang || read('lang', null);
    if (saved === 'en' && location.pathname === '/') { state.lang = 'en'; history.replaceState(null, '', '/en' + location.search + location.hash); }
    hydrateCatalog(boot);
    initEventDelegation();
    applyTranslations();
    applySiteSettings();
    createIcons(document);
    paintTheme();
    renderOffline();
    applyRoute(true);
    armExpiry();
    initPwa({
        onInstallable: yes => { $('pwaInstallBtn').classList.toggle('hidden', !yes); $('pwaInstallBtn').classList.toggle('inline-flex', yes); },
        onUpdate: reload => {
            const bar = $('updateBar'), b = document.createElement('button');
            b.type = 'button'; b.className = 'mt-2 px-4 py-2 rounded-xl bg-brand text-white font-semibold'; b.textContent = t('update_btn'); b.addEventListener('click', reload);
            bar.replaceChildren(Object.assign(document.createElement('p'), { textContent: t('update_ready') }), b);
            bar.classList.remove('hidden');
        }
    });
    if (document.documentElement.dataset.cachedAt && navigator.onLine) void refreshCatalog();
    void loadMe().then(() => { afterMe(); document.documentElement.dataset.ready = '1'; });
}
