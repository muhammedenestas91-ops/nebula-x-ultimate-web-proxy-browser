// Herkese açık sayfaların istemci tarafı. Sayfalar JS olmadan da çalışır; bu kod deneyimi iyileştirir.
import { boot, L, tr, api, ApiFail, store, toast, announce, $, $$, h, track, randomKey, serverNowIso } from './core.ts';
import { searchStores, filterStores, COMPARE_MAX, type CatalogPayload, type PublicStore } from '../shared/catalog.ts';
import { estimateCart, bestCombination, dealAvailability, endsTodayIstanbul, type DealRuleInput } from '../shared/deals.ts';
import { parseTlToKurus, formatKurus } from '../shared/money.ts';
import { storeCount } from '../shared/i18n.ts';
import { parseFilters } from '../server/routes/filters.ts';

// ---------------- Katalog (otomatik tamamlama, filtre sayacı, favoriler için) ----------------
let catalogPromise: Promise<CatalogPayload | null> | null = null;
function catalog(): Promise<CatalogPayload | null> {
  catalogPromise ??= fetch('/api/v1/catalog', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((c: CatalogPayload | null) => {
      if (c && c.generatedAt) store.set('vt_catalog_at', c.generatedAt);
      return c;
    })
    .catch(() => null);
  return catalogPromise;
}

// ---------------- Tema ----------------
function initTheme() {
  const btn = $('#themeToggle');
  btn?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    store.set('vt_theme', next);
    btn.setAttribute('aria-pressed', String(next === 'dark'));
    announce(next === 'dark' ? (L === 'tr' ? 'Koyu tema' : 'Dark theme') : (L === 'tr' ? 'Açık tema' : 'Light theme'));
  });
  btn?.setAttribute('aria-pressed', String(document.documentElement.dataset.theme === 'dark'));
}

// ---------------- Otomatik tamamlama (ARIA combobox) ----------------
function initAutocomplete() {
  for (const form of $$('form[data-search]') as HTMLFormElement[]) {
    const input = form.querySelector('input[name=q]') as HTMLInputElement;
    const list = form.querySelector('.combo__list') as HTMLUListElement;
    let active = -1;
    let items: { label: string; href: string; sub: string }[] = [];
    let timer: number | undefined;
    const close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
    const render = () => {
      list.replaceChildren(...items.map((it, i) => {
        const li = h('li', { role: 'option', id: `${list.id}-${i}`, 'aria-selected': i === active ? 'true' : 'false', class: i === active ? 'is-active' : '' },
          h('a', { href: it.href, tabindex: '-1' }, h('span', {}, it.label), h('span', { class: 'muted' }, it.sub)));
        li.addEventListener('mousedown', (e) => { e.preventDefault(); location.href = it.href; });
        return li;
      }));
      const q = input.value.trim();
      if (q) {
        const li = h('li', { role: 'option', id: `${list.id}-${items.length}`, 'aria-selected': active === items.length ? 'true' : 'false', class: `combo__all${active === items.length ? ' is-active' : ''}` },
          h('a', { href: `/ara?q=${encodeURIComponent(q)}`, tabindex: '-1' }, `${L === 'tr' ? 'Tüm sonuçlar' : 'All results'}: “${q}”`));
        li.addEventListener('mousedown', (e) => { e.preventDefault(); form.requestSubmit(); });
        list.append(li);
      }
      list.hidden = !q;
      input.setAttribute('aria-expanded', String(!list.hidden));
      if (active >= 0) input.setAttribute('aria-activedescendant', `${list.id}-${active}`); else input.removeAttribute('aria-activedescendant');
    };
    const update = async () => {
      const q = input.value.trim();
      if (!q) { items = []; close(); return; }
      const c = await catalog();
      if (!c) { items = []; render(); return; }
      const ql = q.toLocaleLowerCase('tr-TR');
      const catHits = c.categories.filter((x) => x.name[L].toLocaleLowerCase('tr-TR').includes(ql)).slice(0, 2)
        .map((x) => ({ label: x.name[L], href: `/kategori/${x.id}`, sub: L === 'tr' ? 'Kategori' : 'Category' }));
      const storeHits = searchStores(c.stores, c.categories, q).hits.slice(0, 6)
        .map((hit) => ({ label: hit.store.name, href: `/magaza/${hit.store.id}`, sub: hit.store.domain.replace(/^www\./, '') }));
      items = [...catHits, ...storeHits];
      active = -1;
      render();
      announce(storeCount(L, storeHits.length));
    };
    input.addEventListener('input', () => { window.clearTimeout(timer); timer = window.setTimeout(update, 120); });
    input.addEventListener('focus', () => { void catalog(); });
    input.addEventListener('keydown', (e) => {
      const max = items.length + (input.value.trim() ? 1 : 0);
      if (e.key === 'ArrowDown' && max) { e.preventDefault(); active = (active + 1) % max; render(); }
      else if (e.key === 'ArrowUp' && max) { e.preventDefault(); active = (active - 1 + max) % max; render(); }
      else if (e.key === 'Enter' && active >= 0 && active < items.length) { e.preventDefault(); location.href = items[active].href; }
      else if (e.key === 'Escape') { if (!list.hidden) { e.preventDefault(); close(); } }
    });
    input.addEventListener('blur', () => window.setTimeout(close, 150));
    form.addEventListener('submit', () => { if (input.value.trim()) track('search'); });
  }
}

// ---------------- Mobil filtre paneli: canlı sonuç sayısı, uygula/temizle, odak yönetimi ----------------
function initFilters() {
  const panel = $('#filtersPanel');
  const form = panel?.querySelector('form[data-filters]') as HTMLFormElement | null;
  if (!panel || !form) return;
  const openBtn = $('[data-open-filters]');
  const closeBtn = panel.querySelector('[data-close-filters]') as HTMLElement;
  const applyBtn = panel.querySelector('[data-apply-count]') as HTMLButtonElement;
  let lastFocus: HTMLElement | null = null;
  const open = () => {
    lastFocus = document.activeElement as HTMLElement;
    panel.classList.add('is-open');
    document.body.classList.add('no-scroll');
    openBtn?.setAttribute('aria-expanded', 'true');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    (panel.querySelector('input, select, button') as HTMLElement)?.focus();
  };
  const close = () => {
    panel.classList.remove('is-open');
    document.body.classList.remove('no-scroll');
    openBtn?.setAttribute('aria-expanded', 'false');
    panel.removeAttribute('role');
    panel.removeAttribute('aria-modal');
    lastFocus?.focus();
  };
  openBtn?.addEventListener('click', open);
  if (location.hash === '#filtersPanel' && openBtn?.offsetParent) open();
  closeBtn?.addEventListener('click', close);
  panel.addEventListener('keydown', (e) => {
    if (!panel.classList.contains('is-open')) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') {
      const f = $$('a[href], button:not([disabled]), input:not([type=hidden]), select', panel).filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
  });
  // Canlı sayaç: istemcide aynı ortak filtre fonksiyonu
  const recount = async () => {
    const c = await catalog();
    if (!c) return;
    const fd = new FormData(form);
    const q: Record<string, string> = {};
    for (const [k, v] of fd.entries()) q[k] = q[k] ? `${q[k]},${v}` : String(v);
    const f = parseFilters(q);
    const path = location.pathname;
    if (path.startsWith('/kategori/')) f.category = path.split('/')[2];
    f.favoriteIds = favorites.list();
    f.dealStoreIds = c.deals.map((d) => d.storeId);
    const base = q.q ? searchStores(c.stores, c.categories, q.q).hits.map((x) => x.store) : c.stores;
    const n = filterStores(base, f, serverNowIso()).items.length;
    applyBtn.textContent = `${tr('apply')} (${n})`;
  };
  form.addEventListener('change', () => { void recount(); });
  // Misafir favorileri sunucuda yok: "Yalnız favoriler" seçiliyse sonuçlar istemcide süzülür
  if (!boot.user && new URLSearchParams(location.search).get('favori') === '1') {
    const favs = new Set(favorites.list());
    const cards = $$('#storeResults .store-card');
    cards.forEach((card) => { card.hidden = !favs.has(card.dataset.storeId!); });
    const count = $('#resultCount');
    if (count) count.textContent = storeCount(L, cards.filter((c) => !c.hidden).length);
  }
}

// ---------------- Favoriler (misafir: cihazda; üye: sunucuda) ----------------
const favorites = {
  cache: null as string[] | null,
  list(): string[] { return this.cache ?? store.get<string[]>('vt_favs', []); },
  async load() {
    if (boot.user) {
      try { this.cache = (await api<{ items: string[] }>('GET', '/api/v1/me/favorites')).items; } catch { this.cache = []; }
      // Misafirken eklenenler: açıkça sorarak birleştir
      const guest = store.get<string[]>('vt_favs', []);
      const missing = guest.filter((id) => !this.cache!.includes(id));
      if (missing.length) offerMerge(missing);
    }
    this.paint();
  },
  async toggle(id: string) {
    const on = !this.list().includes(id);
    if (boot.user) {
      try {
        this.cache = (await api<{ items: string[] }>(on ? 'PUT' : 'DELETE', `/api/v1/me/favorites/${encodeURIComponent(id)}`)).items;
      } catch (e) { toast(e instanceof ApiFail ? e.message : tr('error_generic'), true); return; }
    } else {
      const next = on ? [...this.list(), id] : this.list().filter((x) => x !== id);
      if (!store.set('vt_favs', next)) return;
    }
    this.paint();
    toast(on ? (L === 'tr' ? 'Favorilere eklendi' : 'Added to favourites') : (L === 'tr' ? 'Favorilerden çıkarıldı' : 'Removed from favourites'));
  },
  paint() {
    const set = new Set(this.list());
    for (const b of $$('[data-fav]')) {
      const on = set.has(b.dataset.fav!);
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-on', on);
      const label = b.querySelector('span:not(.sr-only)');
      if (label) label.textContent = on ? tr('in_fav') : tr('add_fav');
      else b.setAttribute('aria-label', `${on ? tr('in_fav') : tr('add_fav')}: ${b.closest('[data-store-id]')?.querySelector('h3')?.textContent ?? ''}`);
    }
  },
};

function offerMerge(ids: string[]) {
  const bar = h('div', { class: 'mergebar', role: 'region', 'aria-label': L === 'tr' ? 'Favorileri birleştir' : 'Merge favourites' },
    h('p', {}, L === 'tr' ? `Bu cihazda ${ids.length} favori mağaza var. Hesabınıza eklensin mi? Yinelenenler atlanır.` : `${ids.length} favourites are stored on this device. Add them to your account? Duplicates are skipped.`));
  const yes = h('button', { type: 'button', class: 'btn btn--primary btn--sm' }, L === 'tr' ? 'Hesabıma ekle' : 'Add to account');
  const no = h('button', { type: 'button', class: 'btn btn--ghost btn--sm' }, L === 'tr' ? 'Şimdi değil' : 'Not now');
  bar.append(h('div', { class: 'row' }, yes, no));
  yes.addEventListener('click', async () => {
    try {
      const r = await api<{ added: number; skipped: number; favorites: string[] }>('POST', '/api/v1/me/favorites/merge', { storeIds: ids });
      favorites.cache = r.favorites;
      store.del('vt_favs');
      favorites.paint();
      bar.remove();
      toast(L === 'tr' ? `${r.added} favori eklendi, ${r.skipped} atlandı.` : `${r.added} added, ${r.skipped} skipped.`);
    } catch (e) { toast(e instanceof ApiFail ? e.message : tr('error_generic'), true); }
  });
  no.addEventListener('click', () => bar.remove());
  $('main')?.prepend(bar);
}

async function renderGuestFavorites() {
  const root = $('#favList');
  if (!root || root.dataset.server === '1') return;
  const c = await catalog();
  const ids = favorites.list();
  const stores = ids.map((id) => c?.stores.find((s) => s.id === id)).filter(Boolean) as PublicStore[];
  const empty = $('#favEmpty');
  // Kartlar sunucudaki aynı şablondan gelir; çevrimdışıysa sade kart gösterilir
  let cards: Element[] = [];
  if (stores.length) {
    try {
      const res = await fetch(`/favoriler?m=${stores.map((s) => s.id).join(',')}`, { credentials: 'same-origin' });
      if (res.ok) cards = [...new DOMParser().parseFromString(await res.text(), 'text/html').querySelectorAll('#favList .store-card')];
    } catch { /* çevrimdışı */ }
  }
  root.replaceChildren(...(cards.length === stores.length ? cards : stores.map((s) => miniCard(s))));
  if (empty) {
    empty.hidden = stores.length > 0;
    if (!stores.length && !empty.firstElementChild) empty.append(h('div', { class: 'empty' }, h('h2', {}, L === 'tr' ? 'Henüz favori yok' : 'No favourites yet'), h('p', {}, L === 'tr' ? 'Mağaza kartlarındaki kalp düğmesiyle ekleyebilirsiniz.' : 'Use the heart button on store cards.')));
  }
  favorites.paint();
  compare.paint();
}

const initials = (n: string) => n.replace(/[^\p{L}\p{N} ]/gu, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toLocaleUpperCase('tr-TR');

function miniCard(s: PublicStore): HTMLElement {
  const name = h('a', { href: `/magaza/${s.id}`, class: 'stretch' }, s.name);
  const card = h('article', { class: 'store-card', 'data-store-id': s.id },
    h('div', { class: 'store-card__head' }, h('span', { class: 'mono', 'aria-hidden': 'true' }, s.name.slice(0, 1).toLocaleUpperCase('tr-TR')),
      h('div', { class: 'store-card__title' }, h('h3', {}, name), h('p', { class: 'muted' }, s.domain.replace(/^www\./, '')))),
    h('div', { class: 'store-card__foot' }, h('span'), h('div', { class: 'store-card__actions' },
      h('button', { type: 'button', class: 'iconbtn iconbtn--sm', 'data-fav': s.id, 'aria-pressed': 'true', 'aria-label': `${tr('in_fav')}: ${s.name}` }, '♥'),
      h('button', { type: 'button', class: 'btn btn--ghost btn--sm', 'data-compare': s.id, 'aria-pressed': 'false' }, h('span', {}, tr('add_compare'))))));
  return card;
}

// ---------------- Karşılaştırma seçimi ----------------
const compare = {
  list(): string[] { return store.get<string[]>('vt_compare', []).filter((x) => /^[a-z0-9-]+$/.test(x)).slice(0, COMPARE_MAX); },
  set(ids: string[]) { store.set('vt_compare', ids); this.paint(); },
  toggle(id: string) {
    const cur = this.list();
    if (cur.includes(id)) { this.set(cur.filter((x) => x !== id)); announce(L === 'tr' ? 'Karşılaştırmadan çıkarıldı' : 'Removed from comparison'); return; }
    if (cur.length >= COMPARE_MAX) { toast(tr('compare_limit'), true); return; } // seçimler korunur
    this.set([...cur, id]);
    track('compare_add', id);
    if (cur.length === 0) announce(L === 'tr' ? 'Karşılaştırmaya eklendi. Bir mağaza daha seçin.' : 'Added. Pick one more store.');
    else announce(`${cur.length + 1} ${tr('compare_bar')}`);
  },
  paint() {
    const ids = this.list();
    for (const b of $$('[data-compare]')) {
      const on = ids.includes(b.dataset.compare!);
      b.setAttribute('aria-pressed', String(on));
      b.classList.toggle('is-on', on);
      const label = b.querySelector('span:not(.sr-only)');
      if (label) label.textContent = on ? tr('in_compare') : tr('add_compare');
    }
    const bar = $('#compareBar');
    if (bar) {
      const onComparePage = location.pathname === '/karsilastir';
      bar.hidden = ids.length === 0 || onComparePage;
      document.body.classList.toggle('has-comparebar', !bar.hidden);
      const count = $('#compareCount');
      if (count) count.textContent = ids.length === 1 ? (L === 'tr' ? '1 mağaza seçildi — bir tane daha seçin' : '1 store selected — pick one more') : `${ids.length} ${tr('compare_bar')}`;
      const go = $('#compareGo') as HTMLAnchorElement | null;
      if (go) { go.href = `/karsilastir?m=${ids.join(',')}`; go.classList.toggle('is-disabled', ids.length < 2); go.setAttribute('aria-disabled', String(ids.length < 2)); }
    }
  },
};

function initComparePage() {
  const root = $('#compareRoot');
  if (!root) return;
  const ids = (root.dataset.ids ?? '').split(',').filter(Boolean);
  if (ids.length) compare.set(ids); // paylaşılan bağlantıyla gelindiyse seçimi eşitle
  track('compare_view');
  const onlyDiff = $('[data-only-diff]') as HTMLInputElement | null;
  onlyDiff?.addEventListener('change', () => {
    $('table.compare')?.classList.toggle('only-diff', onlyDiff.checked);
    const u = new URL(location.href);
    if (onlyDiff.checked) u.searchParams.set('fark', '1'); else u.searchParams.delete('fark');
    history.replaceState(history.state, '', u);
  });
  $('[data-share-compare]')?.addEventListener('click', async () => {
    const u = new URL(location.origin + '/karsilastir');
    u.searchParams.set('m', compare.list().join(','));
    const ok = await copyText(u.toString());
    toast(ok ? (L === 'tr' ? 'Bağlantı kopyalandı' : 'Link copied') : u.toString(), !ok);
  });
  $('[data-compare-clear]')?.addEventListener('click', () => { compare.set([]); location.href = '/karsilastir'; });
  for (const b of $$('[data-compare-remove]')) b.addEventListener('click', () => {
    const next = compare.list().filter((x) => x !== b.dataset.compareRemove);
    compare.set(next);
    location.href = `/karsilastir${next.length ? `?m=${next.join(',')}` : ''}${onlyDiff?.checked ? `${next.length ? '&' : '?'}fark=1` : ''}`;
  });
  if (ids.length === 0 && compare.list().length) location.replace(`/karsilastir?m=${compare.list().join(',')}`);
}

// ---------------- Son baktıklarım ----------------
function historyEnabled(): boolean { return store.get<boolean>('vt_history_on', boot.user ? boot.user.historyEnabled : true); }
function initRecent() {
  const here = $('[data-recent]')?.dataset.recent;
  if (here && historyEnabled()) {
    const list = [here, ...store.get<string[]>('vt_recent', []).filter((x) => x !== here)].slice(0, 8);
    store.set('vt_recent', list);
    track('store_view', here);
  }
  const section = $('#recentSection');
  if (!section) return;
  const toggle = $('#recentToggle');
  const paint = async () => {
    const ids = store.get<string[]>('vt_recent', []);
    const on = historyEnabled();
    if (toggle) toggle.textContent = on ? tr('recent_off') : tr('recent_on');
    if (!ids.length) { section.hidden = true; return; } // yalnızca veri varsa görünür
    const c = await catalog();
    const stores = ids.map((id) => c?.stores.find((s) => s.id === id)).filter(Boolean) as PublicStore[];
    if (!stores.length) { section.hidden = true; return; }
    $('#recentList')!.replaceChildren(...stores.map((s) => h('li', {}, h('a', { href: `/magaza/${s.id}`, class: 'recentcard' }, h('span', { class: `mono b-${s.id}`, 'aria-hidden': 'true' }, initials(s.name)), h('span', {}, h('strong', {}, s.name), h('small', {}, s.domain.replace(/^www\./, '')))))));
    section.hidden = false;
  };
  $('#recentClear')?.addEventListener('click', () => { store.del('vt_recent'); section.hidden = true; announce(L === 'tr' ? 'Geçmiş temizlendi' : 'History cleared'); });
  toggle?.addEventListener('click', () => {
    const next = !historyEnabled();
    store.set('vt_history_on', next);
    if (!next) store.del('vt_recent');
    void paint();
    announce(next ? (L === 'tr' ? 'Geçmiş açık' : 'History on') : (L === 'tr' ? 'Geçmiş kapalı ve temizlendi' : 'History off and cleared'));
  });
  void paint();
}

// ---------------- Kupon kopyalama ----------------
async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard || !window.isSecureContext) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; }
}

function initCopy() {
  document.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest('[data-copy]') as HTMLElement | null;
    if (!btn) return;
    const code = btn.dataset.copy!;
    const ok = await copyText(code);
    const box = btn.closest('.codebox');
    if (ok) {
      const label = btn.querySelector('span');
      const prev = label?.textContent;
      if (label) label.textContent = tr('copied');
      btn.classList.add('is-done');
      announce(`${tr('copied')}: ${code}`);
      window.setTimeout(() => { if (label && prev) label.textContent = prev; btn.classList.remove('is-done'); }, 2500);
    } else {
      // Pano erişimi yok: seçilebilir kod göster
      const input = box?.querySelector('.codebox__fallback') as HTMLInputElement | null;
      if (input) { input.hidden = false; input.focus(); input.select(); }
      toast(`${tr('copy_failed')} ${code}`, true);
    }
    track('code_copy', btn.closest('[data-store]')?.getAttribute('data-store') ?? '');
  });
}

// ---------------- Geri bildirim oyları ----------------
function initVotes() {
  document.addEventListener('click', async (e) => {
    const btn = (e.target as HTMLElement).closest('[data-vote]') as HTMLButtonElement | null;
    if (!btn) return;
    const wrap = btn.closest('[data-feedback]') as HTMLElement;
    const id = wrap.dataset.feedback!;
    const worked = btn.dataset.vote === '1';
    btn.disabled = true;
    try {
      const r = await api<{ worked: number; failed: number; mine: boolean }>('POST', `/api/v1/deals/${encodeURIComponent(id)}/feedback`, { worked });
      const [w, f] = $$('[data-vote]', wrap);
      w.querySelector('.n')!.textContent = String(r.worked);
      f.querySelector('.n')!.textContent = String(r.failed);
      w.setAttribute('aria-pressed', String(r.mine)); f.setAttribute('aria-pressed', String(!r.mine));
      const meta = wrap.querySelector('.feedback__meta');
      if (meta) meta.textContent = `${r.worked + r.failed} ${tr('feedback_count')}${r.worked + r.failed < 10 ? (L === 'tr' ? ' · oran için yeterli bildirim yok' : ' · not enough reports for a rate') : ''}`;
      toast(tr('feedback_thanks'));
    } catch (err) {
      // Sunucuya ulaşmadıysa başarılı denmez
      toast(err instanceof ApiFail && err.status ? err.message : tr('feedback_failed'), true);
    } finally { btn.disabled = false; }
  });
}

// ---------------- Sepet hesabı ----------------
function initCalc() {
  const section = $('#cartCalc');
  if (!section) return;
  const input = $('#calcAmount') as HTMLInputElement;
  const out = $('#calcResult')!;
  const boxes = $$('[data-calc]') as HTMLInputElement[];
  if (!boxes.length) return;
  section.hidden = false;
  let serverTimer: number | undefined;
  const run = async () => {
    const selected = boxes.filter((b) => b.checked).map((b) => b.dataset.calc!);
    const amount = parseTlToKurus(input.value);
    out.replaceChildren();
    if (!selected.length) { out.append(h('p', { class: 'muted' }, L === 'tr' ? 'Hesaba katmak için kartlardan kampanya seçin.' : 'Select deals on the cards to include them.')); return; }
    if (amount == null) { if (input.value.trim()) out.append(h('p', { class: 'form-error' }, L === 'tr' ? 'Tutarı 1.200 veya 999,99 biçiminde yazın.' : 'Enter an amount like 1200 or 999.99.')); return; }
    const c = await catalog();
    const deals = selected.map((id) => c?.deals.find((d) => d.id === id)).filter(Boolean) as CatalogPayload['deals'];
    const ests = deals.map((d) => ({ d, est: estimateCart(toRule(d), amount) }));
    const ul = h('ul', { class: 'calc__list' });
    for (const { d, est } of ests) {
      const name = d.title[L];
      if (est.state === 'eligible') ul.append(h('li', {}, h('strong', {}, name), ` — ${tr('cart_saving')}: ${formatKurus(est.savingKurus, L)}${est.capped ? (L === 'tr' ? ' (tavana takıldı)' : ' (capped)') : ''} · ${tr('cart_subtotal')}: ${formatKurus(est.subtotalKurus, L)}${est.certain ? '' : ` · ${tr('cart_uncertain')}`}`));
      else if (est.state === 'below_minimum') ul.append(h('li', {}, h('strong', {}, name), ` — ${tr('cart_below')} ${formatKurus(est.missingKurus, L)}`));
      else ul.append(h('li', {}, h('strong', {}, name), ` — ${tr('cart_unknown')}`));
    }
    out.append(ul);
    const best = bestCombination(ests.map(({ d, est }) => ({ dealId: d.id, stackable: d.conditions.stackable, est })));
    if (best && ests.filter((x) => x.est.state === 'eligible').length > 1 && !best.combined) out.append(h('p', { class: 'note' }, tr('cart_not_stackable')));
    if (best) out.append(h('p', { class: 'calc__best' }, `${L === 'tr' ? 'En iyi tahmin' : 'Best estimate'}: ${formatKurus(best.savingKurus, L)} ${L === 'tr' ? 'indirim; kargo hariç' : 'off; excl. shipping'} ${formatKurus(amount - best.savingKurus, L)}`));
    out.append(h('p', { class: 'muted small' }, L === 'tr' ? 'Kargo ücreti dahil değildir; kargo eşiğinin indirim öncesi mi sonrası mı hesaplandığı mağazaya göre değişebilir.' : 'Shipping is excluded; whether the free-shipping threshold uses the pre- or post-discount amount varies by store.'));
    // Nihai doğrulama sunucuda: farklı sonuç çıkarsa sunucunun sonucu gösterilir
    window.clearTimeout(serverTimer);
    serverTimer = window.setTimeout(async () => {
      try {
        const r = await api<{ best: { savingKurus: number } | null }>('POST', '/api/v1/cart-estimate', { amountKurus: amount, dealIds: selected });
        if ((r.best?.savingKurus ?? null) !== (best?.savingKurus ?? null)) out.append(h('p', { class: 'note' }, L === 'tr' ? 'Kampanya bilgileri güncellendi; sayfayı yenileyin.' : 'Deal data changed; please reload.'));
      } catch { /* çevrimdışı: yerel tahmin gösterilir */ }
    }, 400);
  };
  input.addEventListener('input', () => { void run(); });
  boxes.forEach((b) => b.addEventListener('change', () => { void run(); if (b.checked) input.focus(); }));
}

function toRule(d: CatalogPayload['deals'][number]): DealRuleInput {
  return { id: d.id, status: d.status, storePublished: true, kind: d.kind, code: d.code, startsAt: d.startsAt, endsAt: d.endsAt, openEnded: d.openEnded, reviewDue: d.reviewDue,
    minCartKurus: d.minCartKurus, maxDiscountKurus: d.maxDiscountKurus, discountType: d.discountType, discountValue: d.discountValue, conditions: d.conditions };
}

// ---------------- Süre dolumu: sayfa açıkken ve arka plandan dönüşte ----------------
function initExpiry() {
  const check = () => {
    const now = serverNowIso();
    for (const card of $$('[data-deal-id][data-ends-at]')) {
      const ends = card.dataset.endsAt;
      const review = card.dataset.reviewDue;
      const avail = dealAvailability({ id: '', status: 'published', storePublished: true, kind: 'general', code: null, startsAt: null, endsAt: ends || null, openEnded: !ends, reviewDue: review || null,
        minCartKurus: null, maxDiscountKurus: null, discountType: 'other', discountValue: null, conditions: {} as any }, now);
      if (avail !== 'active' && !card.classList.contains('is-expired')) {
        card.classList.add('is-expired');
        card.querySelectorAll('[data-copy], [data-vote], [data-calc], a[target=_blank]').forEach((el) => { (el as HTMLElement).setAttribute('disabled', ''); el.setAttribute('aria-disabled', 'true'); if (el.tagName === 'A') el.removeAttribute('href'); });
        card.prepend(h('p', { class: 'expired-note', role: 'status' }, L === 'tr' ? 'Bu kampanyanın süresi doldu.' : 'This deal has expired.'));
      } else if (avail === 'active' && ends && endsTodayIstanbul({ endsAt: ends }, now)) {
        const label = card.querySelector('.ends');
        if (label && !label.classList.contains('ends--today')) { label.classList.add('ends--today'); label.textContent = tr('ends_today'); }
      }
    }
  };
  check();
  window.setInterval(check, 30_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
}

// ---------------- Formlar: taslak korunur, tekrar denemede tek kayıt ----------------
function bindSubmission(form: HTMLFormElement) {
  if (form.dataset.bound === '1') return;
  form.dataset.bound = '1';
  const draftKey = `vt_draft_${form.dataset.draftKey}`;
  const ta = form.querySelector('textarea[name=body]') as HTMLTextAreaElement;
  const saved = store.get<{ body: string; key: string } | null>(draftKey, null);
  if (saved?.body && !ta.value) ta.value = saved.body;
  // Aynı içerik için aynı anahtar: ağ hatasından sonra tekrar denemek yinelenen kayıt üretmez
  let idem = saved?.key || randomKey();
  const persist = () => { if (ta.value) store.set(draftKey, { body: ta.value, key: idem }); };
  ta.addEventListener('input', persist);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('.form-error') as HTMLElement;
    const ok = form.querySelector('.form-ok') as HTMLElement;
    err.hidden = true; ok.hidden = true;
    if (!form.reportValidity()) return;
    const fd = new FormData(form);
    const str = (k: string) => { const v = fd.get(k); return v ? String(v) : null; };
    const body = {
      kind: form.dataset.submission, body: String(fd.get('body') ?? ''), consent: fd.get('consent') === 'on',
      replyEmail: str('replyEmail'), suggestedUrl: str('suggestedUrl'),
      storeId: form.dataset.store ?? null, dealId: form.dataset.deal ?? null, reviewId: form.dataset.review ?? null,
    };
    persist();
    const btn = form.querySelector('button[type=submit]') as HTMLButtonElement;
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = tr('sending');
    try {
      const r = await api<{ trackingNo: string }>('POST', '/api/v1/submissions', body, { 'idempotency-key': idem });
      ok.textContent = `${tr('sent_tracking')} ${r.trackingNo}`;
      ok.hidden = false;
      store.del(draftKey);
      form.reset();
      idem = randomKey();
      announce(ok.textContent);
    } catch (ex) {
      err.textContent = ex instanceof ApiFail && ex.status ? ex.message : tr('send_failed');
      err.hidden = false;
    } finally { btn.disabled = false; btn.textContent = label; }
  });
}

function initSubmissionForms() {
  ($$('form[data-submission]') as HTMLFormElement[]).forEach(bindSubmission);
  // Yorum şikâyeti: satır içi form
  document.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest('[data-report-review]') as HTMLElement | null;
    if (!b || b.nextElementSibling?.matches('form')) return;
    const id = b.dataset.reportReview!;
    const f = h('form', { class: 'stack', 'data-submission': 'review_report', 'data-draft-key': `rr-${id}`, 'data-review': id, novalidate: true },
      h('label', { for: `rr-${id}` }, L === 'tr' ? 'Şikâyet nedeni' : 'Reason'),
      h('textarea', { id: `rr-${id}`, name: 'body', minlength: '5', maxlength: '2000', required: true, rows: '3' }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'consent', required: true }), L === 'tr' ? ' Gizlilik metnini okudum.' : ' I have read the privacy notice.'),
      h('p', { class: 'form-error', role: 'alert', hidden: true }), h('p', { class: 'form-ok', role: 'status', hidden: true }),
      h('button', { type: 'submit', class: 'btn btn--ghost btn--sm' }, tr('send')));
    b.after(f);
    bindSubmission(f);
    (f.querySelector('textarea') as HTMLElement).focus();
  });
}

function initTrack() {
  const f = $('form[data-track]') as HTMLFormElement | null;
  f?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const out = $('[data-track-result]')!;
    const no = String(new FormData(f).get('t') ?? '').trim().toUpperCase();
    try {
      const r = await api<{ status: string; updatedAt: string }>('GET', `/api/v1/submissions/${encodeURIComponent(no)}`);
      const s: Record<string, string> = L === 'tr' ? { new: 'Alındı', in_progress: 'İnceleniyor', resolved: 'Sonuçlandı', rejected: 'Reddedildi' } : { new: 'Received', in_progress: 'In progress', resolved: 'Resolved', rejected: 'Rejected' };
      out.textContent = `${no}: ${s[r.status] ?? r.status}`;
    } catch (ex) { out.textContent = ex instanceof ApiFail ? ex.message : tr('error_generic'); }
  });
}

// ---------------- Hesap ----------------
function initAuth() {
  const next = new URLSearchParams(location.search).get('sonra');
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/hesap';
  for (const form of $$('form[data-auth]') as HTMLFormElement[]) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = form.querySelector('.form-error') as HTMLElement;
      err.hidden = true;
      if (!form.reportValidity()) return;
      const fd = new FormData(form);
      const mode = form.dataset.auth;
      try {
        if (mode === 'login') {
          const r = await api<{ role: string; mfaSetupRequired: boolean }>('POST', '/api/v1/auth/login', { email: fd.get('email'), password: fd.get('password'), totp: fd.get('totp') || undefined });
          location.href = r.mfaSetupRequired ? '/hesap#prefs' : r.role !== 'member' && safeNext === '/hesap' ? '/yonetim' : safeNext;
        } else {
          await api('POST', '/api/v1/auth/register', { email: fd.get('email'), password: fd.get('password'), displayName: fd.get('displayName'), acceptPrivacy: fd.get('acceptPrivacy') === 'on', marketingOptIn: fd.get('marketingOptIn') === 'on' });
          toast(L === 'tr' ? 'Hesap oluşturuldu. E-posta doğrulama bağlantısı gönderilmek üzere sıraya alındı.' : 'Account created. A verification link has been queued.');
          location.href = safeNext;
        }
      } catch (ex) {
        if (ex instanceof ApiFail && ex.code === 'mfa_required') { (form.querySelector('[data-totp]') as HTMLElement).hidden = false; (form.querySelector('[name=totp]') as HTMLElement).focus(); }
        const msgs: Record<string, string> = L === 'tr'
          ? { password_too_short: 'Şifre en az 10 karakter olmalı.', password_contains_email: 'Şifre e-posta adınızı içermemeli.', password_too_common: 'Bu şifre çok yaygın.' }
          : { password_too_short: 'Password must be at least 10 characters.', password_contains_email: 'Password must not contain your email name.', password_too_common: 'This password is too common.' };
        const det = ex instanceof ApiFail ? (ex.details as any)?.password : null;
        err.textContent = det && msgs[det] ? msgs[det] : ex instanceof ApiFail ? ex.message : tr('error_generic');
        err.hidden = false;
      }
    });
  }
  $('[data-forgot]')?.addEventListener('click', async () => {
    const email = ($('#liEmail') as HTMLInputElement).value.trim();
    if (!email) { ($('#liEmail') as HTMLInputElement).focus(); toast(L === 'tr' ? 'Önce e-posta adresinizi yazın.' : 'Enter your email first.', true); return; }
    try { await api('POST', '/api/v1/auth/password-reset/request', { email }); toast(L === 'tr' ? 'Hesap varsa şifre yenileme bağlantısı sıraya alındı.' : 'If the account exists, a reset link has been queued.'); }
    catch (ex) { toast(ex instanceof ApiFail ? ex.message : tr('error_generic'), true); }
  });
  $('[data-logout]')?.addEventListener('click', async () => {
    try { await api('POST', '/api/v1/auth/logout'); } catch { /* yine de çık */ }
    // Özel verileri cihazda bırakma
    store.del('vt_recent');
    if ('caches' in window) { try { const keys = await caches.keys(); await Promise.all(keys.filter((k) => k.startsWith('vitrintr-private')).map((k) => caches.delete(k))); } catch { /* yok */ } }
    location.href = '/';
  });
  for (const cb of $$('[data-pref]') as HTMLInputElement[]) cb.addEventListener('change', async () => {
    try {
      await api('PATCH', '/api/v1/me/preferences', { [cb.dataset.pref!]: cb.checked });
      if (cb.dataset.pref === 'historyEnabled') { store.set('vt_history_on', cb.checked); if (!cb.checked) store.del('vt_recent'); }
      toast(L === 'tr' ? 'Kaydedildi' : 'Saved');
    } catch (ex) { cb.checked = !cb.checked; toast(ex instanceof ApiFail ? ex.message : L === 'tr' ? 'Kaydedilemedi' : 'Could not save', true); }
  });
  $('[data-revoke-others]')?.addEventListener('click', async () => {
    try { await api('POST', '/api/v1/me/sessions/revoke-others'); toast(L === 'tr' ? 'Diğer oturumlar kapatıldı' : 'Other sessions signed out'); } catch (ex) { toast(ex instanceof ApiFail ? ex.message : tr('error_generic'), true); }
  });
  $('[data-mfa-setup]')?.addEventListener('click', async () => {
    const box = $('#mfaBox')!;
    try {
      const r = await api<{ secret: string; otpauthUri: string }>('POST', '/api/v1/auth/mfa/setup');
      const code = h('input', { id: 'mfaCode', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', required: true });
      const form = h('form', { class: 'stack' },
        h('p', {}, L === 'tr' ? 'Doğrulama uygulamanıza (ör. Google Authenticator, Aegis) bu anahtarı ekleyin:' : 'Add this key to your authenticator app:'),
        h('code', { class: 'secret' }, r.secret), h('p', { class: 'muted small' }, r.otpauthUri),
        h('label', { for: 'mfaCode' }, L === 'tr' ? 'Uygulamadaki 6 haneli kod' : '6-digit code'), code, h('button', { type: 'submit', class: 'btn btn--primary btn--sm' }, L === 'tr' ? 'Etkinleştir' : 'Enable'));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        try { await api('POST', '/api/v1/auth/mfa/enable', { code: (code as HTMLInputElement).value }); toast(L === 'tr' ? 'Çok faktörlü doğrulama açıldı' : 'MFA enabled'); location.reload(); }
        catch (ex) { toast(ex instanceof ApiFail ? ex.message : tr('error_generic'), true); }
      });
      box.replaceChildren(form);
    } catch (ex) { toast(ex instanceof ApiFail ? ex.message : tr('error_generic'), true); }
  });
  ($('form[data-delete-account]') as HTMLFormElement | null)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!confirm(L === 'tr' ? 'Hesabınız ve kişisel verileriniz silinecek. Emin misiniz?' : 'Your account and personal data will be deleted. Are you sure?')) return;
    try { await api('POST', '/api/v1/me/delete', { password: ($('#delPw') as HTMLInputElement).value }); store.del('vt_recent'); location.href = '/'; }
    catch (ex) { toast(ex instanceof ApiFail ? ex.message : tr('error_generic'), true); }
  });
  ($('form[data-verify-email]') as HTMLFormElement | null)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    try { await api('POST', '/api/v1/auth/verify-email', { token: new FormData(f).get('token') }); toast(L === 'tr' ? 'E-posta doğrulandı' : 'Email verified'); location.href = '/hesap'; }
    catch (ex) { const er = f.querySelector('.form-error') as HTMLElement; er.textContent = ex instanceof ApiFail ? ex.message : tr('error_generic'); er.hidden = false; }
  });
  ($('form[data-reset-password]') as HTMLFormElement | null)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target as HTMLFormElement;
    const fd = new FormData(f);
    try { await api('POST', '/api/v1/auth/password-reset/confirm', { token: fd.get('token'), password: fd.get('password') }); toast(L === 'tr' ? 'Şifre değişti; tüm oturumlar kapatıldı.' : 'Password changed; all sessions signed out.'); location.href = '/hesap'; }
    catch (ex) { const er = f.querySelector('.form-error') as HTMLElement; er.textContent = ex instanceof ApiFail ? ex.message : tr('error_generic'); er.hidden = false; }
  });
  for (const form of $$('form[data-review]') as HTMLFormElement[]) form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const err = form.querySelector('.form-error') as HTMLElement;
    try { await api('PUT', `/api/v1/stores/${encodeURIComponent(form.dataset.review!)}/reviews/mine`, { rating: Number(fd.get('rating')), body: String(fd.get('body') ?? '') }); location.reload(); }
    catch (ex) { err.textContent = ex instanceof ApiFail ? ex.message : tr('error_generic'); err.hidden = false; }
  });
}

// ---------------- Dış bağlantı olayları ----------------
function initOutbound() {
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a[data-event]') as HTMLElement | null;
    if (a) track(a.dataset.event!, a.dataset.dim ?? '');
  });
  for (const f of $$('form[data-external-search]') as HTMLFormElement[]) f.addEventListener('submit', () => track('outbound_search', String(new FormData(f).get('m') ?? '')));
  for (const f of $$('form[data-autosubmit]') as HTMLFormElement[]) f.addEventListener('change', (e) => {
    if ((e.target as HTMLElement).matches('[data-fav-filter]') && !boot.user) { applyGuestDealFavFilter((e.target as HTMLInputElement).checked); return; }
    f.requestSubmit();
  });
  if (!boot.user && new URLSearchParams(location.search).get('favori') === '1') applyGuestDealFavFilter(true);
}

function applyGuestDealFavFilter(on: boolean) {
  const favs = new Set(favorites.list());
  const cards = $$('#dealList .deal-card');
  cards.forEach((c) => { c.hidden = on && !favs.has(c.dataset.store!); });
  const n = cards.filter((c) => !c.hidden).length;
  const out = $('#dealCount');
  if (out) out.textContent = L === 'tr' ? `${n} fırsat` : `${n} deals`;
}

// ---------------- Durum koruma: kaydırma konumu ----------------
function initScrollRestore() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  const key = `vt_scroll:${location.pathname}${location.search}`;
  const y = Number(sessionStorage.getItem(key) ?? 'NaN');
  if (!location.hash && Number.isFinite(y)) requestAnimationFrame(() => window.scrollTo(0, y));
  const save = () => { try { sessionStorage.setItem(key, String(Math.round(window.scrollY))); } catch { /* yok */ } };
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });
  let tmr: number | undefined;
  window.addEventListener('scroll', () => { window.clearTimeout(tmr); tmr = window.setTimeout(save, 200); }, { passive: true });
  // bfcache'ten dönüş: seçim durumunu tazele
  window.addEventListener('pageshow', (e) => { if ((e as PageTransitionEvent).persisted) { compare.paint(); favorites.paint(); } });
}

// ---------------- Eski v3.2 hash bağlantıları ----------------
function initLegacyHash() {
  const hash = decodeURIComponent(location.hash.slice(1));
  if (!hash || location.pathname !== '/') return;
  const map: [RegExp, (m: RegExpMatchArray) => string][] = [
    [/^magaza\/([a-z0-9-]+)$/, (m) => `/magaza/${m[1]}`],
    [/^ara\/(.+)$/, (m) => `/ara?q=${encodeURIComponent(m[1])}`],
    [/^kategori\/([a-z0-9-]+)$/, (m) => `/kategori/${m[1]}`],
    [/^firsatlar$/, () => '/firsatlar'],
    [/^categoriesSection$/, () => '/#kategoriler'],
  ];
  for (const [re, to] of map) { const m = hash.match(re); if (m) { location.replace(to(m)); return; } }
}

// ---------------- Çevrimdışı ve service worker ----------------
function initOffline() {
  const banner = $('#offlineBanner');
  const paint = () => {
    if (!banner) return;
    banner.hidden = navigator.onLine;
    const at = store.get<string | null>('vt_catalog_at', null);
    const since = $('#offlineSince');
    if (since) since.textContent = at ? `${tr('offline_since')} ${new Date(at).toLocaleString(L === 'tr' ? 'tr-TR' : 'en-GB', { timeZone: 'Europe/Istanbul' })}` : '';
  };
  window.addEventListener('online', () => { paint(); toast(L === 'tr' ? 'Bağlantı geri geldi.' : 'Back online.'); });
  window.addEventListener('offline', paint);
  paint();
}

function initServiceWorker() {
  if (!('serviceWorker' in navigator) || boot.mode === 'test') return;
  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg) => {
    const offer = (w: ServiceWorker) => {
      // Form kaybı olmadan güncelleme öner: kullanıcı onaylayınca yenilenir
      const bar = h('div', { class: 'updatebar', role: 'status' }, h('span', {}, L === 'tr' ? 'Yeni sürüm hazır.' : 'A new version is ready.'));
      const btn = h('button', { type: 'button', class: 'btn btn--primary btn--sm' }, L === 'tr' ? 'Güncelle' : 'Update');
      btn.addEventListener('click', () => {
        const dirty = $$('textarea, input[type=text], input[type=email]').some((el) => (el as HTMLInputElement).value && !(el as HTMLInputElement).readOnly);
        if (dirty && !confirm(L === 'tr' ? 'Formda yazdığınız metin taslak olarak saklandı. Şimdi yenilensin mi?' : 'Your form text is saved as a draft. Reload now?')) return;
        w.postMessage({ type: 'SKIP_WAITING' });
      });
      bar.append(btn);
      document.body.append(bar);
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
  }).catch(() => { /* SW desteklenmiyor: site yine çalışır */ });
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}

// ---------------- Başlat ----------------
function init() {
  initLegacyHash();
  initTheme();
  initAutocomplete();
  initFilters();
  initComparePage();
  initRecent();
  initCopy();
  initVotes();
  initCalc();
  initExpiry();
  initSubmissionForms();
  initTrack();
  initAuth();
  initOutbound();
  initScrollRestore();
  initOffline();
  initServiceWorker();
  document.addEventListener('click', (e) => {
    const fav = (e.target as HTMLElement).closest('[data-fav]') as HTMLElement | null;
    if (fav) { e.preventDefault(); void favorites.toggle(fav.dataset.fav!); return; }
    const cmp = (e.target as HTMLElement).closest('[data-compare]') as HTMLElement | null;
    if (cmp) { e.preventDefault(); compare.toggle(cmp.dataset.compare!); }
  });
  $('#compareClear')?.addEventListener('click', () => { compare.set([]); announce(L === 'tr' ? 'Karşılaştırma temizlendi' : 'Comparison cleared'); });
  $('#compareGo')?.addEventListener('click', (e) => { if (compare.list().length < 2) { e.preventDefault(); toast(tr('compare_need_two'), true); } });
  compare.paint();
  void favorites.load().then(renderGuestFavorites);
  if ($('#favList')) void renderGuestFavorites();
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
