// Gerçek veri hattı: yönetim panelinde yapılan değişiklik ikinci (anonim) tarayıcıda görünür.
import { test, expect } from '@playwright/test';

test('Editör bilgi doğrular → ikinci tarayıcı görür; yetkisiz kullanıcı panele giremez', async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  admin.on('pageerror', (e) => errors.push(e.message));
  await admin.goto('/hesap?sonra=/yonetim');
  await admin.locator('#liEmail').fill('editor@demo.invalid');
  await admin.locator('#liPw').fill('e2e-only-staff-pw');
  await admin.locator('form[data-auth="login"] button[type=submit]').click();
  await expect(admin).toHaveURL(/\/yonetim/);
  await expect(admin.getByRole('heading', { name: 'Yönetim paneli' })).toBeVisible();
  // Editör kullanıcı yönetimi sekmesini görmez
  await expect(admin.getByRole('link', { name: 'Kullanıcılar' })).toHaveCount(0);

  await admin.goto('/yonetim#magazalar/vatan');
  await expect(admin.getByRole('heading', { name: 'Vatan Bilgisayar' })).toBeVisible();
  const box = admin.locator('details.fact-admin', { hasText: 'Taksit' });
  await box.locator('summary').click();
  if (!(await box.locator('input[name=maxCount]').isVisible())) await box.locator('summary').click();
  await box.locator('input[name=maxCount]').fill('12');
  await box.locator('input[name=sourceUrl]').fill('https://www.vatanbilgisayar.com/taksit-secenekleri');
  await box.getByRole('button', { name: 'Kontrol ettim, doğrula' }).click();
  await expect(admin.locator('#toast')).toContainText('kaydedildi');

  const visitor = await (await browser.newContext()).newPage();
  await visitor.goto('/magaza/vatan');
  await expect(visitor.locator('.fact[data-field="installments"]')).toContainText('12');
  // Üye yönetim API'sine erişemez
  const r = await visitor.request.get('/api/v1/admin/overview');
  expect([401, 403]).toContain(r.status());
  expect(errors).toEqual([]);
});
