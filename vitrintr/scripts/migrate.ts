import { loadConfig, loadDotEnv } from '../src/server/config.ts';
import { openDb, migrate } from '../src/server/db.ts';
loadDotEnv();
const cfg = loadConfig();
const db = openDb(cfg.databasePath);
const applied = migrate(db);
console.log(applied.length ? `Uygulandı: ${applied.join(', ')}` : 'Şema güncel.');
db.close();
