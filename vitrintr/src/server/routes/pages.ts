// Sunucuda oluşturulan herkese açık sayfalar (SEO ve JS'siz çalışma). İstemci kodu bunları zenginleştirir.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { esc } from '../../shared/text.ts';
import { t, storeCount, dealCount, type Lang } from '../../shared/i18n.ts';
import { icon } from '../../shared/icons.gen.ts';
import { loadCatalog, storeGoneStatus } from '../repo/catalog.ts';
import { listFavorites, listStoreReviews } from '../repo/public.ts';
import { layout, type PageOpts } from '../views/layout.ts';
import { breadcrumbs, categoryIcon, categoryName, codeBox, conditionChips, dealCard, dealKindLabel, discountLabel, emptyState, endsLabel, factDetail, feedbackBlock, monogram, outLink, storeCard } from '../views/components.ts';
import { COMPARE_FIELDS, COMPARE_MAX, compareRows, filterStores, sanitizeCompareIds, searchStores, suggestSpelling, type CatalogPayload, type PublicStore, type StoreFilters } from '../../shared/catalog.ts';
import { FACT_LABELS, PAYMENT_CODES, factState, formatFactValue, paymentLabel } from '../../shared/facts.ts';
import { buildSearchUrl, EXTERNAL_SEARCH_ENGINES } from '../../shared/urls.ts';
import { endsTodayIstanbul } from '../../shared/deals.ts';
import { formatDate, formatDateTime } from '../../shared/time.ts';
import { formatKurus } from '../../shared/money.ts';
import { parseFilters, filtersToQuery, activeFilterCount } from './filters.ts';

export function registerPages(app: FastifyInstance) {
  const db = app.db;
  const site = () => ({ origin: app.cfg.publicOrigin, mode: app.cfg.mode });
  const html = (reply: FastifyReply, req: FastifyRequest, o: PageOpts) =>
    reply.code(o.status ?? 200).type('text/html; charset=utf-8').send(layout(req.ctx, site(), o));
  const cat = (req: FastifyRequest) => loadCatalog(db, req.ctx.now, req.ctx.demo);
  const dealsByStore = (c: CatalogPayload) => { const m = new Map<string, number>(); for (const d of c.deals) m.set(d.storeId, (m.get(d.storeId) ?? 0) + 1); return m; };

  // ---------------- Ana sayfa ----------------
  app.get('/', async (req, reply) => {
    const L = req.ctx.lang;
    const c = cat(req);
    const dc = dealsByStore(c);
    const catCounts = new Map(c.categories.map((x) => [x.id, c.stores.filter((s) => s.categories.includes(x.id)).length]));
    const cats = c.categories.filter((x) => catCounts.get(x.id));
    const deals = c.deals.slice(0, 6);
    const storesById = new Map(c.stores.map((s) => [s.id, s]));
    const body = `
<section class="hero" aria-labelledby="heroTitle">
  ${c.stores.length ? `<p class="hero__pill">${icon('sparkles')}${esc(storeCount(L, c.stores.length))} · ${cats.length} ${L === 'tr' ? 'kategori' : 'categories'}</p>` : ''}
  <h1 id="heroTitle">${L === 'tr' ? 'Aradığın ürünü satan doğru mağazayı bul.' : 'Find the right store for what you want.'}</h1>
  <p class="hero__lead">${L === 'tr' ? 'Mağazaları kategorilere göre keşfet; kargo, iade ve ödeme koşullarını kaynağıyla karşılaştır, sonra mağazaya git.' : 'Explore stores by category, compare shipping, returns and payment conditions with their sources, then visit the store.'}</p>
  ${searchForm(L, '', 'heroSearch')}
  <ul class="hero__examples" aria-label="${esc(t(L, 'search_examples'))}">${['Televizyon', 'Koltuk Takımı', 'Telefon', 'Laptop', 'Spor Ayakkabı', 'Parfüm', 'Kahve Makinesi', 'Kedi Maması'].map((q) => `<li><a class="chip" href="/ara?q=${encodeURIComponent(q)}">${esc(q)}</a></li>`).join('')}</ul>
</section>
${c.stores.length === 0 ? emptyState(L === 'tr' ? 'Henüz yayında mağaza yok' : 'No stores published yet', esc(t(L, 'empty_catalog'))) : ''}
<section class="section" id="recentSection" hidden aria-labelledby="recentTitle">
  <div class="section__head"><h2 id="recentTitle" class="with-icon">${icon('history')}${esc(t(L, 'recent'))}</h2><span class="section__tools"><button type="button" class="linkbtn linkbtn--muted" id="recentClear">${esc(t(L, 'recent_clear'))}</button><button type="button" class="linkbtn linkbtn--muted" id="recentToggle">${esc(t(L, 'recent_off'))}</button></span></div>
  <ul class="recent" id="recentList"></ul>
</section>
${deals.length ? `<section class="section" aria-labelledby="dealsTitle">
  <div class="section__head"><h2 id="dealsTitle" class="with-icon">${icon('ticket-percent')}${L === 'tr' ? 'Güncel kampanya ve kuponlar' : 'Current deals and coupons'}</h2><a href="/firsatlar" class="more">${L === 'tr' ? 'Tüm fırsatlar' : 'All deals'} (${c.deals.length})${icon('chevron-right')}</a></div>
  <p class="section__sub">${L === 'tr' ? 'Kodu tek dokunuşla kopyala, koşulunu oku, çalışıp çalışmadığını bildir.' : 'Copy the code, read its terms and report whether it worked.'}</p>
  <div class="dealgrid">${deals.map((d) => dealCard(d, storesById.get(d.storeId), req.ctx.now, L)).join('')}</div>
</section>` : ''}
${c.stores.length ? `<section class="section" id="kategoriler" aria-labelledby="catTitle">
  <h2 id="catTitle">${L === 'tr' ? 'Alışveriş kategorileri' : 'Shopping categories'}</h2>
  <p class="section__sub">${L === 'tr' ? 'İhtiyacına göre kategori seç, ilgili mağazaları listele.' : 'Pick a category to list its stores.'}</p>
  <ul class="catgrid">${cats.map((x) => `<li><a href="/kategori/${esc(x.id)}" class="catcard cover--${esc(x.id)}">${icon(categoryIcon(x.id))}<span class="catcard__name">${esc(x.name[L])}</span><span class="catcard__n">${esc(storeCount(L, catCounts.get(x.id) ?? 0))}</span></a></li>`).join('')}</ul>
</section>
<section class="section" aria-labelledby="storesTitle">
  ${categoryTabs(L, cats, null)}
  <div class="section__head section__head--stores"><h2 id="storesTitle">${L === 'tr' ? 'Tüm mağazalar' : 'All stores'} <span class="count">${c.stores.length}</span></h2>
    <div class="toolbar"><a class="pill" href="/ara?firsatli=1">${icon('ticket-percent')}${esc(t(L, 'with_deals'))}</a><a class="pill" href="/ara#filtersPanel">${icon('sliders-horizontal')}${esc(t(L, 'filters'))}</a><a class="pill" href="/favoriler">${icon('heart')}${esc(t(L, 'nav_favorites'))}</a></div></div>
  <div class="storegrid">${c.stores.map((s) => storeCard(s, c.categories, req.ctx.now, L, dc.get(s.id) ?? 0)).join('')}</div>
</section>` : ''}`;
    return html(reply, req, {
      title: L === 'tr' ? 'VitrinTR — Online mağazaları koşullarıyla karşılaştır' : 'VitrinTR — Compare Turkish online stores by their conditions',
      description: L === 'tr' ? `Türkiye’deki online mağazaların kargo, iade, ödeme ve taksit koşullarını kaynağı ve kontrol tarihiyle karşılaştırın; geçerli kampanyaların koşullarını okuyun.` : 'Compare shipping, returns, payment and instalment conditions of Turkish online stores with sources and check dates; read the terms of valid deals.',
      path: '/', body, active: 'explore', brandStores: c.stores,
      jsonLd: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: 'VitrinTR', url: `${app.cfg.publicOrigin}/`, inLanguage: L === 'tr' ? 'tr-TR' : 'en',
        potentialAction: { '@type': 'SearchAction', target: { '@type': 'EntryPoint', urlTemplate: `${app.cfg.publicOrigin}/ara?q={search_term_string}` }, 'query-input': 'required name=search_term_string' } }],
    });
  });

  // ---------------- Arama ----------------
  app.get('/ara', async (req, reply) => {
    const L = req.ctx.lang;
    const q = req.query as Record<string, string>;
    const query = String(q.q ?? '').slice(0, 100);
    const c = cat(req);
    const f = parseFilters(q);
    if (req.ctx.user) f.favoriteIds = listFavorites(db, req.ctx.user.id);
    const { hits, usedFuzzy } = searchStores(c.stores, c.categories, query);
    const searched = hits.map((h) => h.store);
    const dc = dealsByStore(c);
    f.dealStoreIds = [...dc.keys()];
    const { items, excludedUnknown } = filterStores(searched, f, req.ctx.now);
    const spelling = !items.length && query ? suggestSpelling(c.stores, query) : null;
    const filterCount = activeFilterCount(f);
    const base = new URLSearchParams([['q', query], ...filtersToQuery(f)]);
    const body = `
${breadcrumbs([{ href: '/', label: t(L, 'nav_explore') }, { label: query ? `“${query}”` : t(L, 'search_button') }], L)}
<div class="searchhead">${searchForm(L, query, 'pageSearch')}</div>
<div class="results-layout">
  ${filtersPanel(L, c, f, query, items.length, '/ara')}
  <div class="results">
    <div class="results__bar">
      <h1 class="results__count" id="resultCount" aria-live="polite">${query ? `“${esc(query)}”: ` : ''}${esc(storeCount(L, items.length))}</h1>
      <button type="button" class="btn btn--ghost btn--sm filters-open" data-open-filters aria-controls="filtersPanel" aria-expanded="false">${icon('sliders-horizontal')}${esc(t(L, 'filters'))}${filterCount ? ` <span class="badge">${filterCount}</span>` : ''}</button>
    </div>
    ${activeChips(L, c, f, base, '/ara')}
    ${usedFuzzy ? `<p class="note">${icon('info')}${L === 'tr' ? 'Tam eşleşme bulunamadı; benzer yazılışlar gösteriliyor.' : 'No exact match; showing similar spellings.'}</p>` : ''}
    ${excludedUnknown ? `<p class="note">${icon('info')}${excludedUnknown} ${esc(t(L, 'excluded_unknown'))}</p>` : ''}
    <section aria-labelledby="storeResTitle"><h2 id="storeResTitle" class="h3">${esc(t(L, 'store_results'))}</h2>
    ${items.length ? `<div class="storegrid" id="storeResults">${items.map((s) => storeCard(s, c.categories, req.ctx.now, L, dc.get(s.id) ?? 0)).join('')}</div>`
      : emptyState(t(L, 'no_results'), `${spelling ? `${esc(t(L, 'did_you_mean'))} <a href="/ara?q=${encodeURIComponent(spelling)}">${esc(spelling)}</a>. ` : ''}${filterCount ? `<a href="/ara?q=${encodeURIComponent(query)}">${esc(t(L, 'remove_filters'))}</a>` : ''}`)}
    </section>
    ${query ? externalSearch(L, query, items.length ? items : searched) : ''}
  </div>
</div>`;
    return html(reply, req, { title: `${query ? `${query} — ` : ''}${L === 'tr' ? 'Arama' : 'Search'} | VitrinTR`, description: L === 'tr' ? 'Mağaza arama sonuçları' : 'Store search results', path: `/ara?${base.toString()}`, noindex: true, body, active: 'explore', brandStores: items });
  });

  // ---------------- Kategori ----------------
  app.get('/kategori/:id', async (req, reply) => {
    const L = req.ctx.lang;
    const { id } = req.params as { id: string };
    const c = cat(req);
    const category = c.categories.find((x) => x.id === id);
    if (!category) return notFoundPage(req, reply);
    const q = req.query as Record<string, string>;
    const f = { ...parseFilters(q), category: id } as StoreFilters;
    if (req.ctx.user) f.favoriteIds = listFavorites(db, req.ctx.user.id);
    const inCat = c.stores.filter((s) => s.categories.includes(id));
    const dc = dealsByStore(c);
    f.dealStoreIds = [...dc.keys()];
    const { items, excludedUnknown } = filterStores(inCat, f, req.ctx.now);
    const base = new URLSearchParams(filtersToQuery({ ...f, category: null }));
    const filterCount = activeFilterCount({ ...f, category: null });
    const body = `
${breadcrumbs([{ href: '/', label: t(L, 'nav_explore') }, { label: category.name[L] }], L)}
${categoryTabs(L, c.categories.filter((x) => c.stores.some((s) => s.categories.includes(x.id))), id)}
<div class="results-layout">
  ${filtersPanel(L, c, f, '', items.length, `/kategori/${id}`)}
  <div class="results">
    <div class="results__bar"><h1 class="results__count" id="resultCount" aria-live="polite">${esc(category.name[L])} · ${esc(storeCount(L, items.length))}</h1>
      <button type="button" class="btn btn--ghost btn--sm filters-open" data-open-filters aria-controls="filtersPanel" aria-expanded="false">${icon('sliders-horizontal')}${esc(t(L, 'filters'))}${filterCount ? ` <span class="badge">${filterCount}</span>` : ''}</button></div>
    ${activeChips(L, c, { ...f, category: null }, base, `/kategori/${id}`)}
    ${excludedUnknown ? `<p class="note">${icon('info')}${excludedUnknown} ${esc(t(L, 'excluded_unknown'))}</p>` : ''}
    ${items.length ? `<div class="storegrid" id="storeResults">${items.map((s) => storeCard(s, c.categories, req.ctx.now, L, dc.get(s.id) ?? 0)).join('')}</div>` : emptyState(t(L, 'no_results'), filterCount ? `<a href="/kategori/${esc(id)}">${esc(t(L, 'remove_filters'))}</a>` : esc(t(L, 'empty_catalog')))}
  </div>
</div>`;
    const filtered = base.toString().length > 0;
    return html(reply, req, {
      title: `${category.name[L]} — ${L === 'tr' ? 'online mağazalar' : 'online stores'} | VitrinTR`,
      description: L === 'tr' ? `${category.name.tr} kategorisindeki ${inCat.length} online mağazanın kargo, iade ve ödeme koşulları.` : `Shipping, returns and payment conditions of ${inCat.length} ${category.name.en} stores.`,
      path: `/kategori/${id}${filtered ? `?${base}` : ''}`, noindex: filtered, body, active: 'categories', brandStores: items,
      jsonLd: [breadcrumbLd([{ name: 'VitrinTR', path: '/' }, { name: category.name[L], path: `/kategori/${id}` }])],
    });
  });

  // ---------------- Mağaza detayı ----------------
  app.get('/magaza/:id', async (req, reply) => {
    const L = req.ctx.lang;
    const { id } = req.params as { id: string };
    const c = cat(req);
    const s = c.stores.find((x) => x.id === id);
    if (!s) return notFoundPage(req, reply, storeGoneStatus(db, id));
    const deals = c.deals.filter((d) => d.storeId === id);
    const reviews = listStoreReviews(db, id);
    const others = c.stores.filter((x) => x.id !== id && x.categories[0] === s.categories[0]).slice(0, 4);
    const avg = s.rating.avg;
    const body = `
${breadcrumbs([{ href: '/', label: t(L, 'nav_explore') }, ...(s.categories[0] ? [{ href: `/kategori/${s.categories[0]}`, label: categoryName(c.categories, s.categories[0], L) }] : []), { label: s.name }], L)}
<article class="store-detail" data-store-id="${esc(s.id)}" data-recent="${esc(s.id)}">
  <header class="store-detail__head">
    ${monogram(s, 'lg')}
    <div><h1>${esc(s.name)}</h1><p class="muted">${s.categories.map((x) => `<a href="/kategori/${esc(x)}">${esc(categoryName(c.categories, x, L))}</a>`).join(' · ')}</p>
    ${s.featured === 'sponsored' ? `<p class="chip chip--sponsored">${esc(t(L, 'featured_sponsored'))}</p>` : s.featured === 'editor_pick' ? `<p class="chip chip--pick">${esc(t(L, 'featured_editor'))}</p>` : ''}</div>
  </header>
  <p class="lead">${esc(s.desc[L])}</p>
  <div class="store-detail__actions">
    ${outLink(s.url, t(L, 'go_to_store'), L, { event: 'outbound_store', dim: s.id })}
    <button type="button" class="btn btn--ghost" data-fav="${esc(s.id)}" aria-pressed="false">${icon('heart')}<span>${esc(t(L, 'add_fav'))}</span></button>
    <button type="button" class="btn btn--ghost" data-compare="${esc(s.id)}" aria-pressed="false">${icon('scale')}<span>${esc(t(L, 'add_compare'))}</span></button>
  </div>
  ${s.searchUrl ? `<form class="instore" action="/git/ara" method="get" target="_blank" data-external-search>
    <input type="hidden" name="m" value="${esc(s.id)}">
    <label for="instoreQ">${esc(s.name)} ${esc(t(L, 'search_in'))}</label>
    <div class="instore__row"><input id="instoreQ" name="q" type="search" maxlength="100" required autocomplete="off"><button class="btn btn--secondary" type="submit">${icon('external-link')}${esc(t(L, 'search_button'))}</button></div>
    <p class="muted">${esc(t(L, 'outbound_to'))} <strong>${esc(s.domain.replace(/^www\./, ''))}</strong> ${esc(t(L, 'opens_new_tab'))}</p>
  </form>` : ''}
  <section aria-labelledby="condTitle" class="section"><h2 id="condTitle">${L === 'tr' ? 'Koşullar' : 'Conditions'}</h2>
    <dl class="facts">${(['official_url', ...COMPARE_FIELDS] as const).map((fld) => factDetail(fld, s.facts[fld], req.ctx.now, L)).join('')}</dl>
    <p class="muted">${L === 'tr' ? 'Koşullar ürün, satıcı, kampanya ve teslimat adresine göre değişebilir. Satın almadan önce mağazanın sayfasında kontrol edin.' : 'Conditions may vary by product, seller, campaign and address. Check on the store’s page before buying.'}</p>
  </section>
  <section aria-labelledby="firsatlar" class="section"><h2 id="firsatlar">${esc(t(L, 'valid_deals'))} (${deals.length})</h2>
    ${deals.length ? `<div class="dealgrid">${deals.map((d) => dealCard(d, s, req.ctx.now, L)).join('')}</div>` : `<p class="muted">${L === 'tr' ? 'Şu anda bu mağaza için doğrulanmış geçerli kampanya yok.' : 'No verified valid deals for this store right now.'}</p>`}
  </section>
  <section aria-labelledby="revTitle" class="section"><h2 id="revTitle">${esc(t(L, 'reviews'))}</h2>
    ${avg == null ? `<p>${esc(t(L, 'no_reviews'))}</p>` : `<p class="rating"><strong>${avg.toLocaleString(L === 'tr' ? 'tr-TR' : 'en-GB')}</strong> / 5 · ${s.rating.count} ${L === 'tr' ? 'VitrinTR üye değerlendirmesi' : (s.rating.count === 1 ? 'VitrinTR member review' : 'VitrinTR member reviews')}</p>`}
    <ul class="reviews">${reviews.map((r) => `<li class="review" data-review-id="${esc(r.id)}"><p><strong>${esc(r.author)}</strong> · ${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}<span class="sr-only"> ${r.rating}/5</span> · <time datetime="${esc(r.createdAt)}">${esc(formatDate(r.createdAt, L))}</time>${r.edited ? ` · ${L === 'tr' ? 'düzenlendi' : 'edited'}` : ''}${r.isDemo ? ' · <span class="chip">DEMO</span>' : ''}</p><p>${esc(r.body)}</p>
      <button type="button" class="linkbtn" data-report-review="${esc(r.id)}">${icon('flag')}${L === 'tr' ? 'Şikâyet et' : 'Report'}</button></li>`).join('')}</ul>
    ${req.ctx.user ? (req.ctx.user.emailVerified ? reviewForm(L, s.id) : `<p class="note">${L === 'tr' ? 'Değerlendirme yazmak için e-posta adresinizi doğrulayın.' : 'Verify your email to write a review.'}</p>`) : `<p><a href="/hesap?sonra=${encodeURIComponent(`/magaza/${s.id}#revTitle`)}">${esc(t(L, 'login'))}</a> ${L === 'tr' ? 've değerlendirme yaz.' : 'to write a review.'}</p>`}
  </section>
  <section aria-labelledby="reportTitle" class="section"><h2 id="reportTitle">${esc(t(L, 'report_wrong'))}</h2>
    ${submissionForm(L, 'wrong_info', { storeId: s.id, placeholder: L === 'tr' ? 'Hangi bilgi yanlış? Doğrusunu gösteren bağlantıyı ekleyebilirsiniz.' : 'Which information is wrong? You can add a link to the correct information.' })}
  </section>
  ${others.length ? `<section class="section" aria-labelledby="simTitle"><h2 id="simTitle">${L === 'tr' ? 'Aynı kategoriden' : 'Same category'}</h2><div class="storegrid">${others.map((o) => storeCard(o, c.categories, req.ctx.now, L)).join('')}</div></section>` : ''}
</article>`;
    return html(reply, req, {
      title: `${s.name} — ${L === 'tr' ? 'kargo, iade ve ödeme koşulları' : 'shipping, returns & payment'} | VitrinTR`,
      description: L === 'tr' ? `${s.name} (${s.domain.replace(/^www\./, '')}) kargo, iade, teslimat ve ödeme koşulları; kaynak ve kontrol tarihleriyle. ${deals.length} geçerli kampanya.` : `${s.name} shipping, returns, delivery and payment conditions with sources and check dates. ${deals.length} valid deals.`,
      path: `/magaza/${s.id}`, body, active: 'explore', brandStores: [s, ...others],
      jsonLd: [
        { '@context': 'https://schema.org', '@type': 'OnlineStore', name: s.name, url: s.url, description: s.desc[L] },
        breadcrumbLd([{ name: 'VitrinTR', path: '/' }, ...(s.categories[0] ? [{ name: categoryName(c.categories, s.categories[0], L), path: `/kategori/${s.categories[0]}` }] : []), { name: s.name, path: `/magaza/${s.id}` }]),
      ],
    });
  });

  // Dış arama yönlendirmesi: sorgu yalnızca kullanıcı gönderince, şablon sunucuda doğrulanmış.
  app.get('/git/ara', async (req, reply) => {
    const q = req.query as Record<string, string>;
    const query = String(q.q ?? '').trim().slice(0, 100);
    const c = cat(req);
    const s = c.stores.find((x) => x.id === q.m);
    const engine = EXTERNAL_SEARCH_ENGINES.find((e) => e.id === q.m);
    const template = s?.searchUrl ?? engine?.template;
    if (!template || !query) return notFoundPage(req, reply);
    reply.header('Referrer-Policy', 'no-referrer');
    return reply.redirect(buildSearchUrl(template, query), 303);
  });

  // ---------------- Fırsatlar ----------------
  app.get('/firsatlar', async (req, reply) => {
    const L = req.ctx.lang;
    const q = req.query as Record<string, string>;
    const c = cat(req);
    const storesById = new Map(c.stores.map((s) => [s.id, s]));
    let items = c.deals;
    const store = q.magaza && storesById.has(q.magaza) ? q.magaza : '';
    const category = q.kategori && c.categories.some((x) => x.id === q.kategori) ? q.kategori : '';
    const kind = q.tur === 'kodlu' || q.tur === 'kodsuz' ? q.tur : '';
    const today = q.bugun === '1';
    const favOnly = q.favori === '1';
    if (store) items = items.filter((d) => d.storeId === store);
    if (category) items = items.filter((d) => storesById.get(d.storeId)?.categories.includes(category));
    if (kind === 'kodlu') items = items.filter((d) => d.kind === 'code');
    if (kind === 'kodsuz') items = items.filter((d) => d.kind !== 'code');
    if (today) items = items.filter((d) => endsTodayIstanbul(d, req.ctx.now));
    if (favOnly && req.ctx.user) { const fav = new Set(listFavorites(db, req.ctx.user.id)); items = items.filter((d) => fav.has(d.storeId)); }
    const storesWithDeals = c.stores.filter((s) => c.deals.some((d) => d.storeId === s.id));
    const opt = (v: string, cur: string, label: string) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
    const body = `
${breadcrumbs([{ href: '/', label: t(L, 'nav_explore') }, { label: t(L, 'nav_deals') }], L)}
<h1>${esc(t(L, 'valid_deals'))}</h1>
<p class="muted">${L === 'tr' ? 'Yalnızca editörün kaynağından kontrol ettiği ve süresi dolmamış kampanyalar listelenir. Süre hesabı Türkiye saatine (Europe/Istanbul) göredir.' : 'Only campaigns checked by an editor against their source and not yet expired are listed. Times follow Turkey time (Europe/Istanbul).'}</p>
<form class="dealfilters" method="get" action="/firsatlar" data-autosubmit>
  <label>${L === 'tr' ? 'Mağaza' : 'Store'}<select name="magaza">${opt('', store, t(L, 'all'))}${storesWithDeals.map((s) => opt(s.id, store, s.name)).join('')}</select></label>
  <label>${esc(t(L, 'categories'))}<select name="kategori">${opt('', category, t(L, 'all'))}${c.categories.filter((x) => storesWithDeals.some((s) => s.categories.includes(x.id))).map((x) => opt(x.id, category, x.name[L])).join('')}</select></label>
  <label>${L === 'tr' ? 'Tür' : 'Type'}<select name="tur">${opt('', kind, t(L, 'all'))}${opt('kodlu', kind, t(L, 'deals_filter_has_code'))}${opt('kodsuz', kind, t(L, 'deals_filter_no_code'))}</select></label>
  <label class="check"><input type="checkbox" name="bugun" value="1"${today ? ' checked' : ''}> ${esc(t(L, 'deals_filter_ending'))}</label>
  <label class="check"><input type="checkbox" name="favori" value="1"${favOnly ? ' checked' : ''} data-fav-filter> ${esc(t(L, 'favorites_only'))}</label>
  <button class="btn btn--secondary btn--sm" type="submit">${esc(t(L, 'apply'))}</button>
</form>
<p class="results__count" aria-live="polite" id="dealCount">${esc(dealCount(L, items.length))}</p>
<section class="calc" id="cartCalc" aria-labelledby="calcTitle" hidden>
  <h2 id="calcTitle" class="h3">${icon('calculator')}${esc(t(L, 'cart_calc'))}</h2>
  <p class="muted">${L === 'tr' ? 'Kartlardaki “Sepet hesabı” kutusunu işaretleyip kargo hariç uygun sepet tutarını yazın. Hesap tahminidir; kesin tutarı mağaza sepetinde görürsünüz.' : 'Tick “Basket calculator” on cards and enter the eligible basket amount excluding shipping. This is an estimate; the store’s basket shows the final amount.'}</p>
  <label for="calcAmount">${esc(t(L, 'cart_amount'))}</label>
  <input id="calcAmount" inputmode="decimal" autocomplete="off" placeholder="1.200">
  <div id="calcResult" aria-live="polite"></div>
</section>
${items.length ? `<div class="dealgrid" id="dealList">${items.map((d) => dealCard(d, storesById.get(d.storeId), req.ctx.now, L, { calc: true })).join('')}</div>`
  : emptyState(L === 'tr' ? 'Bu filtrelerle geçerli kampanya yok' : 'No valid deals for these filters', `<a href="/firsatlar">${esc(t(L, 'remove_filters'))}</a>`)}`;
    const filtered = !!(store || category || kind || today || favOnly);
    return html(reply, req, {
      title: `${L === 'tr' ? 'Geçerli kampanya ve kuponlar' : 'Valid deals and coupons'} | VitrinTR`,
      description: L === 'tr' ? 'Kaynağı ve son kontrol tarihi belli, süresi dolmamış mağaza kampanyaları ve kupon kodları; alt limit, üst indirim ve istisnalarıyla.' : 'Store campaigns and coupon codes with sources, check dates, minimum basket, caps and exceptions.',
      path: `/firsatlar${filtered ? `?${new URLSearchParams(Object.entries({ magaza: store, kategori: category, tur: kind, bugun: today ? '1' : '', favori: favOnly ? '1' : '' }).filter(([, v]) => v))}` : ''}`,
      noindex: filtered, body, active: 'deals', brandStores: storesWithDeals,
    });
  });

  app.get('/firsat/:slug', async (req, reply) => {
    const L = req.ctx.lang;
    const c = cat(req);
    const d = c.deals.find((x) => x.slug === (req.params as { slug: string }).slug);
    if (!d) {
      const exists = db.prepare('SELECT 1 FROM deals WHERE slug = ?').get((req.params as { slug: string }).slug);
      return notFoundPage(req, reply, exists ? 410 : 404);
    }
    const s = c.stores.find((x) => x.id === d.storeId)!;
    const disc = discountLabel(d, L);
    const body = `
${breadcrumbs([{ href: '/', label: t(L, 'nav_explore') }, { href: '/firsatlar', label: t(L, 'nav_deals') }, { label: d.title[L] }], L)}
<article class="deal-detail deal-card b-${esc(s.id)}" data-deal-id="${esc(d.id)}" data-ends-at="${esc(d.endsAt ?? '')}" data-review-due="${esc(d.reviewDue ?? '')}">
  <header class="deal-card__head">${monogram(s, 'lg')}<div><p class="eyebrow">${esc(dealKindLabel(d, L))} · <a href="/magaza/${esc(s.id)}">${esc(s.name)}</a></p><h1>${esc(d.title[L])}</h1></div>${disc ? `<span class="deal-card__disc">${esc(disc)}</span>` : ''}</header>
  <div class="deal-card__ends">${endsLabel(d, req.ctx.now, L)}</div>
  ${codeBox(d, L)}
  <h2 class="h3">${esc(t(L, 'terms'))}</h2>
  ${d.terms[L] ? `<p class="deal-card__terms">${esc(d.terms[L])}</p>` : ''}
  ${conditionChips(d, L)}
  <dl class="facts">
    <div class="fact"><dt>${esc(t(L, 'min_cart'))}</dt><dd>${d.minCartKurus != null ? esc(formatKurus(d.minCartKurus, L)) : `<span class="is-unknown">${esc(t(L, 'unknown'))}</span>`}</dd></div>
    <div class="fact"><dt>${esc(t(L, 'max_discount'))}</dt><dd>${d.maxDiscountKurus != null ? esc(formatKurus(d.maxDiscountKurus, L)) : (d.discountType === 'percent' ? `<span class="is-unknown">${L === 'tr' ? 'Belirtilmemiş' : 'Not stated'}</span>` : '—')}</dd></div>
    <div class="fact"><dt>${L === 'tr' ? 'Başlangıç' : 'Start'}</dt><dd>${d.startsAt ? esc(formatDateTime(d.startsAt, L)) : '—'}</dd></div>
    <div class="fact"><dt>${L === 'tr' ? 'Bitiş' : 'End'}</dt><dd>${d.endsAt ? `${esc(formatDateTime(new Date(new Date(d.endsAt).getTime() - 60000).toISOString(), L))} ${L === 'tr' ? '(Türkiye saati)' : '(Turkey time)'}` : esc(t(L, 'open_ended'))}${d.openEnded && d.reviewDue ? ` · ${L === 'tr' ? 'yeniden kontrol' : 're-check'}: ${esc(formatDate(d.reviewDue, L))}` : ''}</dd></div>
    <div class="fact"><dt>${esc(t(L, 'last_checked'))}</dt><dd>${d.lastCheckedAt ? esc(formatDateTime(d.lastCheckedAt, L)) : '—'}${d.verificationMethod ? ` · ${esc(d.verificationMethod)}` : ''}</dd></div>
    <div class="fact"><dt>${esc(t(L, 'source'))}</dt><dd>${d.sourceUrl ? `<a href="${esc(d.sourceUrl)}" target="_blank" rel="noopener noreferrer">${esc(new URL(d.sourceUrl).hostname)}</a>` : '—'}</dd></div>
  </dl>
  <div class="deal-card__actions">${outLink(d.targetUrl, t(L, 'go_to_store'), L, { event: 'outbound_store', dim: d.storeId })}</div>
  ${feedbackBlock(d, L)}
  <details class="section"><summary>${esc(t(L, 'report_wrong'))}</summary>${submissionForm(L, 'wrong_info', { storeId: s.id, dealId: d.id, placeholder: L === 'tr' ? 'Kod çalışmıyor mu, koşul farklı mı? Açıklayın.' : 'Code not working or terms different? Explain.' })}</details>
</article>`;
    return html(reply, req, {
      title: `${d.title[L]} — ${s.name} | VitrinTR`, description: `${s.name}: ${d.title[L]}. ${d.terms[L].slice(0, 120)}`, path: `/firsat/${d.slug}`, body, active: 'deals', brandStores: [s],
      jsonLd: [breadcrumbLd([{ name: 'VitrinTR', path: '/' }, { name: t(L, 'nav_deals'), path: '/firsatlar' }, { name: d.title[L], path: `/firsat/${d.slug}` }])],
    });
  });

  // ---------------- Karşılaştırma ----------------
  app.get('/karsilastir', async (req, reply) => {
    const L = req.ctx.lang;
    const q = req.query as Record<string, string>;
    const c = cat(req);
    const requested = String(q.m ?? '').split(',').filter(Boolean);
    const ids = sanitizeCompareIds(requested, new Set(c.stores.map((s) => s.id)));
    const dropped = requested.length - ids.length;
    const stores = ids.map((id) => c.stores.find((s) => s.id === id)!) as PublicStore[];
    const onlyDiff = q.fark === '1';
    const rows = stores.length >= 2 ? compareRows(stores, req.ctx.now) : null;
    const suggest = stores.length === 1 ? c.stores.filter((s) => s.id !== stores[0].id && s.categories[0] === stores[0].categories[0]).slice(0, 3) : [];
    const cell = (s: PublicStore, field: (typeof COMPARE_FIELDS)[number], best: boolean) => {
      const st = factState(s.facts[field], req.ctx.now);
      const v = st === 'verified' || st === 'stale' ? formatFactValue(field, s.facts[field]!.value, L) : null;
      return `<td class="${best ? 'is-best' : ''}${st !== 'verified' ? ' is-unknown' : ''}">${v ? esc(v) : esc(t(L, st === 'unverified' ? 'unverified' : 'unknown'))}${st === 'stale' ? ` <span class="chip chip--stale">${esc(t(L, 'stale'))}</span>` : ''}${best ? ` <span class="best">${icon('check')}<span class="sr-only">${esc(t(L, 'best_value'))}</span></span>` : ''}</td>`;
    };
    const dealN = (id: string) => c.deals.filter((d) => d.storeId === id).length;
    const body = `
${breadcrumbs([{ href: '/', label: t(L, 'nav_explore') }, { label: t(L, 'compare_title') }], L)}
<h1>${esc(t(L, 'compare_title'))}</h1>
${dropped > 0 ? `<p class="note">${icon('info')}${L === 'tr' ? `${dropped} mağaza bağlantıda geçersizdi, yayında değildi veya 4 sınırını aştı; gösterilmiyor.` : `${dropped} stores were invalid, unpublished or over the limit of 4 and are not shown.`}</p>` : ''}
<div id="compareRoot" data-ids="${esc(ids.join(','))}">
${stores.length < 2 ? `<div class="empty">${icon('scale')}<h2>${esc(t(L, 'compare_need_two'))}</h2>
  ${stores.length === 1 ? `<p>${esc(stores[0].name)} ${L === 'tr' ? 'seçili.' : 'selected.'} ${esc(t(L, 'compare_suggest'))}</p><ul class="suggest">${suggest.map((s) => `<li><a class="btn btn--ghost btn--sm" href="/karsilastir?m=${esc([stores[0].id, s.id].join(','))}">${esc(s.name)}</a></li>`).join('')}</ul>` : `<p>${L === 'tr' ? 'Mağaza kartlarındaki “Karşılaştır” düğmesiyle 2–4 mağaza seçin.' : 'Use the “Compare” button on store cards to pick 2–4 stores.'}</p>`}</div>`
  : `<div class="compare-tools">
    <form method="get" action="/karsilastir" class="inline"><input type="hidden" name="m" value="${esc(ids.join(','))}"><label class="check"><input type="checkbox" name="fark" value="1"${onlyDiff ? ' checked' : ''} data-only-diff> ${esc(t(L, 'compare_only_diff'))}</label><noscript><button class="btn btn--sm" type="submit">${esc(t(L, 'apply'))}</button></noscript></form>
    <button type="button" class="btn btn--ghost btn--sm" data-share-compare>${icon('copy')}${esc(t(L, 'compare_share'))}</button>
    <button type="button" class="btn btn--ghost btn--sm" data-compare-clear>${icon('trash-2')}${esc(t(L, 'compare_clear'))}</button>
  </div>
  <div class="table-scroll" tabindex="0" role="region" aria-label="${esc(t(L, 'compare_title'))}">
  <table class="compare${onlyDiff ? ' only-diff' : ''}">
    <caption class="sr-only">${esc(stores.map((s) => s.name).join(', '))}</caption>
    <thead><tr><td></td>${stores.map((s) => `<th scope="col">${monogram(s)}<a href="/magaza/${esc(s.id)}">${esc(s.name)}</a>
      <button type="button" class="linkbtn" data-compare-remove="${esc(s.id)}" aria-label="${esc(t(L, 'remove'))}: ${esc(s.name)}">${icon('x')}${esc(t(L, 'remove'))}</button></th>`).join('')}</tr></thead>
    <tbody>
      ${COMPARE_FIELDS.map((field) => `<tr data-same="${rows![field].allSame ? '1' : '0'}"><th scope="row">${esc(FACT_LABELS[field][L])}</th>${stores.map((s, i) => cell(s, field, rows![field].cells[i].best)).join('')}</tr>`).join('')}
      <tr data-same="${new Set(stores.map((s) => dealN(s.id))).size === 1 ? '1' : '0'}"><th scope="row">${esc(t(L, 'valid_deals'))}</th>${stores.map((s) => `<td>${dealN(s.id) ? `<a href="/magaza/${esc(s.id)}#firsatlar">${dealN(s.id)}</a>` : '0'}</td>`).join('')}</tr>
      <tr data-same="0"><th scope="row">${esc(t(L, 'reviews'))}</th>${stores.map((s) => `<td>${s.rating.avg == null ? esc(t(L, 'no_reviews')) : `${s.rating.avg} / 5 (${s.rating.count})`}</td>`).join('')}</tr>
      <tr data-same="0"><th scope="row">${esc(t(L, 'go_to_store'))}</th>${stores.map((s) => `<td>${outLink(s.url, s.name, L, { cls: 'linkbtn', event: 'outbound_store', dim: s.id })}</td>`).join('')}</tr>
    </tbody>
  </table></div>
  <p class="muted">${L === 'tr' ? '✓ işareti yalnızca tüm mağazalarda güncel doğrulanmış ve aynı birimde kıyaslanabilir değer varsa gösterilir. Bilinmeyen değer avantaj sayılmaz.' : '✓ appears only when all stores have current verified values in the same unit. Unknown values never count as an advantage.'}</p>`}
</div>`;
    return html(reply, req, { title: `${t(L, 'compare_title')} | VitrinTR`, description: t(L, 'compare_title'), path: `/karsilastir${ids.length ? `?m=${ids.join(',')}` : ''}`, noindex: true, body, active: 'compare', brandStores: [...stores, ...suggest] });
  });

  // ---------------- Favoriler ----------------
  app.get('/favoriler', async (req, reply) => {
    const L = req.ctx.lang;
    const c = cat(req);
    const guest = String((req.query as Record<string, string>).m ?? '').split(',').slice(0, 200);
    const ids = req.ctx.user ? listFavorites(db, req.ctx.user.id) : [...new Set(guest)];
    const dc = dealsByStore(c);
    const stores = ids.map((id) => c.stores.find((s) => s.id === id)).filter(Boolean) as PublicStore[];
    const body = `<h1>${esc(t(L, 'nav_favorites'))}</h1>
<p class="muted">${req.ctx.user ? (L === 'tr' ? 'Favorileriniz hesabınızda saklanır.' : 'Favourites are stored in your account.') : (L === 'tr' ? 'Favorileriniz yalnızca bu cihazda saklanır. Giriş yaparsanız, onayınızla hesabınıza aktarılır.' : 'Favourites are stored on this device only. If you log in, they are merged into your account with your confirmation.')}</p>
<div class="storegrid" id="favList" data-server="${req.ctx.user ? '1' : '0'}">${stores.map((s) => storeCard(s, c.categories, req.ctx.now, L, dc.get(s.id) ?? 0)).join('')}</div>
<div id="favEmpty" ${stores.length || !req.ctx.user ? 'hidden' : ''}>${emptyState(L === 'tr' ? 'Henüz favori yok' : 'No favourites yet', L === 'tr' ? 'Mağaza kartlarındaki kalp düğmesiyle ekleyebilirsiniz.' : 'Use the heart button on store cards.')}</div>`;
    return html(reply, req, { title: `${t(L, 'nav_favorites')} | VitrinTR`, description: t(L, 'nav_favorites'), path: '/favoriler', noindex: true, body, active: 'favorites', brandStores: req.ctx.user ? stores : c.stores });
  });

  // ---------------- Hesap ----------------
  app.get('/hesap', async (req, reply) => {
    const L = req.ctx.lang;
    const u = req.ctx.user;
    const body = u ? `<h1>${esc(t(L, 'nav_profile'))}</h1>
<section class="panel"><h2 class="h3">${esc(u.displayName)}</h2><p>${esc(u.email)} · ${u.emailVerified ? (L === 'tr' ? 'e-posta doğrulandı' : 'email verified') : `<strong>${L === 'tr' ? 'e-posta doğrulanmadı' : 'email not verified'}</strong>`}</p>
${u.role !== 'member' ? `<p><a class="btn btn--secondary btn--sm" href="/yonetim">${icon('settings')}${L === 'tr' ? 'Yönetim paneli' : 'Admin panel'}</a></p>` : ''}
<button type="button" class="btn btn--ghost btn--sm" data-logout>${icon('log-out')}${esc(t(L, 'logout'))}</button></section>
<section class="panel" id="prefs"><h2 class="h3">${L === 'tr' ? 'Tercihler' : 'Preferences'}</h2>
  <label class="check"><input type="checkbox" data-pref="historyEnabled"${u.historyEnabled ? ' checked' : ''}> ${L === 'tr' ? 'Son baktıklarım geçmişini tut (yalnızca bu cihazda)' : 'Keep recently viewed history (this device only)'}</label>
  <label class="check"><input type="checkbox" data-pref="notifyOptIn"> ${L === 'tr' ? 'Favori mağazalarım için bildirim tercihi (bildirim gönderimi henüz etkin değil)' : 'Notification preference for favourite stores (sending not yet active)'}</label>
  <label class="check"><input type="checkbox" data-pref="marketingOptIn"> ${L === 'tr' ? 'Pazarlama e-postaları (ayrı izin)' : 'Marketing emails (separate consent)'}</label>
</section>
<section class="panel"><h2 class="h3">${L === 'tr' ? 'Güvenlik' : 'Security'}</h2>
  <p><button type="button" class="btn btn--ghost btn--sm" data-revoke-others>${L === 'tr' ? 'Diğer tüm oturumları kapat' : 'Sign out all other sessions'}</button></p>
  ${u.role !== 'member' ? `<p>${u.mfaEnabled ? (L === 'tr' ? 'Çok faktörlü doğrulama açık.' : 'Multi-factor authentication is on.') : `<button type="button" class="btn btn--secondary btn--sm" data-mfa-setup>${L === 'tr' ? 'Çok faktörlü doğrulamayı aç' : 'Turn on MFA'}</button>`}</p><div id="mfaBox"></div>` : ''}
</section>
<section class="panel"><h2 class="h3">${L === 'tr' ? 'Verilerim (KVKK)' : 'My data'}</h2>
  <p><a class="btn btn--ghost btn--sm" href="/api/v1/me/export" download>${L === 'tr' ? 'Verilerimi indir' : 'Download my data'}</a></p>
  <form data-delete-account class="stack"><label for="delPw">${L === 'tr' ? 'Hesabı silmek için şifrenizi girin' : 'Enter your password to delete your account'}</label><input id="delPw" type="password" autocomplete="current-password" required><button class="btn btn--danger btn--sm" type="submit">${icon('trash-2')}${L === 'tr' ? 'Hesabımı sil' : 'Delete my account'}</button></form>
</section>` : `<h1>${esc(t(L, 'nav_profile'))}</h1>
<p class="muted">${L === 'tr' ? 'Keşif, karşılaştırma ve kupon görüntüleme için üyelik gerekmez. Hesap; favorileri cihazlar arasında saklamak ve değerlendirme yazmak içindir.' : 'No account is needed to explore, compare or view coupons. An account lets you sync favourites and write reviews.'}</p>
<div class="auth">
<form class="panel stack" data-auth="login" novalidate>
  <h2 class="h3">${esc(t(L, 'login'))}</h2>
  <label for="liEmail">${esc(t(L, 'email'))}</label><input id="liEmail" name="email" type="email" autocomplete="username" required>
  <label for="liPw">${esc(t(L, 'password'))}</label><input id="liPw" name="password" type="password" autocomplete="current-password" required>
  <div data-totp hidden><label for="liTotp">${L === 'tr' ? 'Doğrulama kodu (6 hane)' : 'Verification code (6 digits)'}</label><input id="liTotp" name="totp" inputmode="numeric" autocomplete="one-time-code" maxlength="6"></div>
  <p class="form-error" role="alert" hidden></p>
  <button class="btn btn--primary" type="submit">${esc(t(L, 'login'))}</button>
  <button class="linkbtn" type="button" data-forgot>${L === 'tr' ? 'Şifremi unuttum' : 'Forgot password'}</button>
</form>
<form class="panel stack" data-auth="register" novalidate>
  <h2 class="h3">${esc(t(L, 'register'))}</h2>
  <label for="reName">${L === 'tr' ? 'Görünen ad' : 'Display name'}</label><input id="reName" name="displayName" autocomplete="nickname" maxlength="60" required>
  <label for="reEmail">${esc(t(L, 'email'))}</label><input id="reEmail" name="email" type="email" autocomplete="email" required>
  <label for="rePw">${esc(t(L, 'password'))} <span class="muted">(${L === 'tr' ? 'en az 10 karakter' : 'min. 10 characters'})</span></label><input id="rePw" name="password" type="password" autocomplete="new-password" minlength="10" required>
  <label class="check"><input type="checkbox" name="acceptPrivacy" required> <span>${L === 'tr' ? '<a href="/gizlilik">Aydınlatma metnini</a> okudum.' : 'I have read the <a href="/gizlilik">privacy notice</a>.'}</span></label>
  <label class="check"><input type="checkbox" name="marketingOptIn"> <span>${L === 'tr' ? 'Pazarlama e-postası almak istiyorum (isteğe bağlı).' : 'I want marketing emails (optional).'}</span></label>
  <p class="form-error" role="alert" hidden></p>
  <button class="btn btn--secondary" type="submit">${esc(t(L, 'register'))}</button>
</form></div>`;
    return html(reply, req, { title: `${t(L, 'nav_profile')} | VitrinTR`, description: t(L, 'nav_profile'), path: '/hesap', noindex: true, body, active: 'profile' });
  });

  app.get('/hesap/dogrula', async (req, reply) => {
    const L = req.ctx.lang;
    const token = String((req.query as Record<string, string>).token ?? '');
    const body = `<h1>${L === 'tr' ? 'E-posta doğrulama' : 'Email verification'}</h1><form class="panel stack" data-verify-email><input type="hidden" name="token" value="${esc(token)}"><p class="form-error" role="alert" hidden></p><button class="btn btn--primary" type="submit">${L === 'tr' ? 'E-postamı doğrula' : 'Verify my email'}</button></form>`;
    return html(reply, req, { title: 'VitrinTR', description: '', path: '/hesap/dogrula', noindex: true, body, active: 'profile' });
  });
  app.get('/hesap/sifre-yenile', async (req, reply) => {
    const L = req.ctx.lang;
    const token = String((req.query as Record<string, string>).token ?? '');
    const body = `<h1>${L === 'tr' ? 'Yeni şifre' : 'New password'}</h1><form class="panel stack" data-reset-password><input type="hidden" name="token" value="${esc(token)}"><label for="npw">${esc(t(L, 'password'))}</label><input id="npw" name="password" type="password" autocomplete="new-password" minlength="10" required><p class="form-error" role="alert" hidden></p><button class="btn btn--primary" type="submit">${esc(t(L, 'send'))}</button></form>`;
    return html(reply, req, { title: 'VitrinTR', description: '', path: '/hesap/sifre-yenile', noindex: true, body, active: 'profile' });
  });

  // ---------------- İletişim ve metinler ----------------
  app.get('/iletisim', async (req, reply) => {
    const L = req.ctx.lang;
    const body = `<h1>${esc(t(L, 'contact'))}</h1>
<div class="two">
<section class="panel"><h2 class="h3">${L === 'tr' ? 'Bize yazın' : 'Write to us'}</h2>${submissionForm(L, 'contact', { email: true, placeholder: L === 'tr' ? 'Mesajınız' : 'Your message' })}</section>
<section class="panel"><h2 class="h3">${L === 'tr' ? 'Mağaza önerin' : 'Suggest a store'}</h2>${submissionForm(L, 'store_suggestion', { email: true, url: true, placeholder: L === 'tr' ? 'Mağazanın adı ve neden eklenmesi gerektiği' : 'Store name and why it should be added' })}</section>
</div>
<section class="panel"><h2 class="h3">${L === 'tr' ? 'Takip numarasıyla durum sorgula' : 'Check status by tracking number'}</h2>
<form class="inline" data-track><label for="trk" class="sr-only">${L === 'tr' ? 'Takip numarası' : 'Tracking number'}</label><input id="trk" name="t" placeholder="VT-20261221-XXXXXX" pattern="VT-[0-9]{8}-[A-Z0-9]{6}" required><button class="btn btn--ghost btn--sm" type="submit">${L === 'tr' ? 'Sorgula' : 'Check'}</button></form><p data-track-result aria-live="polite"></p></section>`;
    return html(reply, req, { title: `${t(L, 'contact')} | VitrinTR`, description: t(L, 'contact'), path: '/iletisim', body, active: null });
  });

  app.get('/gizlilik', async (req, reply) => html(reply, req, { title: `${t(req.ctx.lang, 'privacy')} | VitrinTR`, description: 'KVKK aydınlatma metni taslağı', path: '/gizlilik', body: privacyBody(req.ctx.lang), active: null }));
  app.get('/hakkinda', async (req, reply) => html(reply, req, { title: `${req.ctx.lang === 'tr' ? 'Veri politikası' : 'Data policy'} | VitrinTR`, description: 'VitrinTR bilgileri nasıl doğrular', path: '/hakkinda', body: aboutBody(req.ctx.lang), active: null }));

  // ---------------- Yönetim kabuğu ----------------
  app.get('/yonetim', async (req, reply) => {
    const L = req.ctx.lang;
    if (!req.ctx.user) return reply.redirect('/hesap?sonra=/yonetim', 303);
    if (req.ctx.user.role === 'member') return notFoundPage(req, reply, 403);
    return html(reply, req, { title: 'Yönetim | VitrinTR', description: '', path: '/yonetim', noindex: true, admin: true, active: null,
      body: `<div id="adminRoot" class="admin"><p>${esc(t(L, 'loading'))}</p><noscript>${L === 'tr' ? 'Yönetim paneli JavaScript gerektirir.' : 'The admin panel requires JavaScript.'}</noscript></div>` });
  });

  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: { code: 'not_found', message: 'Bulunamadı' } });
    return notFoundPage(req, reply);
  });

  function notFoundPage(req: FastifyRequest, reply: FastifyReply, status: 403 | 404 | 410 = 404) {
    const L = req.ctx.lang;
    const msg = status === 410 ? (L === 'tr' ? 'Bu sayfa yayından kaldırıldı.' : 'This page has been removed.') : status === 403 ? (L === 'tr' ? 'Bu sayfaya erişiminiz yok.' : 'You do not have access to this page.') : t(L, 'not_found');
    return html(reply, req, { status, title: `${msg} | VitrinTR`, description: msg, path: req.url.split('?')[0], noindex: true, active: null,
      body: emptyState(msg, `<a href="/">${esc(t(L, 'nav_explore'))}</a> · <a href="/firsatlar">${esc(t(L, 'nav_deals'))}</a>`, searchForm(L, '', 'nfSearch')) });
  }

  function breadcrumbLd(items: { name: string; path: string }[]) {
    return { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: `${app.cfg.publicOrigin}${it.path}` })) };
  }
}

// ---------------- Yardımcı görünüm parçaları ----------------

function categoryTabs(L: Lang, cats: CatalogPayload['categories'], active: string | null): string {
  return `<nav class="cattabs" aria-label="${esc(t(L, 'categories'))}"><a href="/ara" ${active ? '' : 'aria-current="true"'}>${L === 'tr' ? 'Tüm mağazalar' : 'All stores'}</a>${cats.map((x) => `<a href="/kategori/${esc(x.id)}"${x.id === active ? ' aria-current="page"' : ''}>${esc(x.name[L])}</a>`).join('')}</nav>`;
}

function searchForm(L: Lang, value: string, id: string): string {
  return `<form class="search" role="search" action="/ara" method="get" data-search>
  <label for="${id}" class="sr-only">${esc(t(L, 'search_label'))}</label>
  <div class="search__box combo">${icon('search')}
    <input id="${id}" name="q" type="search" value="${esc(value)}" placeholder="${esc(t(L, 'search_placeholder'))}" autocomplete="off" maxlength="100" enterkeyhint="search"
      role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-list">
    <button class="btn btn--primary" type="submit">${esc(t(L, 'search_button'))}</button>
  </div>
  <ul class="combo__list" id="${id}-list" role="listbox" hidden aria-label="${esc(t(L, 'search_label'))}"></ul>
</form>`;
}

function filtersPanel(L: Lang, c: CatalogPayload, f: StoreFilters, query: string, count: number, action: string): string {
  const pay = new Set(f.payment ?? []);
  const radio = (name: string, value: string, cur: string, label: string) => `<label class="check"><input type="radio" name="${name}" value="${esc(value)}"${value === cur ? ' checked' : ''}> ${esc(label)}</label>`;
  return `<aside class="filters" id="filtersPanel" aria-labelledby="filtersTitle">
  <form method="get" action="${esc(action)}" data-filters>
    <div class="filters__head"><h2 id="filtersTitle" class="h3">${esc(t(L, 'filters'))}</h2><button type="button" class="iconbtn" data-close-filters aria-label="${esc(t(L, 'close'))}">${icon('x')}</button></div>
    ${query ? `<input type="hidden" name="q" value="${esc(query)}">` : ''}
    ${action === '/ara' ? `<fieldset><legend>${esc(t(L, 'categories'))}</legend><select name="kategori" aria-label="${esc(t(L, 'categories'))}"><option value="">${esc(t(L, 'all'))}</option>${c.categories.map((x) => `<option value="${esc(x.id)}"${f.category === x.id ? ' selected' : ''}>${esc(x.name[L])}</option>`).join('')}</select></fieldset>` : ''}
    <fieldset><legend>${esc(t(L, 'payment'))}</legend>${PAYMENT_CODES.map((p) => `<label class="check"><input type="checkbox" name="odeme" value="${p}"${pay.has(p) ? ' checked' : ''}> ${esc(paymentLabel(p, L))}</label>`).join('')}</fieldset>
    <fieldset><legend>${esc(t(L, 'min_returns'))}</legend>${radio('iade', '', String(f.minReturnDays ?? ''), t(L, 'free_any'))}${[14, 30].map((d) => radio('iade', String(d), String(f.minReturnDays ?? ''), L === 'tr' ? `${d} gün ve üzeri` : `${d}+ days`)).join('')}</fieldset>
    <fieldset><legend>${esc(t(L, 'shipping'))}</legend>${radio('kargo', '', f.freeShipping === 'always' ? 'kosulsuz' : f.freeShipping === 'threshold_max' ? 'esik' : '', t(L, 'free_any'))}${radio('kargo', 'kosulsuz', f.freeShipping === 'always' ? 'kosulsuz' : '', t(L, 'free_always'))}
      <label class="check"><input type="radio" name="kargo" value="esik"${f.freeShipping === 'threshold_max' ? ' checked' : ''}> ${esc(t(L, 'free_under'))}</label>
      <label class="sub"><span class="sr-only">${esc(t(L, 'free_under'))} (TL)</span><input type="number" name="kargo-esik" min="1" max="100000" step="1" inputmode="numeric" value="${f.freeShippingMaxKurus ? f.freeShippingMaxKurus / 100 : ''}" placeholder="500"> TL</label></fieldset>
    <fieldset><legend>${esc(t(L, 'delivery_max'))}</legend><select name="teslimat" aria-label="${esc(t(L, 'delivery_max'))}"><option value="">${esc(t(L, 'free_any'))}</option>${[1, 2, 3, 5, 7].map((d) => `<option value="${d}"${f.maxDeliveryDays === d ? ' selected' : ''}>${L === 'tr' ? `${d} gün içinde` : `within ${d} days`}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" name="ayni-gun" value="1"${f.sameDay ? ' checked' : ''}> ${esc(t(L, 'same_day'))}</label></fieldset>
    <fieldset><label class="check"><input type="checkbox" name="firsatli" value="1"${f.dealsOnly ? ' checked' : ''}> ${esc(t(L, 'with_deals'))}</label>
      <label class="check"><input type="checkbox" name="favori" value="1"${f.favoritesOnly ? ' checked' : ''}> ${esc(t(L, 'favorites_only'))}</label></fieldset>
    <p class="muted small">${L === 'tr' ? 'Filtreler yalnızca güncel doğrulanmış bilgileri kullanır.' : 'Filters use current verified information only.'}</p>
    <div class="filters__foot"><a class="btn btn--ghost" href="${esc(action)}${query ? `?q=${encodeURIComponent(query)}` : ''}">${esc(t(L, 'clear'))}</a><button class="btn btn--primary" type="submit" data-apply-count>${esc(t(L, 'apply'))} (${count})</button></div>
  </form>
</aside>`;
}

function activeChips(L: Lang, c: CatalogPayload, f: StoreFilters, base: URLSearchParams, action: string): string {
  const chips: { label: string; remove: string[] }[] = [];
  if (f.category && action === '/ara') chips.push({ label: c.categories.find((x) => x.id === f.category)?.name[L] ?? f.category, remove: ['kategori'] });
  for (const p of f.payment ?? []) chips.push({ label: paymentLabel(p, L), remove: [`odeme:${p}`] });
  if (f.minReturnDays) chips.push({ label: L === 'tr' ? `İade ≥ ${f.minReturnDays} gün` : `Returns ≥ ${f.minReturnDays} days`, remove: ['iade'] });
  if (f.freeShipping === 'always') chips.push({ label: t(L, 'free_always'), remove: ['kargo'] });
  if (f.freeShipping === 'threshold_max') chips.push({ label: `${t(L, 'free_under')} ${formatKurus(f.freeShippingMaxKurus ?? 0, L)}`, remove: ['kargo', 'kargo-esik'] });
  if (f.maxDeliveryDays) chips.push({ label: L === 'tr' ? `≤ ${f.maxDeliveryDays} gün teslimat` : `≤ ${f.maxDeliveryDays} days delivery`, remove: ['teslimat'] });
  if (f.sameDay) chips.push({ label: t(L, 'same_day'), remove: ['ayni-gun'] });
  if (f.dealsOnly) chips.push({ label: t(L, 'with_deals'), remove: ['firsatli'] });
  if (f.favoritesOnly) chips.push({ label: t(L, 'favorites_only'), remove: ['favori'] });
  if (!chips.length) return '';
  const hrefWithout = (rm: string[]) => {
    const sp = new URLSearchParams(base);
    for (const r of rm) {
      if (r.startsWith('odeme:')) { const left = (sp.get('odeme') ?? '').split(',').filter((x) => x && x !== r.slice(6)); if (left.length) sp.set('odeme', left.join(',')); else sp.delete('odeme'); } else sp.delete(r);
    }
    const s = sp.toString();
    return `${action}${s ? `?${s}` : ''}`;
  };
  return `<ul class="chips chips--active" aria-label="${L === 'tr' ? 'Etkin filtreler' : 'Active filters'}">${chips.map((ch) => `<li><a class="chip chip--removable" href="${esc(hrefWithout(ch.remove))}">${esc(ch.label)}${icon('x')}<span class="sr-only"> — ${esc(t(L, 'remove'))}</span></a></li>`).join('')}</ul>`;
}

function externalSearch(L: Lang, query: string, stores: PublicStore[]): string {
  const withSearch = stores.filter((s) => s.searchUrl).slice(0, 6);
  const link = (m: string, name: string, domain: string, ev: string) => `<li><a class="extlink" href="/git/ara?m=${encodeURIComponent(m)}&amp;q=${encodeURIComponent(query)}" target="_blank" rel="noopener noreferrer nofollow" data-event="${ev}" data-dim="${esc(m)}">
    <span><strong>${esc(name)}</strong> ${esc(t(L, 'search_in'))}</span><span class="out-host">${icon('external-link')}${esc(domain.replace(/^www\./, ''))}</span><span class="sr-only"> ${esc(t(L, 'opens_new_tab'))}</span></a></li>`;
  return `<section class="external" aria-labelledby="extTitle">
  <h2 id="extTitle" class="h3">${icon('external-link')}${esc(t(L, 'external_search'))}: “${esc(query)}”</h2>
  <p class="muted">${esc(t(L, 'external_note'))}</p>
  ${withSearch.length ? `<h3 class="h4">${L === 'tr' ? 'Mağazanın kendi aramasında' : 'In the store’s own search'}</h3><ul class="extlist">${withSearch.map((s) => link(s.id, s.name, s.domain, 'outbound_search')).join('')}</ul>` : ''}
  <h3 class="h4">${L === 'tr' ? 'Fiyat arama motorlarında' : 'On price search engines'}</h3>
  <ul class="extlist">${EXTERNAL_SEARCH_ENGINES.map((e) => link(e.id, e.name, e.domain, 'outbound_search')).join('')}</ul>
  <p class="muted small">${L === 'tr' ? 'VitrinTR ürün fiyatlarını karşılaştırmaz; bu bağlantılar yalnızca aramanızı ilgili sitede açar.' : 'VitrinTR does not compare product prices; these links only open your search on that site.'}</p>
</section>`;
}

function reviewForm(L: Lang, storeId: string): string {
  return `<form class="panel stack" data-review="${esc(storeId)}"><h3 class="h4">${L === 'tr' ? 'Değerlendirmeniz' : 'Your review'}</h3>
  <fieldset class="stars"><legend>${L === 'tr' ? 'Puan' : 'Rating'}</legend>${[1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="rating" value="${n}" required> ${n}</label>`).join('')}</fieldset>
  <label for="revBody">${L === 'tr' ? 'Deneyiminiz (en az 10 karakter)' : 'Your experience (min. 10 characters)'}</label><textarea id="revBody" name="body" minlength="10" maxlength="2000" required rows="4"></textarea>
  <p class="form-error" role="alert" hidden></p><button class="btn btn--secondary" type="submit">${esc(t(L, 'send'))}</button></form>`;
}

export function submissionForm(L: Lang, kind: string, o: { storeId?: string; dealId?: string; email?: boolean; url?: boolean; placeholder?: string }): string {
  const id = `f-${kind}-${o.dealId ?? o.storeId ?? 'g'}`.replace(/[^a-z0-9-]/gi, '');
  return `<form class="stack" data-submission="${esc(kind)}" data-draft-key="${esc(id)}"${o.storeId ? ` data-store="${esc(o.storeId)}"` : ''}${o.dealId ? ` data-deal="${esc(o.dealId)}"` : ''} novalidate>
  <label for="${id}-body">${L === 'tr' ? 'Açıklama' : 'Description'}</label><textarea id="${id}-body" name="body" minlength="5" maxlength="4000" required rows="4" placeholder="${esc(o.placeholder ?? '')}"></textarea>
  ${o.url ? `<label for="${id}-url">${L === 'tr' ? 'Mağaza adresi (https://)' : 'Store address (https://)'}</label><input id="${id}-url" name="suggestedUrl" type="url" inputmode="url" placeholder="https://">` : ''}
  ${o.email ? `<label for="${id}-email">${L === 'tr' ? 'Yanıt için e-posta (isteğe bağlı)' : 'Email for reply (optional)'}</label><input id="${id}-email" name="replyEmail" type="email" autocomplete="email">` : ''}
  <label class="check"><input type="checkbox" name="consent" required> <span>${L === 'tr' ? 'Bu mesajın işlenmesi için <a href="/gizlilik">aydınlatma metnini</a> okudum.' : 'I have read the <a href="/gizlilik">privacy notice</a> for processing this message.'}</span></label>
  <p class="form-error" role="alert" hidden></p><p class="form-ok" role="status" hidden></p>
  <button class="btn btn--secondary" type="submit">${esc(t(L, 'send'))}</button></form>`;
}

function privacyBody(L: Lang): string {
  if (L === 'en') return `<h1>Privacy notice (draft)</h1><p class="note">${icon('triangle-alert')}This is a draft prepared for the product team. The data controller’s identity and contact details, legal bases and retention periods must be finalised by the business and a legal expert before launch.</p><p>The Turkish version is the reference text.</p><p><a href="/gizlilik?lang=tr">Türkçe metin</a></p>`;
  return `<h1>Gizlilik ve KVKK aydınlatma metni (taslak)</h1>
<p class="note">${icon('triangle-alert')}Bu metin ürün ekibi için hazırlanmış bir <strong>taslaktır</strong>. Veri sorumlusunun unvanı, adresi, iletişim kanalları, hukuki dayanaklar ve saklama süreleri yayından önce işletme ve hukuk uzmanı tarafından kesinleştirilmelidir. Uygunluk garantisi verilmez.</p>
<h2>Hangi verileri işliyoruz?</h2>
<ul>
<li><strong>Misafir kullanım:</strong> Favoriler, karşılaştırma listesi, son baktıklarım ve tema/dil tercihi yalnızca tarayıcınızda (localStorage) tutulur; sunucuya gönderilmez.</li>
<li><strong>Kampanya geri bildirimi:</strong> Tekrar oyları engellemek için rastgele bir anonim çerez (vtr_anon) kullanılır; sunucuda yalnızca özeti saklanır.</li>
<li><strong>Hesap:</strong> E-posta, görünen ad, parola özeti (scrypt), e-posta doğrulama zamanı, rol, isteğe bağlı tercih/izinler, oturum kayıtları (rastgele belirteç özeti, oluşturma ve son görülme zamanı).</li>
<li><strong>İçerik:</strong> Yazdığınız değerlendirmeler, favori mağaza kimlikleri, gönderdiğiniz iletişim/bildirim metinleri ve isterseniz yanıt e-postası.</li>
<li><strong>Ölçüm:</strong> Yalnızca günlük toplam sayaçlar (ör. “kupon kopyalandı”, ilgili mağaza kimliğiyle). Arama metni, e-posta, mesaj, IP adresi veya kişiye bağlanabilen kimlik analitikte <strong>tutulmaz</strong>.</li>
</ul>
<h2>Amaçlar</h2><ul><li>Hesabın ve oturumun güvenli yönetimi</li><li>Değerlendirme ve bildirimlerin yayınlanması/moderasyonu</li><li>İletişim taleplerine yanıt</li><li>Kötüye kullanımın önlenmesi (hız sınırları, denetim kaydı)</li></ul>
<h2>Saklama ve silme (önerilen süreler — kesinleştirilecek)</h2>
<ul><li>Oturum kayıtları: sona ermeden itibaren 30 gün</li><li>İletişim/bildirim kayıtları: kapanıştan itibaren 2 yıl</li><li>Denetim kayıtları: 2 yıl (kişisel metin içermez)</li><li>Hesap silindiğinde: hesap, favoriler, değerlendirmeler ve oturumlar silinir; gönderdiğiniz bildirimlerdeki kullanıcı bağlantısı kaldırılır.</li></ul>
<h2>Üçüncü taraflar</h2><p>Sayfalar harici yazı tipi, simge, analitik veya reklam hizmeti yüklemez. Mağazaya gitme bağlantıları sizi ilgili mağazanın sitesine götürür; orada o sitenin politikaları geçerlidir. Barındırma ve e-posta sağlayıcısı seçildiğinde bu bölüm güncellenecektir.</p>
<h2>Haklarınız</h2><p>KVKK m.11 kapsamındaki taleplerinizi iletişim formundan iletebilirsiniz. Hesabınız varsa “Profil” sayfasından verilerinizi indirebilir ve hesabınızı silebilirsiniz.</p>
<h2>Tercihler</h2><p>Pazarlama e-postaları ve bildirim tercihleri ayrı ayrı ve varsayılan olarak kapalıdır.</p>`;
}

function aboutBody(L: Lang): string {
  return L === 'tr' ? `<h1>Bilgileri nasıl doğruluyoruz?</h1>
<ul><li>Her mağaza koşulu (kargo, teslimat, iade, taksit, ödeme yöntemleri, resmî adres) <strong>ayrı ayrı</strong> doğrulanır. Her birinin kaynağı, kontrol eden editör ve kontrol tarihi kaydedilir.</li>
<li>“Kontrol edildi” rozeti yalnızca o alanı kapsar. Yeniden kontrol tarihi geçen bilgi “Yeniden kontrol gerekiyor” olarak işaretlenir; filtre ve karşılaştırmada kesin bilgi sayılmaz.</li>
<li>Doğrulanmamış bilgi gösterilmez; yerine “Doğrulanmadı” yazar.</li>
<li>VitrinTR puanı yalnızca yayında olan üye değerlendirmelerinden hesaplanır; değerlendirme yoksa “Henüz değerlendirme yok” yazar. Dış platform puanları gösterilmez.</li>
<li>Kampanyalar kaynakları ve son kontrol tarihleriyle yayınlanır; tarih bazlı kampanyalar Türkiye saatiyle son gün 23.59’a kadar geçerlidir.</li>
<li>“Çalıştı / Çalışmadı” kullanıcı geri bildirimidir; az bildirimle başarı oranı hesaplanmaz.</li>
<li>Mağaza listesi alfabetiktir. Sponsorlu içerik “Sponsorlu”, editör önerisi “Editör seçimi” olarak işaretlenir. Ürün fiyatı karşılaştırması bu sürümde kapalıdır.</li></ul>`
    : `<h1>How we verify information</h1><ul><li>Each store condition is verified separately with its source, editor and check date.</li><li>Stale information is flagged and not used as definite in filters or comparison.</li><li>Unverified information is not shown.</li><li>The VitrinTR rating uses only published member reviews.</li><li>Deals show sources and check dates; date-based deals are valid until 23:59 Turkey time on the last day.</li><li>Store lists are alphabetical; sponsored content is labelled. Product price comparison is disabled in this version.</li></ul>`;
}
