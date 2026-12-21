// Erişilebilirlik (axe, WCAG 2.2 AA kuralları), 320px genişlik ve koyu tema denetimi.
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const PAGES = ['/', '/ara?q=kulakl%C4%B1k', '/magaza/vatan', '/firsatlar', '/karsilastir?m=vatan,teknosa,mediamarkt', '/favoriler', '/hesap', '/iletisim', '/gizlilik', '/kategori/elektronik'];

for (const theme of ['light', 'dark'] as const) {
  test(`axe: kritik/ciddi ihlal yok (${theme})`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('vt_theme', JSON.stringify(t) === '"dark"' ? 'dark' : 'light'), theme);
    const report: string[] = [];
    for (const p of PAGES) {
      await page.goto(p);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
      for (const v of r.violations.filter((x) => x.impact === 'critical' || x.impact === 'serious')) report.push(`${p} [${v.id}] ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
    }
    expect(report).toEqual([]);
  });
}

test('320px genişlikte yatay taşma yok', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const bad: string[] = [];
  for (const p of PAGES.filter((x) => !x.startsWith('/karsilastir'))) {
    await page.goto(p);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) bad.push(`${p}: +${over}px`);
  }
  expect(bad).toEqual([]);
});

test('Dokunma hedefleri en az 44px (görünür düğme ve bağlantı düğmeleri)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const small: string[] = [];
  for (const p of ['/', '/ara?q=kulakl%C4%B1k', '/firsatlar']) {
    await page.goto(p);
    small.push(...await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('button, .btn, .iconbtn, .bnav__item, input[type=checkbox], input[type=radio]'))
      .filter((el) => el.offsetParent !== null)
      .map((el) => { const target = el.closest('label') ?? el; const r = target.getBoundingClientRect(); return { r, d: (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 30) }; })
      .filter(({ r }) => r.width > 0 && (r.height < 43.5 || r.width < 43.5))
      .map(({ r, d }) => `${location.pathname}: ${d} ${Math.round(r.width)}x${Math.round(r.height)}`)));
  }
  expect(small).toEqual([]);
});
