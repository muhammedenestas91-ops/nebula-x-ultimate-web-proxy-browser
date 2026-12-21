// DEMO VERİSİ: koşullar gerçek değildir. Yalnızca APP_ENV=demo/test ve ayrı dosyayla çalışır.
import { existsSync, rmSync } from 'node:fs';
import { loadConfig, type Config } from '../src/server/config.ts';
import { seedDemo } from '../src/server/demo.ts';
import { legacyFile, openDb } from './lib.ts';
const c: Config = loadConfig({ ...process.env, APP_ENV: 'demo', DATABASE_PATH: process.env.DEMO_DATABASE_PATH || 'var/demo.sqlite' });
for (const s of ['', '-wal', '-shm']) if (existsSync(c.dbPath + s)) rmSync(c.dbPath + s);
const { db, auth, close } = await openDb(c);
const r = await seedDemo(db, auth, legacyFile(), Date.now());
console.log(`Demo hazır: ${c.dbPath}`, r);
close();
