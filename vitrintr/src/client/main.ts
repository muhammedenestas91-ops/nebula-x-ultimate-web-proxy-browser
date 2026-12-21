// Hesap, giriş, iletişim, takip, bilgi ve yönetim sayfaları. Keşif arayüzü src/web/app.js içindedir.
import { drop, legacyKeys, migrateLegacy, read, write } from './store.ts';
import { api, auth, GUEST, mergeGuestFavs, type Me } from './api.ts';
import { initPwa, install, offlineText } from './pwa.ts';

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

// --- Oturum --------------------------------------------------------------------------------
let me: Me = GUEST, meOk = false;
const loadMe = async () => { try { me = await api<Me>('GET', '/api/v1/me'); meOk = true; } catch { me = GUEST; meOk = false; } };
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

async function afterLogin(next: string) {
  const note = await mergeGuestFavs();
  if (note) try { sessionStorage.setItem('vitrintr:bilgi', note); } catch { /* yok */ }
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
const box = (title: string, ...kids: (Node | string)[]) => el('section', { class: 'panel' }, el('h2', {}, title), ...kids);
const retry = (run: () => void) => el('div', { class: 'empty' }, el('p', { role: 'alert' }, navigator.onLine ? L('Bilgiler yüklenemedi.', 'Could not load.') : L('Bağlantı yok.', 'You are offline.')), el('button', { type: 'button', class: 'btn', onclick: run }, L('Yeniden dene', 'Try again')));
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
// --- Çevrimdışı ve kurulum ------------------------------------------------------------------------------------
function offline() { const b = $('#offline')!, m = offlineText(); b.hidden = !m; $('span', b)!.textContent = m ?? ''; }
initPwa({
  onInstallable: (yes) => $$('[data-install]').forEach((b) => { b.hidden = !yes; }),
  onUpdate: (run) => toast(L('Yeni sürüm hazır. Yazdığınız form varsa önce gönderin.', 'A new version is ready. Send any open form first.'), { label: L('Yenile', 'Reload'), run }),
});
addEventListener('online', offline); addEventListener('offline', offline);

document.addEventListener('click', (e) => {
  const t = (e.target as Element).closest<HTMLElement>('[data-theme-toggle],[data-setlang],[data-install]'), d = t?.dataset; if (!d) return;
  if (d.themeToggle !== undefined) { const dark = root.classList.toggle('dark'); if (!write('theme', dark ? 'dark' : 'light')) storageFail(); $('meta[name=theme-color]')?.setAttribute('content', dark ? '#0d1117' : '#ffffff'); }
  else if (d.setlang) write('lang', d.setlang);
  else if (d.install !== undefined) void install().then((ok) => { if (!ok) toast(L('Paylaş menüsünden “Ana Ekrana Ekle”yi seçin.', 'Choose “Add to Home Screen” in the Share menu.')); });
});

migrateLegacy(); offline();
$$<HTMLFormElement>('[data-ticket]').forEach(initTicket); $$<HTMLFormElement>('[data-auth]').forEach(initAuth);
try { const m = sessionStorage.getItem('vitrintr:bilgi'); if (m) { sessionStorage.removeItem('vitrintr:bilgi'); toast(m); } } catch { /* yok */ }
if ($('[data-shell=account]')) void loadMe().then(() => { renderAccount(); root.dataset.ready = '1'; });
else root.dataset.ready = '1';
