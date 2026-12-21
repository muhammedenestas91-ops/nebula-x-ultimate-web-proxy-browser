// Yönetim paneli. Ayrı paket olarak yalnızca /yonetim sayfasında yüklenir.
// Tüm metinler textContent ile yazılır; innerHTML kullanılmaz.
import { boot, api, ApiFail, toast, announce, h, $ } from './core.ts';
import { FACT_FIELDS, FACT_LABELS, PAYMENT_CODES, EXCEPTION_LABELS, paymentLabel, formatFactValue, type FactField } from '../shared/facts.ts';
import { parseTlToKurus } from '../shared/money.ts';
import { formatDateTime } from '../shared/time.ts';
import { can, type Role } from '../shared/permissions.ts';

type Any = any;
const root = $('#adminRoot')!;
const role = (boot.user?.role ?? 'member') as Role;

const TABS: { id: string; label: string; perm: Parameters<typeof can>[1]; render: (el: HTMLElement) => Promise<void> }[] = [
  { id: 'genel', label: 'Genel bakış', perm: 'analytics.read', render: overview },
  { id: 'magazalar', label: 'Mağazalar', perm: 'store.edit', render: stores },
  { id: 'kategoriler', label: 'Kategoriler', perm: 'category.edit', render: categories },
  { id: 'kampanyalar', label: 'Kampanyalar', perm: 'deal.edit', render: deals },
  { id: 'yorumlar', label: 'Yorumlar', perm: 'review.moderate', render: reviews },
  { id: 'gelen', label: 'Gelen kutusu', perm: 'submission.handle', render: inbox },
  { id: 'kullanicilar', label: 'Kullanıcılar', perm: 'user.manage', render: users },
  { id: 'aktarim', label: 'İçe/dışa aktar', perm: 'catalog.export', render: transfer },
  { id: 'denetim', label: 'Denetim kaydı', perm: 'audit.read', render: auditLog },
];

const STATUS_TR: Record<string, string> = {
  draft: 'Taslak', review: 'İncelemede', scheduled: 'Zamanlandı', published: 'Yayında', paused: 'Durduruldu', expired: 'Süresi doldu', rejected: 'Reddedildi', archived: 'Arşivlendi',
  unverified: 'Doğrulanmadı', verified: 'Kontrol edildi', hidden: 'Gizlendi', new: 'Yeni', in_progress: 'İnceleniyor', resolved: 'Sonuçlandı', active: 'Etkin', suspended: 'Askıda',
};
const AVAIL_TR: Record<string, string> = { active: 'Geçerli', not_started: 'Başlamadı', expired: 'Bitti', needs_review: 'Kontrol tarihi geçti', unpublished: 'Yayında değil', store_inactive: 'Mağaza yayında değil', no_dates: 'Tarih yok' };

function badge(status: string) { return h('span', { class: `badge badge--${status}` }, STATUS_TR[status] ?? status); }
function fail(e: unknown) {
  if (e instanceof ApiFail) {
    const det = e.details ? ` (${typeof e.details === 'string' ? e.details : JSON.stringify(e.details)})` : '';
    toast(`${e.message}${det}`, true);
    if (e.status === 409) toast('Bu kayıt siz düzenlerken başka biri tarafından değiştirildi. Güncel hali yüklendi; değişikliğinizi yeniden uygulayın.', true);
  } else toast('Beklenmeyen hata', true);
}
function field(label: string, input: HTMLElement, hint?: string) {
  const id = input.id || `f-${Math.random().toString(36).slice(2, 9)}`;
  input.id = id;
  return h('div', { class: 'field' }, h('label', { for: id }, label), input, hint ? h('p', { class: 'muted small' }, hint) : null);
}
const inp = (name: string, value: string | number | null | undefined, attrs: Record<string, string | boolean> = {}) => h('input', { name, value: value == null ? '' : String(value), ...attrs });
const sel = (name: string, options: [string, string][], value: string | null | undefined) => {
  const s = h('select', { name });
  for (const [v, l] of options) { const o = h('option', { value: v }, l); if (v === (value ?? '')) o.selected = true; s.append(o); }
  return s;
};
const tbl = (head: string[], rows: HTMLElement[]) => h('div', { class: 'table-wrap' }, h('table', { class: 'admin-table' }, h('thead', {}, h('tr', {}, ...head.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', {}, ...rows)));
const td = (...c: (Node | string | null)[]) => h('td', {}, ...c);
const btn = (label: string, onClick: () => void, cls = 'btn btn--ghost btn--sm') => { const b = h('button', { type: 'button', class: cls }, label); b.addEventListener('click', onClick); return b; };
const dt = (iso: string | null) => (iso ? formatDateTime(iso, 'tr') : '—');
const tlOrNull = (v: FormDataEntryValue | null) => { const s = String(v ?? '').trim(); return s ? parseTlToKurus(s) : null; };

// ---------------- Kabuk ----------------
async function shell() {
  const allowed = TABS.filter((t) => can(role, t.perm));
  const nav = h('nav', { class: 'admin-tabs', 'aria-label': 'Yönetim bölümleri' });
  const main = h('section', { class: 'admin-main', tabindex: '-1', 'aria-live': 'polite' });
  const head = h('div', { class: 'admin-head' }, h('h1', {}, 'Yönetim paneli'), h('p', { class: 'muted' }, `${boot.user?.displayName ?? ''} · rol: ${role}${boot.demo ? ' · DEMO VERİSİ' : ''}`));
  root.replaceChildren(head, nav, main);
  const go = async () => {
    const id = location.hash.slice(1).split('/')[0] || allowed[0]?.id;
    const tab = allowed.find((t) => t.id === id) ?? allowed[0];
    nav.replaceChildren(...allowed.map((t) => h('a', { href: `#${t.id}`, class: 'tab', 'aria-current': t === tab ? 'page' : undefined }, t.label)));
    if (!tab) { main.replaceChildren(h('p', {}, 'Bu rol için açık bölüm yok.')); return; }
    main.replaceChildren(h('p', { class: 'muted' }, 'Yükleniyor…'));
    try { await tab.render(main); } catch (e) {
      if (e instanceof ApiFail && e.code === 'mfa_required') {
        main.replaceChildren(h('div', { class: 'panel' }, h('h2', {}, 'Çok faktörlü doğrulama gerekli'), h('p', {}, 'Yönetim işlemleri için hesabınızda doğrulama uygulamasını etkinleştirin, çıkış yapıp kodla yeniden giriş yapın.'), h('a', { class: 'btn btn--primary', href: '/hesap#prefs' }, 'Hesap ayarları')));
      } else { main.replaceChildren(h('p', { class: 'form-error' }, e instanceof ApiFail ? e.message : 'Yüklenemedi.')); }
    }
    document.title = `${tab.label} | Yönetim | VitrinTR`;
  };
  window.addEventListener('hashchange', () => { void go(); });
  await go();
}

// ---------------- Genel bakış ----------------
async function overview(el: HTMLElement) {
  const o = await api<Any>('GET', '/api/v1/admin/overview');
  const card = (title: string, value: number | string, href: string, warn = false) => h('a', { class: `stat${warn ? ' stat--warn' : ''}`, href }, h('span', { class: 'stat__v' }, String(value)), h('span', { class: 'stat__l' }, title));
  const f = o.funnel30d ?? {};
  el.replaceChildren(
    h('h2', {}, 'Bugün yapılacaklar'),
    h('div', { class: 'stats' },
      card('Yeniden kontrol gereken bilgi', o.facts.stale, '#magazalar/stale', o.facts.stale > 0),
      card('14 gün içinde kontrol', o.facts.dueIn14, '#magazalar'),
      card('Yayındaki mağazada doğrulanmamış alan', o.facts.unverifiedOnPublished, '#magazalar'),
      card('İnceleme bekleyen mağaza', o.stores.review, '#magazalar/review'),
      card('İnceleme bekleyen kampanya', o.deals.inReview, '#kampanyalar'),
      card('Olumsuz bildirim / kontrol tarihi geçen kampanya', o.deals.attention, '#kampanyalar/attention', o.deals.attention > 0),
      card('Açık gelen kutusu', o.inbox.open, '#gelen', o.inbox.open > 0),
      card('Şikâyet edilen yorum', o.reviews.reported, '#yorumlar', o.reviews.reported > 0)),
    dailyChart(o.daily7 ?? []),
    h('h2', {}, 'Son 30 gün (anonim olay sayaçları)'),
    h('p', { class: 'muted small' }, 'Kişisel veri tutulmaz; yalnızca günlük toplam sayılar. Yerel/test ortamındaki sayılar gerçek kullanım değildir.'),
    tbl(['Adım', 'Sayı'], [
      ['Arama', f.search], ['Sonuçsuz arama', o.noResultSearches30d], ['Mağaza görüntüleme', f.store_view], ['Karşılaştırmaya ekleme', f.compare_add],
      ['Karşılaştırma görüntüleme', f.compare_view], ['Kod kopyalama', f.code_copy], ['Mağazaya gidiş', f.outbound_store],
    ].map(([a, b]) => h('tr', {}, td(String(a)), td(String(b ?? 0))))),
  );
}

/** Son 7 gün: yalnızca gerçek olay sayaçları. Hiç kayıt yoksa grafik yerine bunu söyler. */
function dailyChart(days: { day: string; storeViews: number; outbound: number }[]): HTMLElement {
  const panel = h('section', { class: 'panel chart', 'aria-labelledby': 'chartTitle' }, h('h2', { id: 'chartTitle', class: 'h3' }, 'Son 7 gün: mağaza görüntüleme ve mağazaya gidiş'));
  const max = Math.max(0, ...days.flatMap((d) => [d.storeViews, d.outbound]));
  if (!max) { panel.append(h('p', { class: 'muted' }, 'Son 7 günde kayıtlı olay yok.')); return panel; }
  const NS = 'http://www.w3.org/2000/svg';
  const W = 640, H = 240, L0 = 44, R = 16, T = 12, B = 30;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 50000, 100000].find((x) => max / x <= 5) ?? Math.ceil(max / 5);
  const top = Math.ceil(max / step) * step;
  const x = (i: number) => L0 + (i * (W - L0 - R)) / Math.max(1, days.length - 1);
  const y = (v: number) => T + (1 - v / top) * (H - T - B);
  const el = (tag: string, attrs: Record<string, string | number>, text?: string) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); if (text != null) n.textContent = text; return n; };
  const label = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('tr-TR', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Günlük sayılar aşağıdaki tabloda da yer alır' });
  for (let v = 0; v <= top; v += step) { svg.append(el('line', { x1: L0, x2: W - R, y1: y(v), y2: y(v), class: 'chart__grid' }), el('text', { x: L0 - 8, y: y(v) + 4, 'text-anchor': 'end', class: 'chart__tick' }, String(v))); }
  days.forEach((d, i) => svg.append(el('text', { x: x(i), y: H - 8, 'text-anchor': i === 0 ? 'start' : i === days.length - 1 ? 'end' : 'middle', class: 'chart__tick' }, label(d.day))));
  for (const [key, cls] of [['storeViews', 'a'], ['outbound', 'b']] as const) {
    svg.append(el('polyline', { points: days.map((d, i) => `${x(i)},${y(d[key])}`).join(' '), class: `chart__line chart__line--${cls}` }));
    days.forEach((d, i) => { const c = el('circle', { cx: x(i), cy: y(d[key]), r: 4, class: `chart__dot chart__dot--${cls}` }); c.append(el('title', {}, `${label(d.day)}: ${d[key]}`)); svg.append(c); });
  }
  panel.append(svg as unknown as HTMLElement, h('p', { class: 'chart__legend' }, h('span', { class: 'key key--a' }, 'Mağaza görüntüleme'), h('span', { class: 'key key--b' }, 'Mağazaya gidiş')),
    h('details', {}, h('summary', {}, 'Tablo olarak göster'), tbl(['Gün', 'Görüntüleme', 'Mağazaya gidiş'], days.map((d) => h('tr', {}, td(label(d.day)), td(String(d.storeViews)), td(String(d.outbound)))))));
  return panel;
}

// ---------------- Mağazalar ----------------
async function stores(el: HTMLElement) {
  const [, sub] = location.hash.slice(1).split('/');
  if (sub && !['stale', 'review', 'new'].includes(sub)) return storeDetail(el, sub);
  if (sub === 'new') return storeForm(el, null);
  const q = new URLSearchParams();
  if (sub === 'stale') q.set('queue', 'stale');
  if (sub === 'review') q.set('status', 'review');
  const { items } = await api<{ items: Any[] }>('GET', `/api/v1/admin/stores?${q}`);
  const search = inp('q', '', { type: 'search', placeholder: 'Ada göre süz' }) as HTMLInputElement;
  const body = h('tbody');
  const paint = () => {
    const s = search.value.toLocaleLowerCase('tr-TR');
    body.replaceChildren(...items.filter((x) => !s || x.name.toLocaleLowerCase('tr-TR').includes(s) || x.id.includes(s)).map((x) => h('tr', {},
      td(h('a', { href: `#magazalar/${x.id}` }, x.name), x.isDemo ? h('span', { class: 'badge' }, 'demo') : null), td(x.domain), td(badge(x.status)),
      td(`${x.facts.verified} doğrulandı · ${x.facts.unverified} doğrulanmadı · ${x.facts.stale} eskidi`), td(dt(x.updatedAt)))));
  };
  search.addEventListener('input', paint);
  paint();
  el.replaceChildren(
    h('div', { class: 'row' }, h('h2', {}, sub === 'stale' ? 'Yeniden kontrol kuyruğu' : sub === 'review' ? 'İnceleme bekleyenler' : 'Mağazalar'),
      can(role, 'store.edit') ? h('a', { class: 'btn btn--primary btn--sm', href: '#magazalar/new' }, 'Yeni mağaza') : null),
    h('p', {}, h('a', { href: '#magazalar' }, 'Tümü'), ' · ', h('a', { href: '#magazalar/review' }, 'İnceleme bekleyen'), ' · ', h('a', { href: '#magazalar/stale' }, 'Eskimiş bilgi')),
    field('Süz', search),
    h('div', { class: 'table-wrap' }, h('table', { class: 'admin-table' }, h('thead', {}, h('tr', {}, ...['Mağaza', 'Alan adı', 'Durum', 'Bilgi durumu', 'Güncelleme'].map((x) => h('th', { scope: 'col' }, x)))), body)),
  );
}

async function storeForm(el: HTMLElement, s: Any | null) {
  const cats = (await api<{ items: Any[] }>('GET', '/api/v1/admin/categories')).items;
  const f = h('form', { class: 'stack admin-form' });
  const catBoxes = h('fieldset', {}, h('legend', {}, 'Kategoriler (1–5)'), ...cats.map((c) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'cat', value: c.id, checked: !!s?.categories.includes(c.id) }), ` ${c.nameTr}`)));
  f.append(
    s ? h('p', { class: 'muted' }, `Kimlik: ${s.id} · sürüm ${s.version}`) : field('Kimlik (kısa ad, ör. ornek-magaza)', inp('id', '', { pattern: '[a-z0-9][a-z0-9-]{1,79}', required: true })),
    field('Ad', inp('name', s?.name, { required: true, maxlength: '80' })),
    field('Resmî adres (https)', inp('url', s?.url, { type: 'url', required: true }), 'Adres değişirse resmî adres bilgisi yeniden doğrulanmalıdır.'),
    field('Site içi arama şablonu', inp('searchTemplate', s?.searchTemplate), 'Tam olarak bir {q} içermeli ve aynı alan adında olmalı. Ör. https://www.ornek.com/ara?q={q}'),
    field('Marka rengi', inp('brandColor', s?.brandColor, { pattern: '#[0-9a-fA-F]{6}' })),
    field('Açıklama (TR)', h('textarea', { name: 'descTr', maxlength: '500', rows: '3' }, s?.descTr ?? '')),
    field('Açıklama (EN)', h('textarea', { name: 'descEn', maxlength: '500', rows: '3' }, s?.descEn ?? '')),
    field('Etiketler (virgülle)', inp('tags', (s?.tags ?? []).join(', '))),
    catBoxes,
    field('Öne çıkarma', sel('featured', [['none', 'Yok'], ['editor_pick', 'Editör seçimi'], ['sponsored', 'Sponsorlu (kullanıcıya etiketle gösterilir)']], s?.featured)),
    h('button', { type: 'submit', class: 'btn btn--primary' }, s ? 'Kaydet' : 'Oluştur (taslak)'),
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    const fd = new FormData(f);
    const body = {
      ...(s ? { version: s.version } : { id: String(fd.get('id')) }),
      name: String(fd.get('name')), url: String(fd.get('url')), searchTemplate: String(fd.get('searchTemplate') || '') || null, brandColor: String(fd.get('brandColor') || '') || null,
      descTr: String(fd.get('descTr') ?? ''), descEn: String(fd.get('descEn') ?? ''), tags: String(fd.get('tags') ?? '').split(',').map((x) => x.trim()).filter(Boolean),
      categories: fd.getAll('cat').map(String), featured: String(fd.get('featured')),
    };
    try {
      const r = await api<Any>(s ? 'PUT' : 'POST', `/api/v1/admin/stores${s ? `/${s.id}` : ''}`, body);
      toast('Kaydedildi');
      location.hash = `#magazalar/${r.id ?? s?.id ?? String(fd.get('id'))}`;
      if (s) void storeDetail(el, s.id);
    } catch (ex) { fail(ex); if (ex instanceof ApiFail && ex.status === 409 && s) void storeDetail(el, s.id); }
  });
  el.replaceChildren(h('p', {}, h('a', { href: '#magazalar' }, '← Mağazalar')), h('h2', {}, s ? `${s.name} — düzenle` : 'Yeni mağaza'), f);
}

async function storeDetail(el: HTMLElement, id: string) {
  const d = await api<Any>('GET', `/api/v1/admin/stores/${encodeURIComponent(id)}`);
  const s = d.store;
  const statusRow = h('div', { class: 'row wrap' });
  const transitions: [string, string][] = [['review', 'İncelemeye gönder'], ['published', 'Yayınla'], ['paused', 'Durdur'], ['archived', 'Arşivle'], ['draft', 'Taslağa al']];
  for (const [st, label] of transitions) {
    if (st === s.status) continue;
    if (['published', 'paused', 'archived'].includes(st) && !can(role, 'store.publish')) continue;
    statusRow.append(btn(label, async () => {
      if (st === 'archived' && !confirm('Mağaza arşivlenecek ve sayfası 410 döndürecek. Emin misiniz?')) return;
      try { await api('POST', `/api/v1/admin/stores/${s.id}/status`, { status: st, version: s.version }); toast(`Durum: ${STATUS_TR[st]}`); void storeDetail(el, id); } catch (ex) { fail(ex); }
    }));
  }
  const factsWrap = h('div', { class: 'facts-admin' });
  for (const fieldName of FACT_FIELDS) {
    const cur = d.facts.find((x: Any) => x.field === fieldName) ?? null;
    factsWrap.append(factEditor(s, fieldName, cur, () => void storeDetail(el, id)));
  }
  const rev = tbl(['Sürüm', 'Not', 'Tarih', ''], d.revisions.map((r: Any) => h('tr', {}, td(String(r.version)), td(r.note ?? ''), td(dt(r.created_at)),
    td(r.version !== s.version && can(role, 'store.publish') ? btn('Bu sürüme dön', async () => {
      if (!confirm(`Mağaza ${r.version}. sürüme geri alınacak (yeni bir sürüm olarak). Devam edilsin mi?`)) return;
      try { await api('POST', `/api/v1/admin/stores/${s.id}/rollback`, { toVersion: r.version, version: s.version }); toast('Geri alındı'); void storeDetail(el, id); } catch (ex) { fail(ex); }
    }) : null))));
  const editBtn = btn('Temel bilgileri düzenle', () => void storeForm(el, s), 'btn btn--secondary btn--sm');
  const preview = h('a', { class: 'btn btn--ghost btn--sm', href: `/magaza/${s.id}`, target: '_blank', rel: 'noopener' }, s.status === 'published' ? 'Canlı sayfayı aç' : 'Sayfa (yayında değil: 404)');
  el.replaceChildren(
    h('p', {}, h('a', { href: '#magazalar' }, '← Mağazalar')),
    h('div', { class: 'row wrap' }, h('h2', {}, s.name), badge(s.status), s.isDemo ? h('span', { class: 'badge' }, 'demo') : null),
    h('p', { class: 'muted' }, `${s.url} · sürüm ${s.version} · kategoriler: ${s.categories.join(', ') || '—'}`),
    h('div', { class: 'row wrap' }, editBtn, preview), statusRow,
    h('p', { class: 'muted small' }, 'Yayın için: doğrulanmış ve süresi geçmemiş resmî adres + en az bir kategori. Doğrulanmamış alanlar kullanıcıya "Bilinmiyor" olarak görünür.'),
    h('h3', {}, 'Alan bazlı bilgiler'), factsWrap,
    h('h3', {}, 'Kampanyalar'), tbl(['Başlık', 'Tür', 'Durum', 'Bitiş'], d.deals.map((x: Any) => h('tr', {}, td(h('a', { href: `#kampanyalar/${x.id}` }, x.title_tr)), td(x.kind), td(badge(x.status)), td(dt(x.ends_at))))),
    h('p', {}, h('a', { class: 'btn btn--ghost btn--sm', href: `#kampanyalar/new?store=${s.id}` }, 'Bu mağazaya kampanya ekle')),
    h('h3', {}, 'Sürüm geçmişi'), rev,
    h('h3', {}, 'Bilgi geçmişi'), tbl(['Alan', 'Değer', 'Durum', 'Kontrol', 'Kayıt'], d.history.map((x: Any) => h('tr', {}, td(FACT_LABELS[x.field as FactField]?.tr ?? x.field), td(x.value ? formatFactValue(x.field, x.value, 'tr') : (x.rawText ?? '—')), td(badge(x.status)), td(dt(x.checkedAt)), td(dt(x.createdAt))))),
  );
}

function factEditor(s: Any, fieldName: FactField, cur: Any | null, done: () => void): HTMLElement {
  const v = cur?.value ?? null;
  const f = h('form', { class: 'fact-form stack' });
  const state = cur ? `${STATUS_TR[cur.status] ?? cur.status}${cur.checkedAt ? ` · kontrol ${dt(cur.checkedAt)}` : ''}${cur.recheckDue ? ` · yeniden kontrol ${dt(cur.recheckDue)}` : ''}` : 'Kayıt yok (Bilinmiyor)';
  const shown = v ? formatFactValue(fieldName, v, 'tr') : '—';
  f.append(h('h4', {}, FACT_LABELS[fieldName].tr), h('p', { class: 'muted small' }, `Şu an: ${shown} — ${state}`));
  if (cur?.rawText) f.append(h('p', { class: 'raw' }, h('strong', {}, 'Eski kayıttaki serbest metin (doğrulanmamış): '), cur.rawText));
  const valueBox = h('div', { class: 'stack' });
  switch (fieldName) {
    case 'official_url': valueBox.append(field('Adres', inp('url', v?.url ?? s.url, { type: 'url' }))); break;
    case 'shipping': {
      const mode = sel('mode', [['', '— seçin —'], ['free_always', 'Koşulsuz ücretsiz'], ['free_over', 'Eşik üstü ücretsiz'], ['paid', 'Ücretli'], ['varies', 'Satıcıya göre değişir']], v?.mode);
      valueBox.append(field('Kargo türü', mode), field('Ücretsiz kargo eşiği (TL)', inp('threshold', v?.thresholdKurus != null ? String(v.thresholdKurus / 100) : '', { inputmode: 'decimal' })),
        field('Eşik hesaplaması', sel('basis', [['unknown', 'Bilinmiyor'], ['before_discount', 'İndirim öncesi tutar'], ['after_discount', 'İndirim sonrası tutar']], v?.basis)),
        field('Kargo ücreti (TL, ücretli ise)', inp('fee', v?.feeKurus != null ? String(v.feeKurus / 100) : '', { inputmode: 'decimal' })));
      break;
    }
    case 'delivery': valueBox.append(field('En az gün', inp('minDays', v?.minDays, { type: 'number', min: '0', max: '120' })), field('En çok gün', inp('maxDays', v?.maxDays, { type: 'number', min: '0', max: '120' })),
      field('Gün türü', sel('unit', [['business', 'İş günü'], ['calendar', 'Takvim günü']], v?.unit)), h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'sameDay', checked: !!v?.sameDay }), ' Aynı gün teslimat seçeneği var')); break;
    case 'returns': valueBox.append(field('İade süresi (gün)', inp('days', v?.days, { type: 'number', min: '0', max: '365' })), field('Gün türü', sel('unit', [['calendar', 'Takvim günü'], ['business', 'İş günü']], v?.unit))); break;
    case 'installments': valueBox.append(field('En fazla taksit', inp('maxCount', v?.maxCount, { type: 'number', min: '1', max: '36' }))); break;
    case 'payment_methods': valueBox.append(h('fieldset', {}, h('legend', {}, 'Ödeme yöntemleri'), ...PAYMENT_CODES.map((c) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'codes', value: c, checked: !!v?.codes?.includes(c) }), ` ${paymentLabel(c, 'tr')}`)))); break;
  }
  const exText = (cur?.exceptions ?? []).map((x: Any) => `${x.type}: ${x.tr}`).join('\n');
  f.append(valueBox,
    field('İstisnalar (her satır "tür: açıklama"; tür: ' + Object.keys(EXCEPTION_LABELS).join(', ') + ')', h('textarea', { name: 'exceptions', rows: '2' }, exText)),
    field('Kaynak adresi (https)', inp('sourceUrl', cur?.sourceUrl, { type: 'url' }), 'Doğrulama için zorunlu: bilginin okunduğu resmî sayfa.'),
    field('Kaynak notu', inp('sourceNote', cur?.sourceNote, { maxlength: '500' })),
    field('Yeniden kontrol (gün sonra)', inp('recheckDays', '90', { type: 'number', min: '1', max: '365' })),
    h('div', { class: 'row wrap' },
      h('button', { type: 'submit', name: 'act', value: 'verified', class: 'btn btn--primary btn--sm' }, 'Kontrol ettim, doğrula'),
      h('button', { type: 'submit', name: 'act', value: 'unverified', class: 'btn btn--ghost btn--sm' }, 'Doğrulanmamış olarak kaydet'),
      h('button', { type: 'submit', name: 'act', value: 'unknown', class: 'btn btn--ghost btn--sm' }, 'Bilinmiyor yap')));
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const act = ((e as SubmitEvent).submitter as HTMLButtonElement | null)?.value ?? 'unverified';
    const fd = new FormData(f);
    const num = (k: string) => { const x = String(fd.get(k) ?? '').trim(); return x === '' ? null : Number(x); };
    let value: Any = null;
    if (act !== 'unknown') {
      switch (fieldName) {
        case 'official_url': value = { url: String(fd.get('url')) }; break;
        case 'shipping': {
          const m = String(fd.get('mode'));
          value = m === 'free_over' ? { mode: m, thresholdKurus: tlOrNull(fd.get('threshold')), basis: String(fd.get('basis')) } : m === 'paid' ? { mode: m, feeKurus: tlOrNull(fd.get('fee')) } : m ? { mode: m } : null;
          break;
        }
        case 'delivery': value = num('minDays') == null || num('maxDays') == null ? null : { minDays: num('minDays'), maxDays: num('maxDays'), unit: String(fd.get('unit')), sameDay: fd.get('sameDay') === 'on' }; break;
        case 'returns': value = num('days') == null ? null : { days: num('days'), unit: String(fd.get('unit')) }; break;
        case 'installments': value = num('maxCount') == null ? null : { maxCount: num('maxCount') }; break;
        case 'payment_methods': { const codes = fd.getAll('codes').map(String); value = codes.length ? { codes } : null; break; }
      }
    }
    const exceptions = String(fd.get('exceptions') ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const m = l.match(/^([a-z_]+)\s*:\s*(.+)$/);
      return m && m[1] in EXCEPTION_LABELS ? { type: m[1], tr: m[2], en: '' } : { type: 'other', tr: l, en: '' };
    });
    if (act === 'verified' && !value) { toast('Doğrulamak için değeri yapılandırılmış alanlara girin.', true); return; }
    try {
      await api('PUT', `/api/v1/admin/stores/${s.id}/facts`, {
        field: fieldName, value, status: act === 'verified' ? 'verified' : 'unverified',
        sourceUrl: String(fd.get('sourceUrl') || '') || null, sourceNote: String(fd.get('sourceNote') || '') || null, exceptions, recheckDays: num('recheckDays') ?? 90,
      });
      toast(`${FACT_LABELS[fieldName].tr}: kaydedildi`);
      done();
    } catch (ex) { fail(ex); }
  });
  return h('details', { class: `fact-admin fact-admin--${cur?.status ?? 'none'}`, open: !cur || cur.status !== 'verified' ? true : undefined }, h('summary', {}, `${FACT_LABELS[fieldName].tr}: ${shown}`, ' ', badge(cur?.status ?? 'unknown')), f);
}

// ---------------- Kategoriler ----------------
async function categories(el: HTMLElement) {
  const { items } = await api<{ items: Any[] }>('GET', '/api/v1/admin/categories');
  const rowFor = (c: Any | null) => {
    const f = h('form', { class: 'row wrap cat-form' },
      c ? h('span', { class: 'muted' }, c.id) : inp('id', '', { placeholder: 'kimlik', pattern: '[a-z0-9][a-z0-9-]{1,79}', required: true, 'aria-label': 'Kimlik' }),
      inp('nameTr', c?.nameTr, { required: true, 'aria-label': 'Ad (TR)', placeholder: 'Ad (TR)' }), inp('nameEn', c?.nameEn, { required: true, 'aria-label': 'Ad (EN)', placeholder: 'Ad (EN)' }),
      inp('keywords', c?.keywords, { 'aria-label': 'Anahtar kelimeler', placeholder: 'anahtar kelimeler' }), inp('sort', c?.sort ?? 0, { type: 'number', 'aria-label': 'Sıra', class: 'w-num' }),
      sel('status', [['published', 'Yayında'], ['hidden', 'Gizli']], c?.status), h('button', { type: 'submit', class: 'btn btn--primary btn--sm' }, c ? 'Kaydet' : 'Ekle'),
      c ? h('span', { class: 'muted small' }, `${c.storeCount ?? 0} mağaza`) : null);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!f.reportValidity()) return;
      const fd = new FormData(f);
      const body = { ...(c ? { version: c.version } : { id: String(fd.get('id')) }), nameTr: String(fd.get('nameTr')), nameEn: String(fd.get('nameEn')), keywords: String(fd.get('keywords') ?? ''), sort: Number(fd.get('sort') || 0), status: String(fd.get('status')) };
      try { await api(c ? 'PUT' : 'POST', `/api/v1/admin/categories${c ? `/${c.id}` : ''}`, body); toast('Kaydedildi'); void categories(el); } catch (ex) { fail(ex); }
    });
    return f;
  };
  el.replaceChildren(h('h2', {}, 'Kategoriler'), h('p', { class: 'muted small' }, 'Mağazası olan kategori gizlenirse mağazalar diğer kategorilerinde görünmeye devam eder.'), ...items.map(rowFor), h('h3', {}, 'Yeni kategori'), rowFor(null));
}

// ---------------- Kampanyalar ----------------
async function deals(el: HTMLElement) {
  const [, subRaw] = location.hash.slice(1).split('/');
  const [sub, qs] = (subRaw ?? '').split('?');
  if (sub === 'new') return dealForm(el, null, new URLSearchParams(qs).get('store'));
  if (sub && sub !== 'attention') { const d = await api<Any>('GET', `/api/v1/admin/deals/${encodeURIComponent(sub)}`); return dealForm(el, d, null); }
  const { items } = await api<{ items: Any[] }>('GET', `/api/v1/admin/deals${sub === 'attention' ? '?queue=attention' : ''}`);
  el.replaceChildren(
    h('div', { class: 'row' }, h('h2', {}, sub === 'attention' ? 'İlgi gereken kampanyalar' : 'Kampanyalar'), h('a', { class: 'btn btn--primary btn--sm', href: '#kampanyalar/new' }, 'Yeni kampanya')),
    h('p', {}, h('a', { href: '#kampanyalar' }, 'Tümü'), ' · ', h('a', { href: '#kampanyalar/attention' }, 'Olumsuz bildirim / kontrol tarihi geçen')),
    tbl(['Başlık', 'Mağaza', 'Tür', 'Durum', 'Kullanıcıya', 'Son gün', 'Bildirim'], items.map((d) => h('tr', { class: d.feedback.attention ? 'is-warn' : '' },
      td(h('a', { href: `#kampanyalar/${d.id}` }, d.titleTr), d.isDemo ? h('span', { class: 'badge' }, 'demo') : null), td(d.storeName), td(d.kind), td(badge(d.status)),
      td(AVAIL_TR[d.availability] ?? d.availability), td(d.openEnded ? `açık uçlu (kontrol ${d.reviewDate ?? '—'})` : d.lastDay ?? '—'), td(`${d.feedback.worked} çalıştı / ${d.feedback.failed} çalışmadı`)))),
  );
}

async function dealForm(el: HTMLElement, d: Any | null, storeId: string | null) {
  const storesList = (await api<{ items: Any[] }>('GET', '/api/v1/admin/stores')).items;
  const c = d?.conditions ?? {};
  const tri = (name: string, val: boolean | null | undefined, label: string) => field(label, sel(name, [['', 'Bilinmiyor'], ['1', 'Evet'], ['0', 'Hayır']], val == null ? '' : val ? '1' : '0'));
  const discVal = d?.discountType === 'percent' && d.discountValue != null ? String(d.discountValue / 100) : d?.discountType === 'fixed' && d.discountValue != null ? String(d.discountValue / 100) : '';
  const f = h('form', { class: 'stack admin-form' },
    field('Mağaza', sel('storeId', storesList.map((s) => [s.id, `${s.name} (${STATUS_TR[s.status]})`] as [string, string]), d?.storeId ?? storeId)),
    field('Tür', sel('kind', [['code', 'Kupon kodu'], ['auto_cart', 'Sepette otomatik'], ['free_shipping', 'Ücretsiz kargo'], ['general', 'Genel kampanya']], d?.kind)),
    field('Kod (yalnız kupon kodu türünde; harf büyüklüğü korunur)', inp('code', d?.code, { maxlength: '64', autocapitalize: 'off', spellcheck: 'false' })),
    field('Başlık (TR)', inp('titleTr', d?.titleTr, { required: true, minlength: '3', maxlength: '140' })),
    field('Başlık (EN)', inp('titleEn', d?.titleEn, { maxlength: '140' })),
    field('Koşullar (TR)', h('textarea', { name: 'termsTr', rows: '3', maxlength: '2000' }, d?.termsTr ?? '')),
    field('Koşullar (EN)', h('textarea', { name: 'termsEn', rows: '3', maxlength: '2000' }, d?.termsEn ?? '')),
    field('İndirim türü', sel('discountType', [['percent', 'Yüzde'], ['fixed', 'Sabit tutar (TL)'], ['free_shipping', 'Ücretsiz kargo'], ['other', 'Diğer/bilinmiyor']], d?.discountType)),
    field('İndirim değeri (yüzde veya TL)', inp('discountValue', discVal, { inputmode: 'decimal' })),
    field('Alt limit (TL)', inp('minCart', d?.minCartKurus != null ? String(d.minCartKurus / 100) : '', { inputmode: 'decimal' })),
    field('En fazla indirim (TL)', inp('maxDiscount', d?.maxDiscountKurus != null ? String(d.maxDiscountKurus / 100) : '', { inputmode: 'decimal' })),
    field('Başlangıç günü (İstanbul)', inp('startDate', d?.startDate, { type: 'date' })),
    field('Son gün (bu gün dahil, İstanbul)', inp('lastDay', d?.lastDay, { type: 'date' })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'openEnded', checked: !!d?.openEnded }), ' Bitiş tarihi açıklanmadı (kontrol tarihi zorunlu)'),
    field('Kontrol tarihi', inp('reviewDate', d?.reviewDate, { type: 'date' })),
    field('Kaynak adresi (https)', inp('sourceUrl', d?.sourceUrl, { type: 'url' })),
    field('Hedef adres (boşsa mağaza adresi; yalnız mağaza alan adı veya onaylı iş ortağı)', inp('targetUrl', d?.targetUrl, { type: 'url' })),
    field('Doğrulama yöntemi', inp('verificationMethod', d?.verificationMethod, { maxlength: '300', placeholder: 'ör. Mağaza kampanya sayfası okundu; kod sepette denendi' })),
    h('fieldset', {}, h('legend', {}, 'Koşul ayrıntıları'),
      tri('newMembersOnly', c.newMembersOnly, 'Yalnız yeni üyeler'), tri('appOnly', c.appOnly, 'Yalnız uygulamada'), tri('stackable', c.stackable, 'Diğer kampanyalarla birleşir'),
      field('Banka/kart koşulu', inp('bank', c.bank)), field('Marka/kategori kısıtı', inp('brandsOrCategories', c.brandsOrCategories)),
      field('Satıcı kapsamı', sel('sellerScope', [['', 'Bilinmiyor'], ['store_only', 'Yalnız mağazanın kendi satışları'], ['all_sellers', 'Tüm satıcılar'], ['some_sellers', 'Bazı satıcılar']], c.sellerScope))),
    h('button', { type: 'submit', class: 'btn btn--primary' }, d ? 'Kaydet' : 'Taslak olarak oluştur'),
  );
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!f.reportValidity()) return;
    const fd = new FormData(f);
    const s = (k: string) => { const v = String(fd.get(k) ?? '').trim(); return v || null; };
    const t3 = (k: string) => (s(k) == null ? null : s(k) === '1');
    const dt2 = s('discountType')!;
    const dv = s('discountValue');
    const body = {
      ...(d ? { version: d.version } : {}),
      storeId: s('storeId'), kind: s('kind'), code: s('kind') === 'code' ? s('code') : null, titleTr: s('titleTr'), titleEn: s('titleEn') ?? '', termsTr: s('termsTr') ?? '', termsEn: s('termsEn') ?? '',
      discountType: dt2, discountValue: dv == null ? null : dt2 === 'percent' ? Math.round(Number(dv.replace(',', '.')) * 100) : dt2 === 'fixed' ? parseTlToKurus(dv) : null,
      minCartKurus: tlOrNull(fd.get('minCart')), maxDiscountKurus: tlOrNull(fd.get('maxDiscount')),
      startDate: s('startDate'), lastDay: fd.get('openEnded') === 'on' ? null : s('lastDay'), openEnded: fd.get('openEnded') === 'on', reviewDate: s('reviewDate'),
      sourceUrl: s('sourceUrl'), targetUrl: s('targetUrl'), verificationMethod: s('verificationMethod'),
      conditions: { newMembersOnly: t3('newMembersOnly'), appOnly: t3('appOnly'), stackable: t3('stackable'), bank: s('bank'), brandsOrCategories: s('brandsOrCategories'), sellerScope: s('sellerScope') },
    };
    try {
      const r = await api<Any>(d ? 'PUT' : 'POST', `/api/v1/admin/deals${d ? `/${d.id}` : ''}`, body);
      toast(d?.status === 'published' ? 'Kaydedildi. Yayındaki kampanya değiştiği için yeniden incelemeye alındı.' : 'Kaydedildi');
      location.hash = `#kampanyalar/${r.id ?? d?.id}`;
      if (d) void deals(el);
    } catch (ex) { fail(ex); }
  });
  const head: (Node | null)[] = [h('p', {}, h('a', { href: '#kampanyalar' }, '← Kampanyalar')), h('h2', {}, d ? d.titleTr : 'Yeni kampanya')];
  if (d) {
    const tr = h('div', { class: 'row wrap' }, badge(d.status), h('span', { class: 'muted' }, `Kullanıcıya: ${AVAIL_TR[d.availability] ?? d.availability} · sürüm ${d.version} · son kontrol ${dt(d.lastCheckedAt)} · ${d.feedback.worked}/${d.feedback.failed} bildirim`));
    const labels: Record<string, string> = { review: 'İncelemeye gönder', published: 'Yayınla', paused: 'Durdur', expired: 'Bitti olarak işaretle', rejected: 'Reddet', draft: 'Taslağa al', scheduled: 'Zamanla' };
    for (const st of d.allowedTransitions as string[]) {
      if (['published', 'scheduled', 'paused', 'expired', 'rejected'].includes(st) && !can(role, 'deal.publish')) continue;
      tr.append(btn(labels[st] ?? st, async () => {
        try { const r = await api<Any>('POST', `/api/v1/admin/deals/${d.id}/status`, { status: st, version: d.version }); toast(`Durum: ${STATUS_TR[r.status] ?? r.status}`); void deals(el); } catch (ex) { fail(ex); }
      }));
    }
    head.push(tr, h('p', { class: 'muted small' }, 'Yayın için: yayındaki mağaza, kaynak adresi, doğrulama yöntemi ve son gün (ya da açık uçluysa kontrol tarihi). Başlangıcı gelecekteyse "Zamanlandı" olur.'));
    if (d.slug) head.push(h('p', {}, h('a', { href: `/firsat/${d.slug}`, target: '_blank', rel: 'noopener' }, 'Önizleme (yalnız geçerliyse açılır)')));
  }
  el.replaceChildren(...(head.filter(Boolean) as Node[]), f);
}

// ---------------- Yorumlar ----------------
async function reviews(el: HTMLElement) {
  const { items } = await api<{ items: Any[] }>('GET', '/api/v1/admin/reviews');
  el.replaceChildren(h('h2', {}, 'Yorumlar'), h('p', { class: 'muted small' }, 'Şikâyet edilenler üstte. Gizleme gerekçesi zorunludur ve yazarın itiraz hakkı vardır.'),
    tbl(['Mağaza', 'Puan', 'Yorum', 'Yazar', 'Durum', 'Şikâyet', ''], items.map((r) => h('tr', { class: r.openReports ? 'is-warn' : '' },
      td(r.storeId), td(`${r.rating}/5`), td(r.body), td(r.author), td(badge(r.status), r.reason ? h('div', { class: 'muted small' }, r.reason) : null), td(String(r.openReports)),
      td(r.status === 'published'
        ? btn('Gizle', async () => { const reason = prompt('Gizleme gerekçesi (kullanıcıya gösterilir):'); if (!reason) return; try { await api('POST', `/api/v1/admin/reviews/${r.id}/moderate`, { status: 'hidden', reason }); void reviews(el); } catch (ex) { fail(ex); } })
        : btn('Yeniden yayınla', async () => { try { await api('POST', `/api/v1/admin/reviews/${r.id}/moderate`, { status: 'published', reason: '' }); void reviews(el); } catch (ex) { fail(ex); } }))))));
}

// ---------------- Gelen kutusu ----------------
async function inbox(el: HTMLElement) {
  const { items } = await api<{ items: Any[] }>('GET', '/api/v1/admin/submissions');
  const KIND: Record<string, string> = { contact: 'İletişim', store_suggestion: 'Mağaza önerisi', wrong_info: 'Yanlış bilgi', review_report: 'Yorum şikâyeti', appeal: 'İtiraz' };
  el.replaceChildren(h('h2', {}, 'Gelen kutusu'), h('p', { class: 'muted small' }, 'Yanıt e-postası yalnızca kullanıcı verdiyse görünür. Gerçek e-posta gönderimi kapalıdır; yanıt gerekiyorsa kendi e-posta istemcinizi kullanın.'),
    ...items.map((s) => {
      const note = h('textarea', { rows: '2', 'aria-label': 'Çözüm notu' }, s.resolutionNote ?? '') as HTMLTextAreaElement;
      const set = (st: string) => async () => { try { await api('POST', `/api/v1/admin/submissions/${s.id}`, { status: st, note: note.value }); toast('Güncellendi'); void inbox(el); } catch (ex) { fail(ex); } };
      return h('article', { class: `panel inbox-item${s.status === 'new' ? ' is-new' : ''}` },
        h('div', { class: 'row wrap' }, h('strong', {}, s.trackingNo), badge(s.status), h('span', {}, KIND[s.kind] ?? s.kind), h('span', { class: 'muted' }, dt(s.createdAt)), s.isDemo ? h('span', { class: 'badge' }, 'demo') : null),
        h('p', {}, s.body),
        s.storeId ? h('p', { class: 'muted small' }, `Mağaza: ${s.storeId}`) : null, s.dealId ? h('p', { class: 'muted small' }, `Kampanya: ${s.dealId}`) : null,
        s.suggestedUrl ? h('p', { class: 'muted small' }, `Önerilen adres: ${s.suggestedUrl}`) : null, s.replyEmail ? h('p', { class: 'muted small' }, `Yanıt adresi: ${s.replyEmail}`) : null,
        note, h('div', { class: 'row wrap' }, btn('İnceleniyor', set('in_progress')), btn('Sonuçlandı', set('resolved'), 'btn btn--primary btn--sm'), btn('Reddet', set('rejected'))));
    }));
  if (!items.length) el.append(h('p', {}, 'Kayıt yok.'));
}

// ---------------- Kullanıcılar ----------------
async function users(el: HTMLElement) {
  const { items } = await api<{ items: Any[] }>('GET', '/api/v1/admin/users');
  el.replaceChildren(h('h2', {}, 'Kullanıcılar ve roller'), h('p', { class: 'muted small' }, 'Rol değişikliği kullanıcının tüm oturumlarını kapatır. Personel rolleri çok faktörlü doğrulama gerektirir.'),
    tbl(['Ad', 'E-posta', 'Doğrulandı', 'MFA', 'Rol', 'Durum', ''], items.map((u) => {
      const r = sel('role', [['member', 'Üye'], ['editor', 'Editör'], ['moderator', 'Moderatör'], ['admin', 'Yönetici']], u.role);
      const st = sel('status', [['active', 'Etkin'], ['suspended', 'Askıda']], u.status);
      r.setAttribute('aria-label', `${u.displayName} rolü`); st.setAttribute('aria-label', `${u.displayName} durumu`);
      return h('tr', {}, td(u.displayName), td(u.email), td(u.emailVerified ? 'Evet' : 'Hayır'), td(u.mfaEnabled ? 'Açık' : 'Kapalı'), td(r), td(st),
        td(btn('Uygula', async () => { try { await api('POST', `/api/v1/admin/users/${u.id}`, { role: (r as HTMLSelectElement).value, status: (st as HTMLSelectElement).value }); toast('Güncellendi'); void users(el); } catch (ex) { fail(ex); } })));
    })));
}

// ---------------- İçe/dışa aktarım ----------------
async function transfer(el: HTMLElement) {
  const file = h('input', { type: 'file', accept: 'application/json,.json' }) as HTMLInputElement;
  const out = h('div', { class: 'stack' });
  let payload: unknown = null;
  const preview = async () => {
    out.replaceChildren();
    const fl = file.files?.[0];
    if (!fl) return;
    if (fl.size > 5 * 1024 * 1024) { out.append(h('p', { class: 'form-error' }, 'Dosya 5 MB sınırını aşıyor.')); return; }
    try { payload = JSON.parse(await fl.text()); } catch { out.append(h('p', { class: 'form-error' }, 'Geçerli JSON değil.')); return; }
    try {
      const r = await api<Any>('POST', '/api/v1/admin/catalog/import', payload);
      const p = r.plan;
      out.append(h('h3', {}, 'Önizleme (henüz hiçbir şey değişmedi)'),
        h('p', {}, `Kategori: ${p.categories.create.length} yeni, ${p.categories.update.length} güncelleme. Mağaza: ${p.stores.create.length} yeni (incelemeye girer), ${p.stores.update.length} güncelleme.`),
        p.errors.length ? h('div', {}, h('p', { class: 'form-error' }, `${p.errors.length} hata var; hata varken uygulanamaz:`), h('ul', {}, ...p.errors.slice(0, 50).map((x: string) => h('li', {}, x)))) : h('p', { class: 'form-ok' }, 'Hata yok.'));
      if (!p.errors.length && can(role, 'catalog.import')) out.append(btn('Tek işlemde uygula', async () => {
        if (!confirm('İçe aktarım tek işlemde uygulanacak. Devam?')) return;
        try { await api('POST', '/api/v1/admin/catalog/import?apply=true', payload); toast('Uygulandı'); out.replaceChildren(h('p', { class: 'form-ok' }, 'İçe aktarım uygulandı. Denetim kaydına yazıldı.')); } catch (ex) { fail(ex); }
      }, 'btn btn--primary'));
    } catch (ex) { fail(ex); }
  };
  file.addEventListener('change', () => { void preview(); });
  el.replaceChildren(h('h2', {}, 'Dışa aktar'),
    h('p', {}, 'Yalnızca katalog alanları (kategoriler, mağazalar, doğrulanmış bilgiler) dışa aktarılır. Kullanıcı, oturum, mesaj ve yorum verisi dahil edilmez.'),
    h('a', { class: 'btn btn--secondary', href: '/api/v1/admin/catalog/export', download: true }, 'Kataloğu JSON olarak indir'),
    h('h2', {}, 'İçe aktar'), can(role, 'catalog.import') ? field('Katalog JSON dosyası (şema sürümü 1)', file) : h('p', { class: 'muted' }, 'İçe aktarma yalnız yönetici rolündedir.'), out);
}

// ---------------- Denetim ----------------
async function auditLog(el: HTMLElement) {
  const { items } = await api<{ items: Any[] }>('GET', '/api/v1/admin/audit');
  el.replaceChildren(h('h2', {}, 'Denetim kaydı (son 200)'),
    tbl(['Zaman', 'Kişi', 'Rol', 'İşlem', 'Hedef', 'Sonuç'], items.map((a) => h('tr', { class: a.result === 'denied' ? 'is-warn' : '' },
      td(dt(a.at ?? a.created_at)), td(a.actor_id ?? '—'), td(a.actor_role ?? '—'), td(a.action), td(`${a.target_type ?? ''} ${a.target_id ?? ''}`), td(a.result)))));
}

void shell().then(() => announce('Yönetim paneli yüklendi'));
