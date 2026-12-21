// Gerçek veri hattı: v3.2 data.js'ten mağaza/kategori kimlikleri, içerikler ve bağlantılar.
// HİÇBİR kayıt yayınlanmaz: mağazalar editör inceleme kuyruğuna, kampanyalar taslağa girer.
// Kullanım: npm run db:import-legacy -- [yol/data.js]   (varsayılan: legacy/v3.2/data.js)
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { loadConfig, loadDotEnv } from '../src/server/config.ts';
import { openDb, migrate } from '../src/server/db.ts';
import { importLegacy } from '../src/server/legacy-import.ts';

loadDotEnv();
const cfg = loadConfig();
const path = process.argv[2] || 'legacy/v3.2/data.js';
const db = openDb(cfg.databasePath);
migrate(db);
const report = importLegacy(db, readFileSync(path, 'utf8'), new Date().toISOString());
mkdirSync('data', { recursive: true });
const out = `data/import-report-${Date.now()}.json`;
writeFileSync(out, JSON.stringify(report, null, 2));
console.log(`Kategoriler: ${report.categories.inserted} eklendi, ${report.categories.existing} zaten vardı (kaynak ${report.categories.source})`);
console.log(`Mağazalar : ${report.stores.inserted} eklendi (inceleme kuyruğu), ${report.stores.existing} zaten vardı (kaynak ${report.stores.source})`);
console.log(`Kampanyalar: ${report.deals.insertedAsDraft} taslak, ${report.deals.existing} zaten vardı, ${report.deals.rejected} reddedildi`);
console.log(`Yayında: ${report.publishedStores} mağaza, ${report.publishedDeals} kampanya`);
console.log(`Sorunlar: ${report.issues.length}  → ayrıntı: ${out}`);
console.log(`Alınmayan demo/örnek veri: ${JSON.stringify(report.notImported)}`);
db.close();
