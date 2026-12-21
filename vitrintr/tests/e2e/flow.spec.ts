// Hedef akış (talimat §1): Kulaklık ara → TROY + ≥14 gün iade → 3 mağaza karşılaştır (yalnız farklar)
// → kampanyanın alt limit/istisnasını oku → kodu kopyala ve mağazaya git → dönüşte durum korunur.
import { test, expect, type Page } from '@playwright/test';

test.beforeEach(async ({ context }) => {
  // Dış sitelere gerçek istek gitmez: mağaza sayfası taklit edilir
  await context.route(/^https:\/\/(?!localhost)/, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Mağaza</title><h1>Mağaza sitesi (test)</h1>' }));
});

async function openFiltersIfMobile(page: Page) {
  const btn = page.locator('[data-open-filters]');
  if (await btn.isVisible()) await btn.click();
}

test('Kulaklık akışı uçtan uca ve dönüşte durum korunur', async ({ page, context, browserName }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);

  // 1) Arama: mağaza sonuçları ile dış arama ayrı
  await page.goto('/');
  await page.getByRole('combobox').first().fill('Kulaklık');
  await page.getByRole('combobox').first().press('Enter');
  await expect(page).toHaveURL(/\/ara\?q=Kulakl%C4%B1k|\/ara\?q=Kulakl%c4%b1k|\/ara\?q=Kulaklık/);
  await expect(page.getByRole('heading', { name: 'Mağaza sonuçları' })).toBeVisible();
  const external = page.locator('.external');
  await expect(external).toBeVisible();
  await expect(external).toContainText('VitrinTR dışındaki');
  await expect(page.locator('#storeResults .store-card').first()).toBeVisible();
  // Dış arama bağlantıları mağaza sonuçlarının içinde değil
  expect(await page.locator('#storeResults .external').count()).toBe(0);

  // 2) Filtre: TROY + en az 14 gün iade
  await openFiltersIfMobile(page);
  const panel = page.locator('#filtersPanel');
  await panel.getByLabel('TROY').check();
  await panel.getByLabel('14 gün ve üzeri').check();
  await expect(panel.locator('[data-apply-count]')).toContainText(/Uygula \(\d+\)/);
  await panel.locator('[data-apply-count]').click();
  await expect(page).toHaveURL(/odeme=troy/);
  await expect(page).toHaveURL(/iade=14/);
  await expect(page.locator('.chips--active')).toContainText('TROY');
  await expect(page.locator('.chips--active')).toContainText('İade ≥ 14 gün');
  const cards = page.locator('#storeResults .store-card');
  expect(await cards.count()).toBeGreaterThanOrEqual(3);
  const filteredUrl = page.url();

  // 3) Üç mağaza seç; 5. seçim engellenir mesajı ayrıca test edilir
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const card = cards.nth(i);
    ids.push((await card.getAttribute('data-store-id'))!);
    await card.locator('[data-compare]').click();
    await expect(card.locator('[data-compare]')).toHaveAttribute('aria-pressed', 'true');
  }
  await expect(page.locator('#compareBar')).toBeVisible();
  await expect(page.locator('#compareCount')).toContainText('3 mağaza seçildi');

  // Durumu korumak için kaydır, sonra karşılaştırmaya git
  await page.evaluate(() => window.scrollTo(0, 600));
  await page.waitForTimeout(300);
  const scrollBefore = await page.evaluate(() => Math.round(window.scrollY));
  await page.locator('#compareGo').click();
  await expect(page).toHaveURL(new RegExp(`/karsilastir\\?m=${ids.join(',')}`));
  const table = page.locator('table.compare');
  await expect(table).toBeVisible();
  const sameRows = table.locator('tbody tr[data-same="1"]');
  const sameCount = await sameRows.count();
  await page.getByLabel('Yalnızca farkları göster').check();
  if (sameCount) await expect(sameRows.first()).toBeHidden();
  await expect(page).toHaveURL(/fark=1/);
  // Bilinmeyen değer avantaj sayılmaz: en iyi işareti yalnız doğrulanmış hücrelerde
  for (const cell of await table.locator('td.is-best').all()) await expect(cell).not.toHaveClass(/is-unknown/);

  // 4) Kampanya: alt limit, üst indirim ve istisna okunur
  await page.goto('/magaza/vatan');
  const deal = page.locator('.deal-card', { hasText: 'Kulaklık ve aksesuarda %20 indirim' });
  await expect(deal).toBeVisible();
  await expect(deal).toContainText('Alt limit');
  await expect(deal).toContainText('1.000');
  await expect(deal).toContainText('En fazla indirim');
  await expect(deal).toContainText('150');
  await expect(deal).toContainText('Outlet ürünleri hariç');

  // 5) Kodu kopyala (harf büyüklüğü korunur) ve mağazaya git (yeni sekme)
  await deal.locator('[data-copy]').click();
  if (browserName === 'chromium') {
    await expect(deal.locator('[data-copy]')).toContainText('Kod kopyalandı');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('VtnKulak150');
  }
  const [popup] = await Promise.all([page.waitForEvent('popup'), deal.getByRole('link', { name: /Mağazaya git/ }).click()]);
  await popup.waitForLoadState();
  expect(new URL(popup.url()).hostname).toMatch(/vatanbilgisayar\.com$/);
  await popup.close();

  // 6) Dönüş: arama sonuçlarına geri gelince sorgu, filtreler, seçimler ve kaydırma korunur
  await page.goBack(); // karşılaştırma
  await page.goBack(); // arama sonuçları
  await expect(page).toHaveURL(filteredUrl);
  await expect(page.locator('.chips--active')).toContainText('TROY');
  await expect(page.getByRole('combobox').first()).toHaveValue('Kulaklık');
  for (const id of ids) await expect(page.locator(`#storeResults [data-compare="${id}"]`)).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBeGreaterThan(Math.max(0, scrollBefore - 80));

  expect(errors, `konsol hataları (${info.project.name})`).toEqual([]);
});

test('Karşılaştırmada 5. seçim engellenir, seçimler korunur', async ({ page }) => {
  await page.goto('/ara?q=elektronik');
  const btns = page.locator('#storeResults [data-compare]');
  expect(await btns.count()).toBeGreaterThanOrEqual(5);
  for (let i = 0; i < 4; i++) await btns.nth(i).click();
  await btns.nth(4).click();
  await expect(page.locator('#toast')).toContainText('En fazla 4 mağaza');
  await expect(btns.nth(4)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#compareCount')).toContainText('4 mağaza seçildi');
});

test('Arama yazım toleransı: İKEA/ikea, çiçek/cicek, hepsibrada', async ({ page }) => {
  for (const [q, expectName] of [['İKEA', 'IKEA'], ['ikea', 'IKEA'], ['hepsibrada', 'Hepsiburada']] as const) {
    await page.goto(`/ara?q=${encodeURIComponent(q)}`);
    await expect(page.locator('#storeResults .store-card').first()).toContainText(expectName);
  }
  await page.goto('/ara?q=cicek');
  const a = await page.locator('#storeResults .store-card').count();
  await page.goto(`/ara?q=${encodeURIComponent('çiçek')}`);
  expect(await page.locator('#storeResults .store-card').count()).toBe(a);
  expect(a).toBeGreaterThan(0);
});

test('Sepet hesabı: 1.200 TL, alt limit 1.000, %20, tavan 150 → 150 TL; 999,99 uygun değil', async ({ page }) => {
  await page.goto('/firsatlar');
  const deal = page.locator('.deal-card', { hasText: 'Kulaklık ve aksesuarda %20 indirim' });
  await deal.locator('[data-calc]').check();
  await page.locator('#calcAmount').fill('1.200');
  await expect(page.locator('#calcResult')).toContainText('150');
  await expect(page.locator('#calcResult')).toContainText('1.050');
  await page.locator('#calcAmount').fill('999,99');
  await expect(page.locator('#calcResult')).toContainText('Alt limite ulaşmak için gereken');
});
