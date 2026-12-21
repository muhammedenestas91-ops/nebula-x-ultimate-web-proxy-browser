// PNG simgeleri public/icons/icon.svg'den üretir (yerel Chromium ile). Çıktılar repoya eklenir; derleme yalnızca kopyalar.
// Çalıştırma: node --import tsx scripts/gen-png-icons.mts
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'public', 'icons');
const svg = readFileSync(join(dir, 'icon.svg'), 'utf8');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const glyph = inner.replace(/<rect[^>]*\/>/, '');

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });
async function render(name: string, w: number, h: number, html: string) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<!doctype html><html><body style="margin:0">${html}</body></html>`);
  writeFileSync(join(dir, name), await page.screenshot({ type: 'png', omitBackground: true, clip: { x: 0, y: 0, width: w, height: h } }));
  console.log('yazıldı', name);
}
const plain = (s: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${s}" height="${s}" style="display:block">${inner}</svg>`;
// Maskable: güvenli alan için kenarlarda boşluk, tam dolu arka plan
const maskable = (s: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-8 -8 48 48" width="${s}" height="${s}" style="display:block;background:#C8102E">${glyph}</svg>`;
// Apple: köşe yuvarlatmayı sistem yapar; düz kare
const apple = (s: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 38 38" width="${s}" height="${s}" style="display:block;background:#C8102E">${glyph}</svg>`;

await render('favicon-32.png', 32, 32, plain(32));
await render('icon-192.png', 192, 192, plain(192));
await render('icon-512.png', 512, 512, plain(512));
await render('maskable-512.png', 512, 512, maskable(512));
await render('apple-touch-icon.png', 180, 180, apple(180));
await render('og-1200x630.png', 1200, 630, `<div style="width:1200px;height:630px;display:flex;align-items:center;gap:48px;padding:0 96px;box-sizing:border-box;background:#fff;font-family:system-ui,sans-serif">
  ${plain(200)}<div><div style="font-size:96px;font-weight:800;color:#15181d">Vitrin<span style="color:#C8102E">TR</span></div>
  <div style="font-size:40px;color:#545b66;margin-top:12px">Türkiye online mağaza rehberi</div></div></div>`);
await browser.close();
