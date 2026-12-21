// Gerçek veri: v3.2 kataloğunu editör inceleme kuyruğuna alır. Hiçbir kaydı yayınlamaz.
import { loadConfig } from '../src/server/config.ts';
import { importLegacy } from '../src/server/legacy.ts';
import { legacyFile, openDb } from './lib.ts';
const c = loadConfig({ ...process.env, APP_ENV: process.env.APP_ENV || 'development' });
if (c.env === 'demo') throw new Error('Demo veritabanı için npm run seed:demo kullanın.');
const { db, close } = await openDb(c);
const r = importLegacy(db, legacyFile(), Date.now());
console.log(`Veritabanı: ${c.dbPath}`);
console.table({ kategori: r.categories, mağaza: r.stores });
console.log(r.issues.length ? r.issues : 'Sorunlu kayıt yok.');
console.log(`Yayındaki mağaza: ${r.published} (yayın yalnızca editör onayıyla olur)`);
close();
