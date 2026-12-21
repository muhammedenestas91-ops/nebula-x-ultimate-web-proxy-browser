// public/icons altındaki PNG dosyalarını üretir. Kullanım: node scripts/make-icons.cjs (Playwright gerekir)
const { chromium } = require('@playwright/test'); const path = require('path'), fs = require('fs');
const out = path.join(__dirname, '../public/icons'); fs.mkdirSync(out, { recursive: true });
const mark = (s) => `<svg width="${s}" height="${s}" viewBox="0 0 64 64"><path d="M14 18 L28 48 Q32 55 36 48 L50 18" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="32" cy="19" r="5" fill="#fff"/></svg>`;
(async () => { const b = await chromium.launch();
  const shot = async (n, w, h, html) => { const p = await b.newPage({ viewport: { width: w, height: h } }); await p.setContent(`<style>*{margin:0}body{width:${w}px;height:${h}px;display:grid;place-items:center;font-family:sans-serif}</style>${html}`); await p.screenshot({ path: path.join(out, n), omitBackground: true }); await p.close(); };
  for (const s of [192, 512]) await shot(`icon-${s}.png`, s, s, `<div style="width:${s}px;height:${s}px;border-radius:22%;background:#d62839;display:grid;place-items:center">${mark(s * .72)}</div>`);
  await shot('maskable-512.png', 512, 512, `<div style="width:512px;height:512px;background:#d62839;display:grid;place-items:center">${mark(300)}</div>`);
  await shot('apple-touch-icon.png', 180, 180, `<div style="width:180px;height:180px;background:#d62839;display:grid;place-items:center">${mark(120)}</div>`);
  await shot('og.png', 1200, 630, `<div style="width:1200px;height:630px;background:#fff;display:flex;align-items:center;gap:50px;padding:90px;box-sizing:border-box"><div style="border-radius:22%;background:#d62839;width:230px;height:230px;flex:none;display:grid;place-items:center">${mark(165)}</div><div><b style="font-size:96px;color:#111827">Vitrin<span style="color:#d62839">TR</span></b><p style="font-size:40px;color:#4b5563">Mağaza koşullarını kaynağıyla karşılaştır</p></div></div>`);
  await b.close(); })();
