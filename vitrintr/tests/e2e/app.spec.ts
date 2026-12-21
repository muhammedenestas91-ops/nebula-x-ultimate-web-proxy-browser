import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { totp } from '../helpers.ts';
const ready = (p: Page) => p.waitForSelector('html[data-ready]');
const open = async (p: Page, u: string) => { await p.goto(u); await ready(p); };
const PASS = 'demo-parola-2026';
// Fotoğraf ve simge sunucuları sınamada yerel görselle yanıtlanır; dış ağa çıkılmaz.
const PHOTO = readFileSync('public/icons/icon-192.png');
test.beforeEach(async ({ context }) => { await context.route(/^https:\/\//, (r) => (r.request().resourceType() === 'image' ? r.fulfill({ body: PHOTO, contentType: 'image/png' }) : r.fulfill({ body: 'dis site', contentType: 'text/plain' }))); });
const card = (p: Page, id: string) => p.locator(`#storesGrid [data-store="${id}"]`);

test('hedef akış: ara, süz, karşılaştır, kupon kopyala, mağazaya geç, geri dön @mobil', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, '/'); await page.locator('#heroSearch').fill('elektronik'); await page.locator('#heroSearch').press('Enter'); await expect(page).toHaveURL(/\/magazalar\?q=elektronik$/);
  await expect(page.locator('#directSearchBar')).toContainText('doğrudan ara'); await expect(page.locator('#priceCompareLinks a')).toHaveCount(3);
  await page.locator('#advFilterToggleBtn').click(); await page.locator('#fPayment').selectOption('troy'); await page.locator('#fReturns').selectOption('14'); await expect(page).toHaveURL(/odeme=troy&iade=14/);
  const total = await page.locator('#storesCountPill').textContent(); expect(Number(total)).toBeGreaterThan(2);
  for (let k = 0; k < 3; k++) await page.locator('#storesGrid [data-action=toggle-compare]').nth(k).click();
  const url = page.url(); await page.waitForTimeout(500); const y = await page.evaluate(() => scrollY); expect(y).toBeGreaterThan(200);
  await page.locator('#compareBar [data-action=open-compare]').click(); await expect(page).toHaveURL(/karsilastir\?m=/); await expect(page.locator('#compareModal thead th')).toHaveCount(4);
  const rows = await page.locator('#compareModal tbody tr').count(); await page.getByLabel('Yalnızca farkları göster').check(); expect(await page.locator('#compareModal tbody tr').count()).toBeLessThan(rows); await expect(page).toHaveURL(/fark=1/);
  await page.goBack(); await expect(page.locator('#compareModal')).toBeHidden(); expect(page.url()).toBe(url); await expect(page.locator('#storesCountPill')).toHaveText(total!); await expect(page.locator('#fPayment')).toHaveValue('troy'); await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y - 60);
  const name = page.locator('#storesGrid h3 a').first(); await name.click(); await expect(page.locator('#storeModal h1')).toBeVisible(); await page.goBack(); await expect(page.locator('#storeModal')).toBeHidden(); expect(page.url()).toBe(url);
  await open(page, '/firsatlar'); await page.locator('#dealsGrid').getByRole('link', { name: 'Teknolojide %20 indirim' }).click(); await expect(page).toHaveURL(/\/firsat\/hepsiburada-/);
  const deal = page.locator('#storeModal [id^=firsat-]').first(); await expect(deal.getByText('1.000 TL').first()).toBeVisible(); await expect(deal.getByText(/Altın, hediye kartı/)).toBeVisible();
  await deal.locator('[data-action=copy-coupon]').click(); await expect(page.locator('#toast')).toContainText('DemoTekno20'); expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('DemoTekno20');
  const [shop] = await Promise.all([context.waitForEvent('page'), page.locator('#storeModal').getByRole('link', { name: /Resmi Siteye Git/ }).first().click()]); expect(new URL(shop.url()).hostname).toBe('www.hepsiburada.com'); await shop.close(); await expect(deal).toBeVisible();
});

test('sepet hesabı; geçersiz tutar; yorum taslağı korunur', async ({ page }) => {
  await open(page, '/magaza/hepsiburada'); const i = page.locator('#basketAmount'); await i.fill('1.200'); await i.press('Enter'); await expect(page.locator('[data-saving]')).toHaveText('150 TL'); await expect(page.locator('[data-subtotal]')).toHaveText('1.050 TL');
  await page.locator('#inStoreQ').fill('kulaklık'); await i.fill('999,99'); await i.press('Enter'); await expect(page.locator('#storeModal')).toContainText('0,01 TL kaldı'); await expect(page.locator('#inStoreQ')).toHaveValue('kulaklık');
  await i.fill('abc'); await i.press('Enter'); await expect(page.locator('#basketErr')).toBeVisible(); await expect(i).toBeFocused();
});

test('pano izni yoksa kod mesajda gösterilir; oy verilir, değiştirilir, geri alınır', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('yok')) } }));
  await open(page, '/firsatlar'); await page.locator('[data-code="DEMO100"]').click(); await expect(page.locator('#toast')).toContainText('elle kopyalayın: DEMO100');
  const d = page.locator('#dealsGrid article', { hasText: 'Karta özel' }), up = d.locator('[data-vote=worked]'), down = d.locator('[data-vote=failed]');
  await up.click(); await expect(up).toHaveAttribute('aria-pressed', 'true'); await expect(d).toContainText('1 oy · oran için henüz az'); await down.click(); await expect(down).toHaveAttribute('aria-pressed', 'true'); await expect(up).toContainText('(0)');
  await open(page, '/firsatlar'); await expect(down).toHaveAttribute('aria-pressed', 'true'); await down.click(); await expect(d).toContainText('Henüz oy yok');
});

test('klavye ile öneri, Esc, odak tuzağı ve beşinci seçim', async ({ page }) => {
  await open(page, '/'); const i = page.locator('#heroSearch'); await page.keyboard.press('/'); await expect(i).toBeFocused(); await i.fill('hepsibrada'); await expect(page.getByRole('option').first()).toContainText('Hepsiburada'); await i.press('ArrowDown'); await expect(i).toHaveAttribute('aria-activedescendant', /-0$/); await i.press('Escape'); await expect(page.getByRole('listbox')).toBeHidden();
  await i.fill('trendyo'); await expect(page.getByRole('option').first()).toContainText('Trendyol'); await i.press('ArrowDown'); await i.press('Enter'); await expect(page).toHaveURL(/\/magaza\/trendyol$/);
  await expect(page.locator('[data-action=close-store]')).toBeFocused(); await page.keyboard.press('Shift+Tab'); expect(await page.evaluate(() => Boolean(document.activeElement!.closest('#storeModal')))).toBe(true); await page.keyboard.press('Escape'); await expect(page.locator('#storeModal')).toBeHidden();
  await open(page, '/magazalar'); for (let k = 0; k < 5; k++) await page.locator('#storesGrid [data-action=toggle-compare]').nth(k).click(); await expect(page.locator('#toast')).toContainText('En fazla 4'); await expect(page.locator('#storesGrid [data-action=toggle-compare][aria-pressed=true]')).toHaveCount(4);
});

test('kart düğmeleri kartı açmaz; favori yenilemede kalır; dil sorguyu korur; yazarken kartlar yeniden kurulmaz', async ({ page }) => {
  await open(page, '/magazalar?q=trendyol'); await card(page, 'trendyol').locator('[data-action=toggle-favorite]').click(); await expect(page.locator('#storeModal')).toBeHidden(); await expect(page).toHaveURL(/magazalar/); await open(page, '/favoriler'); await expect(card(page, 'trendyol')).toBeVisible(); await expect(page.locator('#storesCountPill')).toHaveText('1');
  await open(page, '/magazalar?q=trendyol&odeme=troy'); await page.getByRole('button', { name: 'EN', exact: true }).click(); await expect(page).toHaveURL(/\/en\/magazalar\?q=trendyol&odeme=troy/); await expect(page.locator('#fPayment')).toHaveValue('troy'); await expect(page.locator('#storesHeading')).toHaveText('All Stores');
  await open(page, '/magazalar'); await page.evaluate(() => { document.querySelectorAll('#storesGrid article').forEach((e) => { (e as unknown as { eski: boolean }).eski = true; }); }); await page.locator('#heroSearch').fill('hepsiburada'); await expect(page.locator('#storesGrid article').first()).toHaveAttribute('data-store', 'hepsiburada'); await expect(page.locator('#storesCountPill')).not.toHaveText('102'); expect(await card(page, 'hepsiburada').evaluate((e) => (e as unknown as { eski?: boolean }).eski)).toBe(true);
});

test('sayfa açıkken kampanya süresi dolar', async ({ page }) => {
  let shift = 0; await page.route('**/api/v1/catalog', async (r) => { const x = await r.fetch(), j = await x.json(); await r.fulfill({ json: { ...j, now: j.now + shift } }); });
  await open(page, '/firsatlar'); await expect(page.locator('#dealsGrid [data-code=DEMO100]')).toBeVisible(); shift = 2 * 86_400_000; await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('#dealsGrid [data-code=DEMO100]')).toHaveCount(0); await expect(page.locator('#dealsGrid [data-code=DemoTekno20]')).toBeVisible(); await page.locator('#toggleExpiredDealsBtn').click(); await expect(page.locator('#dealsGrid article', { hasText: 'Modada 100 TL' })).toContainText('Süresi Doldu');
});

test('form: ağ kesilince metin kalır, tekrar denemede tek kayıt', async ({ page }) => {
  await open(page, '/iletisim'); await page.getByLabel('Mesaj', { exact: true }).fill('Kargo bilgisi güncel değil gibi.'); let refs: string[] = [];
  await page.route('**/api/v1/tickets', async (r) => { const x = await r.fetch(); refs.push((await x.json()).ref); await r.abort(); }, { times: 1 });
  await page.getByRole('button', { name: 'Gönder' }).click(); await expect(page.getByRole('alert')).toContainText('Bağlantı kurulamadı'); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue(/Kargo bilgisi/); await page.reload(); await ready(page); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue(/Kargo bilgisi/);
  await page.getByRole('button', { name: 'Gönder' }).click(); await expect(page.locator('[data-ticket-done] b')).toHaveText(refs[0]!);
});

test('v3.2 verisi: tercihler taşınır, eski yönetici oturumu geçersizdir, eski adresler açılır', async ({ page }) => {
  await page.goto('/robots.txt'); await page.evaluate(() => { const s = (k: string, v: unknown) => localStorage.setItem('vitrintr_v3_' + k, JSON.stringify(v)); s('users', [{ id: 'u1', email: 'a@b.c', role: 'admin', passHash: 'x', favorites: ['trendyol', 'n11'] }]); s('session', 'u1'); s('theme', 'dark'); s('compareIds', ['trendyol', 'hepsiburada']); });
  await open(page, '/hesap'); await expect(page.getByText('Üyelik isteğe bağlı')).toBeVisible(); await expect(page.locator('html')).toHaveClass(/dark/); expect(await page.evaluate(() => [localStorage.getItem('vitrintr:favs'), JSON.parse(localStorage.getItem('vitrintr:compare')!).map((x: { id: string }) => x.id)])).toEqual(['["trendyol","n11"]', ['trendyol', 'hepsiburada']]); await open(page, '/'); await expect(page.locator('#compareBarItems')).toContainText('Trendyol');
  await page.goto('/yonetim'); await expect(page).toHaveURL(/giris/);
  for (const [h, u] of [['#magaza/trendyol', /\/magaza\/trendyol$/], ['#ara/kahve%20makinesi', /\/magazalar\?q=kahve/], ['#kategori/moda', /\/kategori\/moda$/], ['#firsatlar', /\/firsatlar$/]] as const) { await page.goto('about:blank'); await page.goto('/' + h); await expect(page).toHaveURL(u); }
});

test('hesap: favori birleştirme ve yöneticinin 2 adımlı girişi, ikinci tarayıcıya yayın', async ({ page, browser }) => {
  await open(page, '/magazalar?q=n11'); await card(page, 'n11').locator('[data-action=toggle-favorite]').click();
  const login = async (id: string) => { await open(page, '/giris'); await page.getByLabel('E-posta').fill(`${id}@example.com`); await page.getByLabel('Parola').fill(PASS); await page.getByRole('button', { name: 'Giriş yap' }).click(); };
  await login('demo-uye'); await expect(page).toHaveURL(/hesap/); await expect(page.getByRole('link', { name: 'Favoriler (1)' })).toBeVisible(); expect(await page.evaluate(() => localStorage.getItem('vitrintr:favs'))).toBeNull(); await page.getByRole('button', { name: 'Çıkış yap' }).click(); await page.waitForURL('/');
  await login('demo-yonetici'); await page.getByLabel('Başlamak için parolanız').fill(PASS); await page.getByRole('button', { name: 'Kurulumu başlat' }).click(); await expect(page.getByAltText('Kurulum kare kodu')).toBeVisible(); const secret = (await page.locator('[data-secret]').textContent())!; await page.getByLabel(/6 haneli kod/).fill(totp(secret)); await page.getByRole('button', { name: 'Doğrula ve aç' }).click(); await expect(page.getByText('Açık. Girişte')).toBeVisible();
  await page.getByRole('button', { name: 'Çıkış yap' }).click(); await page.waitForURL('/'); await login('demo-yonetici'); await page.getByLabel(/6 haneli kod/).fill(totp(secret)); await page.getByRole('button', { name: 'Doğrula', exact: true }).click(); await expect(page).toHaveURL(/hesap/);
  await page.goto('/yonetim/magazalar/vatan'); if (await page.getByText('bulunamadı').count()) await page.goto('/yonetim/magazalar/itopya'); const id = page.url().split('/').pop()!; await page.getByLabel('Açıklama (TR)').fill('Editörün yeni açıklaması'); await page.getByRole('button', { name: 'Taslak olarak kaydet' }).click(); await expect(page.getByText('Yayınlanmamış değişiklik var')).toBeVisible();
  const other = await browser.newPage(); await other.goto(`/magaza/${id}`); await ready(other); await expect(other.locator('#storeModal h1')).toBeVisible(); await expect(other.getByText('Editörün yeni açıklaması')).toHaveCount(0); await page.getByRole('button', { name: 'Değişikliği yayınla' }).click(); await expect(page.getByText('Yayınlandı.', { exact: true })).toBeVisible(); await other.reload(); await expect(other.locator('#storeModal').getByText('Editörün yeni açıklaması').first()).toBeVisible(); await other.close();
  expect((await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]!.html}`)).toEqual([]);
});

test('PWA: çevrimdışı açılış, eski önbellek temizliği, özel sayfa saklanmaz', async ({ page, context }) => {
  await page.goto('/robots.txt'); await page.evaluate(async () => { await caches.open('vitrintr-v3.2-cache'); await caches.open('baska-uygulama'); });
  await open(page, '/'); await page.evaluate(() => navigator.serviceWorker.ready); await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true); const keys = await page.evaluate(() => caches.keys()); expect(keys).not.toContain('vitrintr-v3.2-cache'); expect(keys).toContain('baska-uygulama');
  await open(page, '/magaza/n11'); await open(page, '/hesap'); await page.waitForTimeout(300); await context.setOffline(true);
  await page.goto('/magaza/n11'); await expect(page.locator('#storeModal h1')).toHaveText('n11'); await expect(page.locator('#offlineBar')).toContainText('tarihli kopyadır'); expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Inter');
  await page.goto('/?kaynak=uygulama'); await expect(page.locator('#storesGrid article').first()).toBeVisible(); await page.goto('/hesap'); await expect(page.getByText('Bağlantı yok', { exact: true })).toBeVisible(); await page.goto('/magaza/trendyol'); await expect(page.locator('#storeModal h1')).toHaveText('Trendyol');
  expect(await page.evaluate(() => fetch('/api/v1/time').then(() => 'yanit', () => 'hata'))).toBe('hata'); await context.setOffline(false); await page.goto('/magaza/trendyol'); await expect(page.locator('#storeModal h1')).toHaveText('Trendyol'); await expect(page.locator('#offlineBar')).toBeHidden();
  const m = await (await page.request.get('/manifest.webmanifest')).json(); for (const x of [...m.icons.map((i: { src: string }) => i.src), ...m.shortcuts.map((s: { url: string }) => s.url)]) expect((await page.request.get(x)).status()).toBe(200);
});

test('PWA: yeni sürüm sorarak yüklenir, form korunur', async ({ page }) => {
  await open(page, '/iletisim'); await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true); await page.getByLabel('Mesaj', { exact: true }).fill('Yarım kalan mesaj');
  await page.evaluate(() => navigator.serviceWorker.register('/sw.js?surum=2')); // aynı kapsamda ikinci sürüm
  await expect(page.locator('#toast')).toContainText('Yeni sürüm hazır'); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue('Yarım kalan mesaj'); await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Yenile' }).click()]); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue('Yarım kalan mesaj');
});

for (const width of [320, 390, 768, 1440]) for (const dark of [false, true]) test(`taşma ve erişilebilirlik ${width}px ${dark ? 'koyu' : 'açık'}`, async ({ browser }) => {
  test.setTimeout(60_000); const ctx = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: dark ? 'dark' : 'light', baseURL: 'http://localhost:3199' }); await ctx.route(/^https:\/\//, (r) => r.fulfill({ body: PHOTO, contentType: 'image/png' })); const page = await ctx.newPage(), errors: string[] = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const pre = dark ? '/en' : ''; for (const u of ['', '/magazalar?q=moda&odeme=troy', '/magaza/hepsiburada?sepet=1200', '/firsatlar', '/firsat/hepsiburada-teknolojide-20-indirim', '/karsilastir?m=trendyol,hepsiburada,teknosa,n11', '/hesap', '/iletisim', '/kayit']) {
    await open(page, (pre + u) || '/'); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${u} taşma`).toBeLessThanOrEqual(0);
    const v = (await new AxeBuilder({ page: page as never }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.flatMap((x) => x.nodes.map((n) => ({ ...x, nodes: [n] }))).slice(0, 8).map((x) => `${u} ${x.id}: ${x.nodes[0]!.html.slice(0, 160)} ${x.nodes[0]!.failureSummary?.slice(0, 180)}`); expect(v).toEqual([]);
  } expect(errors).toEqual([]); await ctx.close();
});

test('mobil: sekmeler, giriş penceresi odağı ve bildirim formu @mobil', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 390, height: 800 }); await open(page, '/'); const nav = page.locator('#mobileBottomNav');
  await nav.locator('[data-mob-tab=favorites]').click(); await expect(page).toHaveURL(/favoriler$/); await expect(page.locator('#emptyState')).toContainText('Henüz favoriniz yok');
  const acc = nav.locator('[data-mob-tab=account]'); await acc.click(); await expect(page.locator('#loginEmail')).toBeFocused(); await page.locator('#loginEmail').fill('demo-uye@example.com'); await page.locator('#loginPass').fill('yanlis-parola'); await page.locator('#loginForm button[type=submit]').click(); await expect(page.locator('#loginErr')).toContainText('hatalı'); await page.keyboard.press('Escape'); await expect(page.locator('#authModal')).toBeHidden(); await expect(acc).toBeFocused();
  await open(page, '/magaza/n11'); await page.locator('[data-action=open-report]').click(); await page.locator('#repNote').fill('İade süresi sayfada farklı görünüyor.'); await page.locator('#reportForm button[type=submit]').click(); await expect(page.locator('#toast')).toContainText(/Takip numarası: \S+/); await expect(page.locator('#storeModal')).toBeVisible();
});
test('ana sayfadan giriş, yorum onaya düşer ve çıkış', async ({ page }) => {
  await open(page, '/magaza/teknosa'); await page.locator('#storeModal [data-action=open-auth][data-tab=login]').click(); await page.locator('#loginEmail').fill('demo-uye2@example.com'); await page.locator('#loginPass').fill(PASS); await page.locator('#loginPass').press('Enter'); await expect(page.locator('#authModal')).toBeHidden();
  await page.locator('[data-action=select-star][data-value="4"]').click(); await page.locator('#revText').fill('Sipariş zamanında geldi, paket düzgündü.'); await page.locator('#storeModal [data-form=review] button[type=submit]').click(); await expect(page.locator('#storeModal')).toContainText('Onay bekliyor'); await expect(page.locator('#storeModal')).toContainText('Henüz değerlendirme yok');
  await page.keyboard.press('Escape'); await page.locator('#userMenuBtn').click(); await page.locator('#userDropdown [data-action=logout]').click(); await expect(page.locator('#guestControls')).toBeVisible();
});
test('iletişim penceresi takip numarası verir', async ({ page }) => {
  await open(page, '/'); await page.locator('header [data-action=open-contact]').click(); await page.locator('#cMsg').fill('Merhaba, bir önerim var.'); await page.locator('#contactForm button[type=submit]').click(); await expect(page.locator('#contactSuccessBox')).toBeVisible(); const ref = (await page.locator('#contactRef').textContent())!; expect(ref.length).toBeGreaterThan(5); await page.locator('#contactTrackLink').click(); await expect(page.getByText(ref).first()).toBeVisible();
});
test('JavaScript kapalıyken arama, filtre ve karşılaştırma çalışır', async ({ browser }) => {
  const c = await browser.newContext({ javaScriptEnabled: false, baseURL: 'http://localhost:3199', viewport: { width: 1200, height: 900 } }), p = await c.newPage(); await p.goto('/'); await p.locator('.hero input').fill('n11'); await p.locator('.hero button').click(); await expect(p.locator('[data-store=n11]')).toBeVisible(); await p.goto('/magazalar'); await p.getByLabel('TROY').check(); await p.getByRole('button', { name: 'Uygula' }).click(); await expect(p).toHaveURL(/odeme=troy/); await p.goto('/karsilastir?m=n11'); await p.locator('noscript select, .addcmp select').first().selectOption('trendyol'); await p.getByRole('button', { name: 'Ekle' }).click(); await expect(p.locator('.cmp-table')).toBeVisible(); await c.close();
});
