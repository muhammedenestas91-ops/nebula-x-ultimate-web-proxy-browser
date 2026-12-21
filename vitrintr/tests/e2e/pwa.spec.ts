// PWA: manifest ve simgeler; service worker kurulur; çevrimdışıyken daha önce açılan sayfa ve çevrimdışı uyarısı görünür.
import { test, expect } from '@playwright/test';

test('manifest ve PNG simgeler geçerli', async ({ request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json();
  expect(m.start_url).toBeTruthy();
  for (const i of m.icons) {
    const r = await request.get(i.src);
    expect(r.status(), i.src).toBe(200);
    expect(r.headers()['content-type']).toBe('image/png');
  }
  expect(m.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);
});

test('service worker: çevrimdışıyken önceden açılan sayfa açılır, API önbelleğe alınmaz', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium');
  // Test modunda uygulama SW kaydetmez; burada açıkça kaydedilir
  await page.goto('/');
  await page.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
  await page.reload();
  await page.goto('/magaza/vatan');
  await expect(page.locator('h1')).toContainText('Vatan');
  const keys = await page.evaluate(async () => { const out: string[] = []; for (const k of await caches.keys()) { const c = await caches.open(k); out.push(...(await c.keys()).map((r) => new URL(r.url).pathname)); } return out; });
  expect(keys.some((k) => k.startsWith('/api/'))).toBe(false);
  expect(keys).toContain('/magaza/vatan');
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('h1')).toContainText('Vatan');
  await expect(page.locator('#offlineBanner')).toBeVisible();
  await page.goto('/kategori/hic-acilmamis-sayfa').catch(() => {});
  await expect(page.locator('body')).toContainText(/Çevrimdışı|Vatan|VitrinTR/);
  await context.setOffline(false);
});
