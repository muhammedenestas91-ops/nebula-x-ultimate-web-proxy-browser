import { drop, legacyKeys, migrateLegacy, read, write, type Mini } from './store.ts';

const root = document.documentElement, en = root.dataset.lang === 'en', L = (tr: string, e: string) => (en ? e : tr), pre = en ? '/en' : '';
const $ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s);
const $$ = <T extends Element = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') n.className = String(v); else if (k.startsWith('on')) n.addEventListener(k.slice(2), v as EventListener); else if (v != null && v !== false) n.setAttribute(k, v === true ? '' : String(v));
  n.append(...kids); return n;
}
let toastTimer = 0;
function toast(msg: string, action?: { label: string; run: () => void }) {
  const t = $('#toast')!; t.replaceChildren(msg); if (action) t.append(el('button', { type: 'button', class: 'btn small', onclick: action.run }, action.label));
  t.classList.add('on'); clearTimeout(toastTimer); if (!action) toastTimer = window.setTimeout(() => t.classList.remove('on'), 4500);
}
const storageFail = () => toast(L('Tarayıcı depolaması kapalı veya dolu; tercih kaydedilemedi.', 'Browser storage is off or full; not saved.'));

class ApiError extends Error { readonly status: number; readonly code: string; constructor(status: number, code: string, m: string) { super(m); this.status = status; this.code = code; } }
async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(url, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), credentials: 'same-origin', signal: AbortSignal.timeout(15_000) }); }
  catch { throw new ApiError(0, 'network', L('Bağlantı kurulamadı. Girdikleriniz duruyor; yeniden deneyin.', 'Could not connect. Your input is kept; try again.')); }
  const j = r.status === 204 ? null : await r.json().catch(() => null);
  if (!r.ok) { const e = j?.error, issue = e?.issues?.[0]?.message; throw new ApiError(r.status, e?.code ?? j?.code ?? '', r.status === 429 ? L('Çok fazla deneme. Biraz sonra yeniden deneyin.', 'Too many attempts. Try again later.') : [en ? null : e?.message, en ? null : issue].filter(Boolean).join(' ') || L('İşlem tamamlanamadı.', 'The request could not be completed.')); }
  return j as T;
}
const track = (name: string, storeId?: string) => { try { navigator.sendBeacon('/api/v1/events', new Blob([JSON.stringify({ name, storeId })], { type: 'application/json' })); } catch { /* ölçüm isteğe bağlıdır */ } };

// --- Oturum --------------------------------------------------------------------------------
interface Me { signUp: boolean; user: null | { id: string; name: string; email: string; role: string; twoFactorEnabled: boolean; staff: boolean }; favorites: string[]; reviews: { id: string; storeId: string; store: string; slug: string; rating: number; body: string; status: string; reason: string }[] }
const GUEST: Me = { signUp: true, user: null, favorites: [], reviews: [] };
let me: Me = GUEST, meOk = false;
const loadMe = async () => { try { me = await api<Me>('GET', '/api/v1/me'); meOk = true; } catch { me = GUEST; meOk = false; } };
const favs = () => (me.user ? me.favorites : read<string[]>('favs', []));

function paintFavs(scope: ParentNode = document) {
  const f = new Set(favs());
  $$('[data-fav]', scope).forEach((b) => { const on = f.has(b.dataset.fav!); b.setAttribute('aria-pressed', String(on)); });
  $$<HTMLInputElement>('[data-favs]').forEach((i) => { i.value = [...f].join(',') || '-'; });
}
async function toggleFav(id: string) {
  const on = favs().includes(id);
  if (me.user) { try { me.favorites = (await api('' + (on ? 'DELETE' : 'PUT'), `/api/v1/me/favorites/${id}`)).favorites; } catch (e) { toast((e as Error).message); return; } }
  else { const next = on ? favs().filter((x) => x !== id) : [id, ...favs()]; if (!write('favs', next)) return storageFail(); }
  paintFavs(); toast(on ? L('Favorilerden çıkarıldı.', 'Removed from favourites.') : me.user ? L('Favorilere eklendi.', 'Added to favourites.') : L('Favori bu cihaza kaydedildi.', 'Favourite saved on this device.'));
  if (shellId() === 'favorites') renderFavorites();
}

// --- Karşılaştırma ---------------------------------------------------------------------------
const compare = () => read<Mini[]>('compare', []);
function setCompare(list: Mini[]) { if (!write('compare', list)) { storageFail(); return false; } paintCompare(); return true; }
function paintCompare(scope: ParentNode = document) {
  const list = compare(), on = new Set(list.map((x) => x.id)), bar = $('#comparebar')!;
  $$('[data-compare]', scope).forEach((b) => { const s = on.has(b.dataset.compare!); b.setAttribute('aria-pressed', String(s)); $('span', b)!.textContent = s ? L('Seçildi', 'Selected') : L('Karşılaştır', 'Compare'); });
  const hide = !list.length || Boolean($('[data-compare-ids]')); bar.hidden = hide; document.body.classList.toggle('has-bar', !hide);
  if (hide) return;
  bar.replaceChildren(el('p', { role: 'status' }, el('b', {}, L(`${list.length} mağaza seçili`, `${list.length} selected`)), el('span', { class: 'names' }, list.map((x) => x.name).join(', '))),
    list.length > 1 ? el('a', { class: 'btn primary small', href: `${pre}/karsilastir?m=${list.map((x) => x.id).join(',')}` }, L('Karşılaştır', 'Compare')) : el('a', { class: 'btn small', href: `${pre}/karsilastir?m=${list[0]!.id}` }, L('İkinciyi seç', 'Pick a second')),
    el('button', { type: 'button', class: 'btn small', onclick: () => setCompare([]) }, L('Temizle', 'Clear')));
}
function toggleCompare(b: HTMLElement) {
  const id = b.dataset.compare!, list = compare();
  if (list.some((x) => x.id === id)) { setCompare(list.filter((x) => x.id !== id)); return; }
  if (list.length >= 4) return toast(L('En çok 4 mağaza karşılaştırabilirsiniz. Seçimleriniz duruyor; birini çıkarıp yenisini ekleyin.', 'You can compare up to 4 stores. Your selection is kept; remove one first.'));
  if (setCompare([...list, { id, name: b.dataset.name! }])) track('compare_add', id);
}

// --- Fırsat süresi: sunucu saatine göre ---------------------------------------------------------
let clock: { server: number; at: number } | null = null;
const now = () => (clock ? clock.server + (performance.now() - clock.at) : Date.now());
let expiryTimer = 0;
async function syncClock() { try { const t = await api<{ now: number }>('GET', '/api/v1/time'); clock = { server: t.now, at: performance.now() }; } catch { /* çevrimdışı: cihaz saati */ } expire(); }
function expire() {
  clearTimeout(expiryTimer); let next = Infinity;
  for (const c of $$('[data-until]')) {
    const until = Number(c.dataset.until); if (!until || c.classList.contains('expired')) continue;
    if (now() < until) { next = Math.min(next, until); continue; }
    c.classList.add('expired'); $('.code', c)?.remove(); $$('[data-vote], .actions .btn', c).forEach((x) => x.remove());
    c.prepend(el('p', { class: 'note warn', role: 'status' }, L('Bu fırsatın süresi doldu.', 'This deal has expired.')));
  }
  if (next < Infinity) expiryTimer = window.setTimeout(expire, Math.min(Math.max(next - now(), 250), 2_000_000_000));
}
async function copyCode(b: HTMLElement) {
  expire(); if (!b.isConnected) return;
  const code = b.dataset.copy!, box = $('code', b.parentElement!)!;
  try { await navigator.clipboard.writeText(code); toast(navigator.onLine ? L(`${code} kopyalandı.`, `${code} copied.`) : L(`${code} kopyalandı. Çevrimdışısınız; geçerliliği yeniden kontrol edilmedi.`, `${code} copied. You are offline; validity was not re-checked.`)); }
  catch { getSelection()?.selectAllChildren(box); box.focus(); toast(L('Pano izni yok. Kod seçildi; elle kopyalayın.', 'Clipboard is blocked. The code is selected; copy it manually.')); }
  const c = b.closest<HTMLElement>('[data-deal]'); if (c) track('coupon_copy', $('[data-out]', c)?.dataset.out);
}

// --- Sayfa parçasını yenileme: tek doğruluk kaynağı sunucunun ürettiği HTML ------------------------
let swapCtl: AbortController | null = null;
async function swap(url: string, id: string, push: 'push' | 'replace' | 'none' = 'replace') {
  swapCtl?.abort(); const ctl = (swapCtl = new AbortController()), target = document.getElementById(id)!;
  target.setAttribute('aria-busy', 'true');
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: 'text/html' } }), doc = new DOMParser().parseFromString(await r.text(), 'text/html'), next = doc.getElementById(id);
    if (!r.ok || !next) throw new Error('sayfa');
    target.replaceWith(next); if (push !== 'none') history[push === 'push' ? 'pushState' : 'replaceState'](null, '', url);
    document.title = doc.title; refresh(next); return doc;
  } catch (e) { if ((e as Error).name === 'AbortError') return null; target.removeAttribute('aria-busy'); toast(L('Sonuçlar yenilenemedi. Bağlantınızı kontrol edin.', 'Could not refresh results. Check your connection.')); return null; }
}
const formUrl = (f: HTMLFormElement) => { const p = new URLSearchParams(); for (const [k, v] of new FormData(f)) if (typeof v === 'string' && v.trim()) p.append(k, v.trim()); const s = p.toString(); return (f.getAttribute('action')!.split('#')[0] || location.pathname) + (s ? `?${s}` : ''); };
function syncForm() {
  const f = $<HTMLFormElement>('[data-filters]'); if (!f) return; const p = new URLSearchParams(location.search);
  for (const i of $$<HTMLInputElement | HTMLSelectElement>('input[name],select[name]', f)) { if (i instanceof HTMLInputElement && i.type === 'checkbox') i.checked = p.getAll(i.name).includes(i.value) || (i.name === 'fav' && p.has('fav')); else i.value = p.get(i.name) ?? ''; }
  const q = $<HTMLInputElement>('#q-top'); if (q && document.activeElement !== q) q.value = p.get('q') ?? '';
}
function refresh(scope: ParentNode = document) {
  paintFavs(scope); paintCompare(scope); expire();
  const r = $('#results[data-total]'), n = r?.dataset.total, lab = $('[data-apply-label]'); if (n && lab) lab.textContent = L(`${n} mağazayı göster`, `Show ${n} ${n === '1' ? 'store' : 'stores'}`);
}

// --- Arama önerileri ------------------------------------------------------------------------------
function initSearch(form: HTMLFormElement) {
  const input = $<HTMLInputElement>('input', form)!, list = $('ul', form)!; let items: { label: string; hint: string; url: string }[] = [], active = -1, timer = 0, seq = 0;
  const close = () => { list.hidden = true; active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  const mark = (i: number) => { active = items.length ? (i + items.length) % items.length : -1; [...list.children].forEach((c, k) => c.setAttribute('aria-selected', String(k === active))); if (active >= 0) { input.setAttribute('aria-activedescendant', `${list.id}-${active}`); list.children[active]!.scrollIntoView({ block: 'nearest' }); } };
  input.addEventListener('input', () => {
    clearTimeout(timer); const q = input.value.trim(), n = ++seq; if (!q) return close();
    timer = window.setTimeout(async () => {
      try { const r = await api<{ items: typeof items }>('GET', `/api/v1/suggest?dil=${en ? 'en' : 'tr'}&q=${encodeURIComponent(q)}`); if (n !== seq || document.activeElement !== input) return; items = r.items; } catch { return close(); }
      if (!items.length) return close();
      list.replaceChildren(...items.map((x, i) => el('li', { role: 'option', id: `${list.id}-${i}`, 'aria-selected': 'false', onmousedown: (e: Event) => { e.preventDefault(); location.href = x.url; } }, el('b', {}, x.label), el('span', { class: 'muted' }, x.hint))));
      list.hidden = false; active = -1; input.setAttribute('aria-expanded', 'true');
    }, 140);
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); mark(active + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); mark(active < 0 ? items.length - 1 : active - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); location.href = items[active]!.url; }
  });
  input.addEventListener('blur', close);
  form.addEventListener('submit', (e) => { clearTimeout(timer); seq++; close(); if (!input.value.trim()) { e.preventDefault(); input.focus(); } });
}

// --- Filtre paneli -----------------------------------------------------------------------------------
let filtersOpener: HTMLElement | null = null;
const mobile = () => matchMedia('(max-width: 899px)').matches;
function filters(open: boolean) {
  const f = $('#filters'), b = $('[data-filters-open]'); if (!f || !b || open === f.classList.contains('open')) return;
  f.classList.toggle('open', open); document.body.classList.toggle('locked', open); b.setAttribute('aria-expanded', String(open));
  for (const n of $$('header.top, footer, .bottomnav, #results, main > h1, #comparebar')) n.toggleAttribute('inert', open);
  if (open) { filtersOpener = b; f.setAttribute('role', 'dialog'); f.setAttribute('aria-modal', 'true'); f.setAttribute('aria-label', L('Filtreler', 'Filters')); $('[data-filters-close]')!.focus(); }
  else { for (const a of ['role', 'aria-modal', 'aria-label']) f.removeAttribute(a); filtersOpener?.focus(); }
}
async function applyFilters(f: HTMLFormElement) { const doc = await swap(formUrl(f), 'results'); const open = $('[data-filters-open]'), from = doc && $('[data-filters-open]', doc); if (open && from) open.replaceChildren(...from.childNodes); }

// --- Formlar --------------------------------------------------------------------------------------------
const showErr = (f: HTMLElement, m: string) => { const e = $('[data-error]', f)!; e.textContent = m; e.hidden = !m; };
const busy = async (f: HTMLFormElement, run: () => Promise<void>) => { const b = $<HTMLButtonElement>('button:not([type=button])', f)!; if (b.disabled) return; b.disabled = true; showErr(f, ''); try { await run(); } catch (e) { showErr(f, (e as Error).message); } finally { b.disabled = false; } };
const val = (f: HTMLFormElement, n: string) => (f.elements.namedItem(n) as HTMLInputElement | null)?.value.trim() ?? '';

function initTicket(f: HTMLFormElement) {
  const draft = 'vitrintr:mesaj'; let key: string = crypto.randomUUID();
  const names = ['type', 'message', 'url', 'name', 'email'];
  try { const d = JSON.parse(sessionStorage.getItem(draft) ?? 'null') as Record<string, string> | null; if (d) { key = d.key ?? key; for (const n of names) if (d[n] && !(n === 'type' && location.search.includes('tur='))) (f.elements.namedItem(n) as HTMLInputElement).value = d[n]!; } } catch { /* taslak yok */ }
  const keep = () => { try { sessionStorage.setItem(draft, JSON.stringify({ key, ...Object.fromEntries(names.map((n) => [n, val(f, n)])) })); } catch { /* yalnızca kolaylık */ } };
  f.addEventListener('input', keep);
  f.addEventListener('submit', (e) => { e.preventDefault(); if (!f.reportValidity()) return; keep(); void busy(f, async () => {
    const r = await api<{ ref: string }>('POST', '/api/v1/tickets', { key, ...Object.fromEntries([...names, 'storeId', 'dealId', 'reviewId'].map((n) => [n, val(f, n)])) });
    try { sessionStorage.removeItem(draft); } catch { /* yok */ }
    key = crypto.randomUUID(); f.hidden = true; const d = $('[data-ticket-done]')!; d.hidden = false; d.className = 'note ok'; d.replaceChildren(el('p', {}, L('Mesajınız alındı. Takip numaranız: ', 'We received your message. Tracking number: '), el('b', {}, r.ref)), el('a', { href: `${pre}/takip?no=${r.ref}` }, L('Durumu gör', 'See status')));
  }); });
}

const authErr = (code: string, fallback: string) => ({ INVALID_EMAIL_OR_PASSWORD: L('E-posta veya parola hatalı.', 'Wrong email or password.'), EMAIL_NOT_VERIFIED: L('E-postanızı doğrulayın. Yeni doğrulama iletisi gönderildi.', 'Verify your email. We sent a new link.'), ACCOUNT_SUSPENDED: L('Hesap askıya alınmış. İletişim sayfasından itiraz edebilirsiniz.', 'This account is suspended. You can appeal via the contact page.'), INVALID_CODE: L('Kod hatalı veya süresi geçmiş.', 'The code is wrong or expired.'), INVALID_BACKUP_CODE: L('Yedek kod hatalı.', 'Wrong backup code.'), INVALID_PASSWORD: L('Parola hatalı.', 'Wrong password.'), INVALID_TOKEN: L('Bağlantı geçersiz veya süresi dolmuş.', 'The link is invalid or expired.'), PASSWORD_TOO_SHORT: L('Parola en az 10 karakter olmalı.', 'Use at least 10 characters.') })[code] ?? fallback;
const auth = async <T = any>(p: string, body: unknown = {}): Promise<T> => { try { return await api<T>('POST', `/api/auth/${p}`, body); } catch (e) { const x = e as ApiError; throw new Error(authErr(x.code, x.message)); } };
async function afterLogin(next: string) {
  const guest = read<string[]>('favs', []);
  if (guest.length) { try { await api('POST', '/api/v1/me/favorites/merge', { ids: guest }); drop('favs'); try { sessionStorage.setItem('vitrintr:bilgi', L(`Bu cihazdaki ${guest.length} favori hesabınızla birleştirildi.`, `${guest.length} favourites on this device were merged into your account.`)); } catch { /* yok */ } } catch { /* misafir listesi cihazda kalır */ } }
  location.href = next || `${pre}/hesap`;
}
function initAuth(f: HTMLFormElement) {
  const mode = f.dataset.auth!, next = f.dataset.next ?? '';
  f.addEventListener('submit', (e) => { e.preventDefault(); if (!f.reportValidity()) return; void busy(f, async () => {
    const email = val(f, 'email'), password = (f.elements.namedItem('password') as HTMLInputElement | null)?.value ?? '';
    if (mode === 'giris') { const r = await auth('sign-in/email', { email, password }); if (r?.twoFactorRedirect) { f.hidden = true; const t = $<HTMLFormElement>('[data-auth=totp]')!; t.hidden = false; $('input', t)!.focus(); } else await afterLogin(next); }
    else if (mode === 'totp') { const backup = (f.elements.namedItem('backup') as HTMLInputElement).checked; await auth(backup ? 'two-factor/verify-backup-code' : 'two-factor/verify-totp', { code: val(f, 'code').replace(backup ? /\s/g : /\D/g, '') }); await afterLogin(next); }
    else if (mode === 'kayit') { await auth('sign-up/email', { name: val(f, 'name'), email, password, callbackURL: `${pre}/hesap` }); f.replaceChildren(el('p', { class: 'note ok', role: 'status' }, L('Bu adresle hesap açılabiliyorsa doğrulama bağlantısı gönderdik. E-postanızı kontrol edin.', 'If this address can be registered, we sent a verification link. Check your email.'))); }
    else if (mode === 'parola') { await auth('request-password-reset', { email, redirectTo: `${pre}/yeni-parola` }); f.replaceChildren(el('p', { class: 'note ok', role: 'status' }, L('Bu adresle bir hesap varsa yenileme bağlantısı gönderdik.', 'If an account exists, we sent a reset link.'))); }
    else { await auth('reset-password', { newPassword: password, token: new URLSearchParams(location.search).get('token') ?? '' }); f.replaceChildren(el('p', { class: 'note ok', role: 'status' }, L('Parolanız değişti ve tüm oturumlar kapatıldı. ', 'Password changed and all sessions closed. '), el('a', { href: `${pre}/giris` }, L('Giriş yap', 'Sign in')))); }
  }); });
}

// --- Hesap ve favoriler ------------------------------------------------------------------------------------
const shellId = () => $('[data-shell]')?.dataset.shell;
const box = (title: string, ...kids: (Node | string)[]) => el('section', { class: 'panel' }, el('h2', {}, title), ...kids);
const retry = (run: () => void) => el('div', { class: 'empty' }, el('p', { role: 'alert' }, navigator.onLine ? L('Bilgiler yüklenemedi.', 'Could not load.') : L('Bağlantı yok.', 'You are offline.')), el('button', { type: 'button', class: 'btn', onclick: run }, L('Yeniden dene', 'Try again')));
async function renderFavorites() {
  const s = $('[data-shell=favorites]')!, list = favs();
  if (!list.length) { s.replaceChildren(el('div', { class: 'empty' }, el('h2', {}, L('Henüz favoriniz yok', 'No favourites yet')), el('p', {}, L('Mağaza kartındaki kalbe dokunun. Üyelik gerekmez.', 'Tap the heart on a store card. No account needed.')), el('a', { class: 'btn', href: `${pre}/magazalar` }, L('Mağazalara bak', 'Browse stores')))); return; }
  try {
    const r = await fetch(`${pre}/magazalar?ids=${list.join(',')}&sayfa=9`); const g = new DOMParser().parseFromString(await r.text(), 'text/html').querySelector('#results .grid'); if (!r.ok) throw new Error();
    const got = new Set(g ? $$('[data-store]', g).map((x) => x.dataset.store) : []), lost = list.filter((x) => !got.has(x));
    s.replaceChildren(el('p', { class: 'muted' }, me.user ? L('Hesabınızda kayıtlı.', 'Saved to your account.') : L('Yalnızca bu cihazda kayıtlı.', 'Saved on this device only.')), ...(g ? [g] : []), ...(lost.length ? [el('p', { class: 'note' }, L(`${lost.length} favori mağaza şu anda yayında değil.`, `${lost.length} favourites are not currently published.`))] : [])); refresh(s);
  } catch { s.replaceChildren(retry(() => void renderFavorites())); }
}
function deviceBox() {
  const off = read('norecent', false), old = legacyKeys();
  const c = el('input', { type: 'checkbox', checked: !off, onchange: (e: Event) => { const on = (e.target as HTMLInputElement).checked; if (!write('norecent', !on)) return storageFail(); if (!on) drop('recent'); toast(on ? L('Geçmiş açık.', 'History on.') : L('Geçmiş kapatıldı ve silindi.', 'History off and cleared.')); } });
  return box(L('Bu cihaz', 'This device'), el('label', { class: 'check' }, c, L('Son baktığım mağazaları bu cihazda hatırla', 'Remember recently viewed stores on this device')),
    el('p', {}, el('button', { type: 'button', class: 'btn', onclick: () => { drop('recent'); toast(L('Son bakılanlar silindi.', 'Recently viewed cleared.')); } }, L('Son bakılanları sil', 'Clear recently viewed'))),
    ...(old.length ? [el('p', { class: 'small-t' }, L('Eski sürümden (v3.2) kalan veriler bu tarayıcıda duruyor. Eski hesaplar yeni sürümde geçerli değildir.', 'Data from the old version (v3.2) is still in this browser. Old accounts are not valid here.')), el('div', { class: 'row' },
      el('button', { type: 'button', class: 'btn', onclick: () => { const skip = /_(users|session)$/, data = Object.fromEntries(old.filter((k) => !skip.test(k)).map((k) => [k, localStorage.getItem(k)])); const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })), download: 'vitrintr-v3-verisi.json' }); a.click(); URL.revokeObjectURL(a.href); } }, L('Dosyaya indir (hesaplar hariç)', 'Download (without accounts)')),
      el('button', { type: 'button', class: 'btn', onclick: () => { if (confirm(L('Eski sürüm verisi bu tarayıcıdan silinsin mi? Geri alınamaz.', 'Delete old version data from this browser? This cannot be undone.'))) { old.forEach((k) => localStorage.removeItem(k)); renderAccount(); } } }, L('Eski veriyi sil', 'Delete old data')))] : []));
}
function smallForm(label: string, button: string, type: string, run: (v: string) => Promise<void>, extra: Record<string, unknown> = {}) {
  const f = el('form', { class: 'stack' }, el('label', {}, label, el('input', { name: 'v', type, required: true, ...extra })), el('p', { class: 'error', role: 'alert', 'data-error': true, hidden: true }), el('button', { class: 'btn' }, button));
  f.addEventListener('submit', (e) => { e.preventDefault(); void busy(f, () => run((f.elements.namedItem('v') as HTMLInputElement).value)); }); return f;
}
function twoFactorBox(): HTMLElement {
  const b = box(L('İki adımlı doğrulama', 'Two-step verification')); const u = me.user!;
  if (u.twoFactorEnabled) { b.append(el('p', {}, L('Açık. Girişte doğrulama uygulamasındaki kod istenir.', 'On. A code is required at sign-in.'))); if (!u.staff) b.append(smallForm(L('Kapatmak için parolanız', 'Password to turn off'), L('Kapat', 'Turn off'), 'password', async (password) => { await auth('two-factor/disable', { password }); await loadMe(); renderAccount(); })); return b; }
  if (u.staff) b.append(el('p', { class: 'note warn' }, L('Yönetim sayfaları için bu adım zorunlu.', 'Required for admin pages.')));
  b.append(smallForm(L('Başlamak için parolanız', 'Your password to start'), L('Kurulumu başlat', 'Start setup'), 'password', async (password) => {
    const r = await auth<{ totpURI: string; backupCodes: string[] }>('two-factor/enable', { password }); const secret = new URL(r.totpURI).searchParams.get('secret') ?? '';
    const { default: qr } = await import('qrcode-generator'); const q = qr(0, 'M'); q.addData(r.totpURI); q.make();
    b.replaceChildren(el('h2', {}, L('İki adımlı doğrulama', 'Two-step verification')), el('p', {}, L('1. Doğrulama uygulamanızla tarayın veya anahtarı elle girin.', '1. Scan with your authenticator or enter the key.')), el('img', { src: q.createDataURL(5, 8), alt: L('Kurulum kare kodu', 'Setup QR code'), width: 200, height: 200 }), el('p', {}, el('code', { 'data-secret': true }, secret)),
      el('p', {}, L('2. Yedek kodları güvenli bir yere kaydedin:', '2. Save the backup codes somewhere safe:')), el('pre', {}, r.backupCodes.join('\n')), smallForm(L('3. Uygulamadaki 6 haneli kod', '3. 6-digit code'), L('Doğrula ve aç', 'Verify and turn on'), 'text', async (code) => { await auth('two-factor/verify-totp', { code: code.replace(/\D/g, '') }); await loadMe(); toast(L('İki adımlı doğrulama açıldı.', 'Two-step verification is on.')); renderAccount(); }, { inputmode: 'numeric', autocomplete: 'one-time-code' }));
  }, { autocomplete: 'current-password' })); return b;
}
function renderAccount() {
  const s = $('[data-shell=account]')!, u = me.user;
  if (!meOk) { s.replaceChildren(retry(async () => { await loadMe(); renderAccount(); }), deviceBox()); return; }
  if (!u) { s.replaceChildren(box(L('Üyelik isteğe bağlı', 'An account is optional'), el('p', {}, L('Keşif, karşılaştırma ve kuponlar üyelik istemez. Hesap, favorilerinizi cihazlar arasında taşır ve yorum yazmanızı sağlar.', 'Browsing, comparing and coupons need no account. An account syncs favourites and lets you write reviews.')), el('div', { class: 'row' }, el('a', { class: 'btn primary', href: `${pre}/giris` }, L('Giriş yap', 'Sign in')), ...(me.signUp ? [el('a', { class: 'btn', href: `${pre}/kayit` }, L('Hesap oluştur', 'Create account'))] : []))), deviceBox()); return; }
  const st: Record<string, string> = { pending: L('Onay bekliyor', 'Pending'), published: L('Yayında', 'Published'), hidden: L('Gizlendi', 'Hidden') };
  s.replaceChildren(box(u.name, el('p', { class: 'muted' }, u.email), el('div', { class: 'row' }, ...(u.staff ? [el('a', { class: 'btn primary', href: '/yonetim' }, 'Yönetim')] : []), el('a', { class: 'btn', href: `${pre}/favoriler` }, L(`Favoriler (${me.favorites.length})`, `Favourites (${me.favorites.length})`)),
    el('button', { type: 'button', class: 'btn', onclick: async () => { try { await auth('sign-out'); location.href = pre || '/'; } catch (e) { toast((e as Error).message); } } }, L('Çıkış yap', 'Sign out')), el('button', { type: 'button', class: 'btn', onclick: async () => { try { await auth('revoke-other-sessions'); toast(L('Diğer cihazlardaki oturumlar kapatıldı.', 'Other sessions closed.')); } catch (e) { toast((e as Error).message); } } }, L('Diğer cihazlardan çık', 'Sign out elsewhere')))),
    box(L('Yorumlarım', 'My reviews'), me.reviews.length ? el('ul', { class: 'lines' }, ...me.reviews.map((r) => el('li', {}, el('p', {}, el('a', { href: `${pre}/magaza/${r.slug}#yorumlar` }, r.store), ` · ${r.rating}/5 · ${st[r.status]}`), el('p', { class: 'pre' }, r.body), ...(r.reason ? [el('p', { class: 'muted' }, `${L('Gerekçe', 'Reason')}: ${r.reason} `, el('a', { href: `${pre}/iletisim?tur=review_appeal&magaza=${r.slug}&yorum=${r.id}` }, L('İtiraz et', 'Appeal')))] : []), el('button', { type: 'button', class: 'linkbtn', onclick: async () => { if (!confirm(L('Yorum silinsin mi?', 'Delete this review?'))) return; try { await api('DELETE', `/api/v1/reviews/${r.id}`); await loadMe(); renderAccount(); } catch (e) { toast((e as Error).message); } } }, L('Sil', 'Delete'))))) : el('p', { class: 'muted' }, L('Henüz yorum yazmadınız.', 'You have not written any reviews.'))),
    twoFactorBox(), deviceBox(), box(L('Verilerim', 'My data'), el('p', {}, el('a', { class: 'btn', href: '/api/v1/me/export', download: true }, L('Verilerimi indir', 'Download my data'))), el('details', {}, el('summary', {}, L('Hesabımı sil', 'Delete my account')), el('p', {}, L('Hesabınız, favorileriniz ve yorumlarınız kalıcı olarak silinir.', 'Your account, favourites and reviews are permanently deleted.')), smallForm(L('Parolanız', 'Your password'), L('Hesabı kalıcı olarak sil', 'Delete permanently'), 'password', async (password) => { await auth('delete-user', { password }); location.href = pre || '/'; }))));
}
function reviewForm() {
  const h = $('[data-review-form]'); if (!h || !me.user) return; const storeId = h.dataset.reviewForm!, mine = me.reviews.find((r) => r.storeId === storeId);
  const sel = el('select', { name: 'rating', required: true }, el('option', { value: '' }, L('Seçin', 'Choose')), ...[5, 4, 3, 2, 1].map((n) => el('option', { value: n, selected: mine?.rating === n }, `${n} / 5`))), ta = el('textarea', { name: 'body', required: true, minlength: 10, maxlength: 2000, rows: 4 }); ta.value = mine?.body ?? '';
  const f = el('form', { class: 'stack' }, el('h3', {}, mine ? L('Yorumunu düzenle', 'Edit your review') : L('Yorum yaz', 'Write a review')), ...(mine?.status === 'pending' ? [el('p', { class: 'note' }, L('Yorumunuz onay bekliyor.', 'Your review is awaiting approval.'))] : []), el('label', {}, L('Puan', 'Rating'), sel), el('label', {}, L('Deneyiminiz', 'Your experience'), ta), el('p', { class: 'small-t muted' }, L('Yayınlanmadan önce moderatör kontrolünden geçer. Kişisel bilgi yazmayın.', 'Reviewed by a moderator before publishing. Do not include personal details.')), el('p', { class: 'error', role: 'alert', 'data-error': true, hidden: true }), el('button', { class: 'btn primary' }, L('Gönder', 'Send')));
  f.addEventListener('submit', (e) => { e.preventDefault(); void busy(f, async () => { await api('POST', '/api/v1/reviews', { storeId, rating: Number(sel.value), body: ta.value }); toast(L('Yorumunuz onaya gönderildi.', 'Your review was sent for approval.')); await loadMe(); reviewForm(); }); }); h.replaceChildren(f);
}

// --- Son bakılanlar ------------------------------------------------------------------------------------------
function recent() {
  const v = $('[data-view]'), id = v?.dataset.view; if (id && !read('norecent', false)) write('recent', [{ id, name: v!.dataset.viewName!, slug: v!.dataset.viewSlug! }, ...read<Mini[]>('recent', []).filter((x) => x.id !== id)].slice(0, 8));
  const s = $('[data-recent]'), list = read<Mini[]>('recent', []); if (!s || !list.length) return; s.hidden = false; $('[data-recent-list]')!.replaceChildren(...list.map((x) => el('a', { class: 'chip', href: `${pre}/magaza/${x.slug}` }, x.name)));
}
/** v3.2'den taşınan kayıtlarda ad yerine kimlik durur; gerçek adları tamamlar, yayında olmayanları düşürür. */
async function nameMigrated() {
  const fix = async (key: 'compare' | 'recent') => { const l = read<Mini[]>(key, []); if (!l.some((x) => x.name === x.id)) return; const r = await api<{ items: { id: string; name: string; slug: string }[] }>('GET', `/api/v1/stores?limit=100&ids=${l.map((x) => x.id).join(',')}`); const m = new Map(r.items.map((x) => [x.id, x])); write(key, l.flatMap((x) => { const s = m.get(x.id); return s ? [{ id: s.id, name: s.name, slug: s.slug }] : []; })); };
  try { await fix('compare'); await fix('recent'); } catch { /* sonraki açılışta */ }
}

// --- Eski adresler: #magaza/x, #ara/x, #kategori/x, #firsatlar, #categoriesSection ------------------------------
function legacyHash() {
  if (location.pathname !== '/' && location.pathname !== '/en') return; let h = ''; try { h = decodeURIComponent(location.hash.slice(1)); } catch { return; }
  const [k, ...r] = h.split('/'), v = encodeURIComponent(r.join('/').trim());
  const to = k === 'magaza' && v ? `/magaza/${v}` : k === 'kategori' && v ? `/kategori/${v}` : k === 'ara' && v ? `/magazalar?q=${v}` : h === 'firsatlar' ? '/firsatlar' : '';
  if (to) location.replace(pre + to); else if (h === 'categoriesSection') $('#h-cat')?.scrollIntoView();
}

// --- Çevrimdışı, güncelleme, kurulum ------------------------------------------------------------------------------
function offline() {
  const b = $('#offline')!, cached = Number(performance.getEntriesByType('navigation').length && root.dataset.cachedAt) || 0; b.hidden = navigator.onLine; if (navigator.onLine) return;
  $('span', b)!.textContent = L('Bağlantı yok. ', 'You are offline. ') + (cached ? L(`Bu sayfa ${new Date(cached).toLocaleString('tr-TR')} tarihli kopyadır; koşullar ve kuponlar değişmiş olabilir.`, `This page is a copy from ${new Date(cached).toLocaleString('en-GB')}; terms and coupons may have changed.`) : L('Koşullar ve kuponlar yeniden kontrol edilemiyor.', 'Terms and coupons cannot be re-checked.'));
}
let installEvent: (Event & { prompt(): Promise<void> }) | null = null;
function pwa() {
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e as typeof installEvent; $$('[data-install]').forEach((b) => { b.hidden = false; }); });
  if (/iphone|ipad/i.test(navigator.userAgent) && !matchMedia('(display-mode: standalone)').matches) $$('[data-install]').forEach((b) => { b.hidden = false; });
  if (!('serviceWorker' in navigator)) return; let asked = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (asked) location.reload(); });
  navigator.serviceWorker.register('/sw.js').then((r) => {
    const offer = (w: ServiceWorker) => toast(L('Yeni sürüm hazır. Yazdığınız form varsa önce gönderin.', 'A new version is ready. Send any open form first.'), { label: L('Yenile', 'Reload'), run: () => { asked = true; w.postMessage('skipWaiting'); } });
    if (r.waiting && navigator.serviceWorker.controller) offer(r.waiting);
    r.addEventListener('updatefound', () => { const w = r.installing; w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); }); });
  }).catch(() => { /* çevrimdışı destek olmadan da çalışır */ });
}

// --- Olaylar -------------------------------------------------------------------------------------------------------
document.addEventListener('click', (e) => {
  const t = (e.target as Element).closest<HTMLElement>('[data-fav],[data-compare],[data-copy],[data-vote],[data-share],[data-swap],[data-out],[data-theme-toggle],[data-setlang],[data-filters-open],[data-filters-close],[data-compare-clear],[data-compare-remove],[data-recent-clear],[data-install],[data-back]'); if (!t) return;
  const d = t.dataset, plain = !(e.ctrlKey || e.metaKey || e.shiftKey || e.button);
  if (d.fav) void toggleFav(d.fav); else if (d.compare) toggleCompare(t); else if (d.copy) void copyCode(t);
  else if (d.vote) void (async () => { try { const r = await api('POST', `/api/v1/deals/${d.id}/vote?dil=${en ? 'en' : 'tr'}`, { worked: d.vote === '1' }); $('[data-vote-summary]')!.textContent = r.text; $$('[data-vote]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.vote === '1') === r.yourVote))); toast(L('Bildiriminiz kaydedildi. Değiştirebilirsiniz.', 'Feedback saved. You can change it.')); } catch (x) { toast((x as Error).message); } })();
  else if (d.share) void (async () => { const url = location.origin + location.pathname + ($('[data-compare-ids]') ? location.search : ''); try { if (navigator.share) return await navigator.share({ title: d.share, url }); await navigator.clipboard.writeText(url); toast(L('Bağlantı kopyalandı.', 'Link copied.')); } catch (x) { if ((x as Error).name !== 'AbortError') prompt(L('Bağlantıyı kopyalayın:', 'Copy the link:'), url); } })();
  else if (d.out !== undefined) { if (d.out) track('store_out', d.out); }
  else if (d.themeToggle !== undefined) { const dark = root.classList.toggle('dark'); try { localStorage.setItem('vitrintr:theme', dark ? 'dark' : 'light'); } catch { storageFail(); } $('meta[name=theme-color]')?.setAttribute('content', dark ? '#0d1117' : '#ffffff'); }
  else if (d.setlang) write('lang', d.setlang);
  else if (d.filtersOpen !== undefined) filters(true); else if (d.filtersClose !== undefined) filters(false);
  else if (d.compareClear !== undefined) setCompare([]); else if (d.compareRemove) setCompare(compare().filter((x) => x.id !== d.compareRemove));
  else if (d.recentClear !== undefined) { drop('recent'); $('[data-recent]')!.hidden = true; }
  else if (d.install !== undefined) { if (installEvent) void installEvent.prompt(); else toast(L('Paylaş menüsünden “Ana Ekrana Ekle”yi seçin.', 'Choose “Add to Home Screen” in the Share menu.')); }
  else if (d.back !== undefined) { if (plain && document.referrer && new URL(document.referrer).origin === location.origin && new URL(document.referrer).pathname === new URL((t as HTMLAnchorElement).href).pathname && history.length > 1) { e.preventDefault(); history.back(); } }
  else if (d.swap !== undefined && plain && $('#results')) { e.preventDefault(); void swap((t as HTMLAnchorElement).href, 'results').then((doc) => { if (!doc) return; const f = $('[data-filters]'); if (f && d.more === undefined) syncForm(); if (d.more === undefined) { filters(false); $('#results')!.setAttribute('tabindex', '-1'); $('#results')!.focus({ preventScroll: true }); } }); }
});
document.addEventListener('change', (e) => { const t = e.target as HTMLElement, f = t.closest<HTMLFormElement>('[data-filters]'); if (f) return void applyFilters(f); const a = t.closest<HTMLFormElement>('[data-addcmp]'); if (a && (t as HTMLSelectElement).value) a.requestSubmit(); });
document.addEventListener('submit', (e) => { const f = e.target as HTMLFormElement; if (f.matches('[data-filters]')) { e.preventDefault(); filters(false); void applyFilters(f); } else if (f.matches('[data-basket]')) { e.preventDefault(); void swap(`${location.pathname}?sepet=${encodeURIComponent(val(f, 'sepet'))}`, 'basket').then(() => $<HTMLInputElement>('[data-basket] input')?.focus()); } });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') filters(false);
  if (e.key === 'Tab' && $('#filters.open')) { const f = $$('#filters.open button, #filters.open input:not([type=hidden]), #filters.open select, #filters.open a'), a = f[0]!, z = f.at(-1)!; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
  if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as Element).tagName)) { const q = $('[data-search] input'); if (q) { e.preventDefault(); q.focus(); } }
});
addEventListener('resize', () => { if (!mobile()) filters(false); });
window.addEventListener('pageshow', (e: PageTransitionEvent) => { if (e.persisted) { refresh(); void syncClock(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { expire(); void syncClock(); } });
addEventListener('online', () => { offline(); void syncClock(); }); addEventListener('offline', offline);
addEventListener('hashchange', legacyHash);

const migrated = migrateLegacy();
if (migrated?.lang === 'en' && !en && location.pathname === '/' && read('lang', null) == null) { write('lang', 'en'); location.replace('/en' + location.hash); }
legacyHash();
const cmpPage = $('[data-compare-ids]');
if (cmpPage?.dataset.compareIds) { const n = cmpPage.dataset.compareNames!.split('|'); write('compare', cmpPage.dataset.compareIds.split(',').map((id, i) => ({ id, name: n[i]! }))); }
$$<HTMLFormElement>('[data-search]').forEach(initSearch); $$<HTMLFormElement>('[data-ticket]').forEach(initTicket); $$<HTMLFormElement>('[data-auth]').forEach(initAuth);
syncForm(); recent(); refresh(); offline(); pwa(); void syncClock();
{ const r = $('#results[data-total]'), q = new URLSearchParams(location.search).get('q'); if (r && q) track(r.dataset.total === '0' ? 'search_empty' : 'search'); }
try { const m = sessionStorage.getItem('vitrintr:bilgi'); if (m) { sessionStorage.removeItem('vitrintr:bilgi'); toast(m); } } catch { /* yok */ }
if (!$('body.admin')) void nameMigrated().then(() => { paintCompare(); }).then(loadMe).then(() => { paintFavs(); reviewForm(); const s = shellId(); if (s === 'favorites') void renderFavorites(); if (s === 'account') renderAccount(); root.dataset.ready = '1'; });
else root.dataset.ready = '1';
