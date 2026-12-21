import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { totp } from '../helpers.ts';
const ready = (p: Page) => p.waitForSelector('html[data-ready]');
const open = async (p: Page, u: string) => { await p.goto(u); await ready(p); };
const PASS = 'demo-parola-2026';

test('hedef akış: ara, süz, karşılaştır, kupon kopyala, mağazaya geç, geri dön @mobil', async ({ page, context, isMobile }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await context.route(/^https:\/\//, (r) => r.fulfill({ body: 'dis site' }));
  await open(page, '/'); await page.locator('.hero input').fill('elektronik'); await page.locator('.hero button').click(); await ready(page);
  await expect(page.getByRole('heading', { name: /dış sitede aç/ })).toBeVisible();
  if (isMobile) await page.getByRole('button', { name: /Filtreler/ }).click();
  await page.getByLabel('TROY').check(); await page.getByLabel('İade süresi').selectOption('14');
  await expect(page).toHaveURL(/odeme=troy&iade=14/); if (isMobile) await page.getByRole('button', { name: /mağazayı göster/ }).click();
  await expect(page.locator('#results')).not.toHaveAttribute('aria-busy', 'true');
  const total = await page.locator('#results').getAttribute('data-total');
  for (const id of ['hepsiburada', 'trendyol', 'teknosa']) { const b = page.locator(`[data-compare="${id}"]`); if (await b.count()) await b.click(); }
  while (await page.locator('[data-compare][aria-pressed=true]').count() < 3) await page.locator('[data-compare][aria-pressed=false]').first().click();
  const y = await page.evaluate(() => scrollY), url = page.url();
  await page.locator('#comparebar a').click(); await ready(page); await expect(page.locator('.cmp-table thead th')).toHaveCount(4);
  const rows = await page.locator('.cmp-table tbody tr').count(); await page.getByRole('button', { name: 'Yalnız farklar' }).click(); await ready(page); expect(await page.locator('.cmp-table tbody tr').count()).toBeLessThanOrEqual(rows);
  await page.goBack(); await page.goBack(); await ready(page); expect(page.url()).toBe(url); await expect(page.locator('#results')).toHaveAttribute('data-total', total!); await expect(page.locator('[data-compare][aria-pressed=true]')).toHaveCount(3); await expect(page.getByLabel('TROY')).toBeChecked();
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(y - 60);
  await open(page, '/firsatlar'); await page.getByRole('link', { name: 'Teknolojide %20 indirim' }).click(); await ready(page);
  await expect(page.getByText('1.000 TL', { exact: true })).toBeVisible(); await expect(page.getByText(/Altın, hediye kartı/)).toBeVisible();
  await page.getByRole('button', { name: /kopyala/ }).click(); await expect(page.locator('#toast')).toContainText('kopyalandı'); expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('DemoTekno20');
  const [shop] = await Promise.all([context.waitForEvent('page'), page.locator('.actions a').click()]); expect(new URL(shop.url()).hostname).toBe('www.hepsiburada.com'); await shop.close(); await expect(page.locator('code')).toHaveText('DemoTekno20');
});

test('sepet hesabı ekranda; geçersiz tutar', async ({ page }) => {
  await open(page, '/magaza/hepsiburada'); const i = page.getByLabel(/Uygun sepet tutarı/); await i.fill('1.200'); await i.press('Enter'); await expect(page.locator('[data-saving]')).toHaveText('150 TL'); await expect(page.locator('[data-subtotal]')).toHaveText('1.050 TL');
  await page.getByLabel(/Uygun sepet tutarı/).fill('999,99'); await page.keyboard.press('Enter'); await expect(page.locator('#basket')).toContainText('0,01 TL kaldı'); await page.getByLabel(/Uygun sepet tutarı/).fill('abc'); await page.keyboard.press('Enter'); await expect(page.locator('#basket-err')).toBeVisible();
});

test('pano izni yoksa kod seçilir', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('yok')) } }));
  await open(page, '/firsatlar'); await page.locator('[data-copy="DEMO100"]').click(); await expect(page.locator('#toast')).toContainText('elle kopyalayın'); expect(await page.evaluate(() => getSelection()!.toString())).toBe('DEMO100');
});

test('klavye ile öneri, Esc ve beşinci seçim', async ({ page }) => {
  await open(page, '/'); const i = page.locator('.hero input'); await i.fill('hepsibrada'); await expect(page.getByRole('option').first()).toContainText('Hepsiburada'); await i.press('ArrowDown'); await expect(i).toHaveAttribute('aria-activedescendant', /-0$/); await i.press('Escape'); await expect(page.getByRole('listbox')).toBeHidden();
  await i.fill('trendyo'); await expect(page.getByRole('option').first()).toBeVisible(); await i.press('ArrowDown'); await i.press('Enter'); await expect(page).toHaveURL(/\/magaza\/trendyol$/);
  await open(page, '/magazalar'); for (let k = 0; k < 5; k++) await page.locator('[data-compare]').nth(k).click(); await expect(page.locator('#toast')).toContainText('En çok 4'); await expect(page.locator('[data-compare][aria-pressed=true]')).toHaveCount(4);
});

test('kart düğmeleri kartı açmaz; favori yenilemede kalır; dil sorguyu korur', async ({ page }) => {
  await open(page, '/magazalar?q=trendyol'); await page.locator('[data-fav=trendyol]').click(); await expect(page).toHaveURL(/magazalar/); await open(page, '/favoriler'); await expect(page.locator('[data-store=trendyol]')).toBeVisible();
  await open(page, '/magazalar?q=trendyol&odeme=troy'); await page.getByRole('link', { name: 'English' }).click(); await expect(page).toHaveURL(/\/en\/magazalar\?q=trendyol&odeme=troy/); await ready(page); await expect(page.getByLabel('TROY')).toBeChecked(); await expect(page.locator('.count')).toContainText('1 store');
});

test('sayfa açıkken kampanya süresi dolar', async ({ page }) => {
  let shift = 0; await page.route('**/api/v1/time', async (r) => r.fulfill({ json: { now: Date.now() + shift } }));
  await open(page, '/firsatlar'); await expect(page.locator('[data-copy=DEMO100]')).toBeVisible(); shift = 2 * 86_400_000; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await expect(page.locator('[data-copy=DEMO100]')).toHaveCount(0); await expect(page.locator('.expired').first()).toContainText('süresi doldu'); await expect(page.locator('[data-copy=DemoTekno20]')).toBeVisible();
});

test('form: ağ kesilince metin kalır, tekrar denemede tek kayıt', async ({ page }) => {
  await open(page, '/iletisim'); await page.getByLabel('Mesaj', { exact: true }).fill('Kargo bilgisi güncel değil gibi.'); let refs: string[] = [];
  await page.route('**/api/v1/tickets', async (r) => { const x = await r.fetch(); refs.push((await x.json()).ref); await r.abort(); }, { times: 1 });
  await page.getByRole('button', { name: 'Gönder' }).click(); await expect(page.getByRole('alert')).toContainText('Bağlantı kurulamadı'); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue(/Kargo bilgisi/); await page.reload(); await ready(page); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue(/Kargo bilgisi/);
  await page.getByRole('button', { name: 'Gönder' }).click(); await expect(page.locator('[data-ticket-done] b')).toHaveText(refs[0]!);
});

test('v3.2 verisi: tercihler taşınır, eski yönetici oturumu geçersizdir, eski adresler açılır', async ({ page }) => {
  await page.goto('/robots.txt'); await page.evaluate(() => { const s = (k: string, v: unknown) => localStorage.setItem('vitrintr_v3_' + k, JSON.stringify(v)); s('users', [{ id: 'u1', email: 'a@b.c', role: 'admin', passHash: 'x', favorites: ['trendyol', 'n11'] }]); s('session', 'u1'); s('theme', 'dark'); s('compareIds', ['trendyol', 'hepsiburada']); });
  await open(page, '/hesap'); await expect(page.getByText('Üyelik isteğe bağlı')).toBeVisible(); await expect(page.locator('html')).toHaveClass(/dark/); expect(await page.evaluate(() => [localStorage.getItem('vitrintr:favs'), JSON.parse(localStorage.getItem('vitrintr:compare')!).map((x: { name: string }) => x.name)])).toEqual(['["trendyol","n11"]', ['Trendyol', 'Hepsiburada']]);
  await page.goto('/yonetim'); await expect(page).toHaveURL(/giris/);
  for (const [h, u] of [['#magaza/trendyol', /\/magaza\/trendyol$/], ['#ara/kahve%20makinesi', /\/magazalar\?q=kahve/], ['#kategori/moda', /\/kategori\/moda$/], ['#firsatlar', /\/firsatlar$/]] as const) { await page.goto('about:blank'); await page.goto('/' + h); await expect(page).toHaveURL(u); }
});

test('hesap: favori birleştirme ve yöneticinin 2 adımlı girişi, ikinci tarayıcıya yayın', async ({ page, browser }) => {
  await open(page, '/magazalar?q=n11'); await page.locator('[data-fav=n11]').click();
  const login = async (id: string) => { await open(page, '/giris'); await page.getByLabel('E-posta').fill(`${id}@example.com`); await page.getByLabel('Parola').fill(PASS); await page.getByRole('button', { name: 'Giriş yap' }).click(); };
  await login('demo-uye'); await expect(page).toHaveURL(/hesap/); await expect(page.getByRole('link', { name: 'Favoriler (1)' })).toBeVisible(); expect(await page.evaluate(() => localStorage.getItem('vitrintr:favs'))).toBeNull(); await page.getByRole('button', { name: 'Çıkış yap' }).click(); await page.waitForURL('/');
  await login('demo-yonetici'); await page.getByLabel('Başlamak için parolanız').fill(PASS); await page.getByRole('button', { name: 'Kurulumu başlat' }).click(); await expect(page.getByAltText('Kurulum kare kodu')).toBeVisible(); const secret = (await page.locator('[data-secret]').textContent())!; await page.getByLabel(/6 haneli kod/).fill(totp(secret)); await page.getByRole('button', { name: 'Doğrula ve aç' }).click(); await expect(page.getByText('Açık. Girişte')).toBeVisible();
  await page.getByRole('button', { name: 'Çıkış yap' }).click(); await page.waitForURL('/'); await login('demo-yonetici'); await page.getByLabel(/6 haneli kod/).fill(totp(secret)); await page.getByRole('button', { name: 'Doğrula', exact: true }).click(); await expect(page).toHaveURL(/hesap/);
  await page.goto('/yonetim/magazalar/vatan'); if (await page.getByText('bulunamadı').count()) await page.goto('/yonetim/magazalar/itopya'); const id = page.url().split('/').pop()!; await page.getByLabel('Açıklama (TR)').fill('Editörün yeni açıklaması'); await page.getByRole('button', { name: 'Taslak olarak kaydet' }).click(); await expect(page.getByText('Yayınlanmamış değişiklik var')).toBeVisible();
  const other = await browser.newPage(); await other.goto(`/magaza/${id}`); await expect(other.getByText('Editörün yeni açıklaması')).toHaveCount(0); await page.getByRole('button', { name: 'Değişikliği yayınla' }).click(); await expect(page.getByText('Yayınlandı.', { exact: true })).toBeVisible(); await other.reload(); await expect(other.getByText('Editörün yeni açıklaması')).toBeVisible(); await other.close();
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]!.html}`)).toEqual([]);
});

test('PWA: çevrimdışı açılış, eski önbellek temizliği, özel sayfa saklanmaz', async ({ page, context }) => {
  await page.goto('/robots.txt'); await page.evaluate(async () => { await caches.open('vitrintr-v3.2-cache'); await caches.open('baska-uygulama'); });
  await open(page, '/'); await page.evaluate(() => navigator.serviceWorker.ready); await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true); const keys = await page.evaluate(() => caches.keys()); expect(keys).not.toContain('vitrintr-v3.2-cache'); expect(keys).toContain('baska-uygulama');
  await open(page, '/magaza/n11'); await open(page, '/hesap'); await page.waitForTimeout(300); await context.setOffline(true);
  await page.goto('/magaza/n11'); await expect(page.locator('h1')).toHaveText('n11'); await expect(page.locator('#offline')).toContainText('tarihli kopyadır'); expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain('Inter');
  await page.goto('/?kaynak=uygulama'); await expect(page.locator('.hero')).toBeVisible(); await page.goto('/hesap'); await expect(page.getByText('Bağlantı yok', { exact: true })).toBeVisible(); await page.goto('/magaza/trendyol'); await expect(page.getByText(/daha önce açılmadığı/)).toBeVisible();
  expect(await page.evaluate(() => fetch('/api/v1/time').then(() => 'yanit', () => 'hata'))).toBe('hata'); await context.setOffline(false); await page.goto('/magaza/trendyol'); await expect(page.locator('h1')).toHaveText('Trendyol'); await expect(page.locator('#offline')).toBeHidden();
  const m = await (await page.request.get('/manifest.webmanifest')).json(); for (const x of [...m.icons.map((i: { src: string }) => i.src), ...m.shortcuts.map((s: { url: string }) => s.url)]) expect((await page.request.get(x)).status()).toBe(200);
});

test('PWA: yeni sürüm sorarak yüklenir, form korunur', async ({ page }) => {
  await open(page, '/iletisim'); await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true); await page.getByLabel('Mesaj', { exact: true }).fill('Yarım kalan mesaj');
  const js = await (await page.request.get('/sw.js')).text(); await page.context().route('**/sw.js', (r) => r.fulfill({ body: js + '\n// v2', contentType: 'text/javascript' })); await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r!.update(); });
  await expect(page.locator('#toast')).toContainText('Yeni sürüm hazır'); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue('Yarım kalan mesaj'); await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Yenile' }).click()]); await expect(page.getByLabel('Mesaj', { exact: true })).toHaveValue('Yarım kalan mesaj');
});

for (const width of [320, 390, 768, 1440]) for (const dark of [false, true]) test(`taşma ve erişilebilirlik ${width}px ${dark ? 'koyu' : 'açık'}`, async ({ browser }) => {
  test.setTimeout(60_000); const page = await browser.newPage({ viewport: { width, height: 800 }, colorScheme: dark ? 'dark' : 'light', baseURL: 'http://localhost:3199' }), errors: string[] = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const pre = dark ? '/en' : ''; for (const u of ['', '/magazalar?q=moda&odeme=troy', '/magaza/hepsiburada?sepet=1200', '/firsatlar', '/firsat/hepsiburada-teknolojide-20-indirim', '/karsilastir?m=trendyol,hepsiburada,teknosa,n11', '/hesap', '/iletisim', '/kayit']) {
    await open(page, (pre + u) || '/'); expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${u} taşma`).toBeLessThanOrEqual(0);
    const v = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze()).violations.map((x) => `${u} ${x.id}: ${x.nodes[0]!.html.slice(0, 160)}`); expect(v).toEqual([]);
  } expect(errors).toEqual([]); await page.close();
});

test('mobil filtre paneli: odak, Esc ve odak iadesi @mobil', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 390, height: 800 }); await open(page, '/magazalar'); const b = page.getByRole('button', { name: 'Filtreler', exact: true }); await b.click(); await expect(page.getByRole('dialog')).toBeVisible(); await expect(page.locator('[data-filters-close]')).toBeFocused(); await page.keyboard.press('Shift+Tab'); expect(await page.evaluate(() => Boolean(document.activeElement!.closest('#filters')))).toBe(true); await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(b).toBeFocused();
});
test('JavaScript kapalıyken arama, filtre ve karşılaştırma çalışır', async ({ browser }) => {
  const c = await browser.newContext({ javaScriptEnabled: false, baseURL: 'http://localhost:3199', viewport: { width: 1200, height: 900 } }), p = await c.newPage(); await p.goto('/'); await p.locator('.hero input').fill('n11'); await p.locator('.hero button').click(); await expect(p.locator('[data-store=n11]')).toBeVisible(); await p.goto('/magazalar'); await p.getByLabel('TROY').check(); await p.getByRole('button', { name: 'Uygula' }).click(); await expect(p).toHaveURL(/odeme=troy/); await p.goto('/karsilastir?m=n11'); await p.locator('select').selectOption('trendyol'); await p.getByRole('button', { name: 'Ekle' }).click(); await expect(p.locator('.cmp-table')).toBeVisible(); await c.close();
});
