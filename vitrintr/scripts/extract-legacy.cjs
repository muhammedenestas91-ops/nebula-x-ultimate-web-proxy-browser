// v3.2 tek dosyalık paketteki window.VitrinData nesnesini data/legacy-catalog.json dosyasına çıkarır.
// Kullanım: node scripts/extract-legacy.cjs  (yalnızca kaynak arşiv değişirse gerekir)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'legacy/v3.2-standalone.html'), 'utf8');
const start = html.indexOf('window.VitrinData = {');
const code = html.slice(start, html.indexOf('</script>', start));
const sandbox = { window: {} };
vm.runInNewContext(code, sandbox, { timeout: 5000 });
const D = sandbox.window.VitrinData;
const out = {
  schema: 'vitrintr-legacy-1',
  note: 'v3.2 başlangıç verisi. Hiçbir koşul doğrulanmamıştır; üretimde editör incelemesine gider. demoDeals yalnızca demo ortamında yüklenir.',
  categories: D.DEFAULT_CATEGORIES, stores: D.DEFAULT_STORES, demoDeals: D.DEFAULT_DEALS,
};
fs.writeFileSync(path.join(root, 'data/legacy-catalog.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`${out.categories.length} kategori, ${out.stores.length} mağaza, ${out.demoDeals.length} demo kampanya`);
