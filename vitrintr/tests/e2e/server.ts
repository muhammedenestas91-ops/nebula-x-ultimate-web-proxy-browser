// Uçtan uca testler için sunucu: test modu, sabit saat, geçici veritabanı, yalnızca test ortamında örnek veri.
import { rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../../src/server/config.ts';
import { buildApp } from '../../src/server/app.ts';
import { openDb } from '../../src/server/db.ts';
import { seedDemo } from '../../scripts/seed-demo.ts';

const port = Number(process.env.E2E_PORT || 8091);
// Bağlantı noktasına özel dosya: testler aynı anda birkaç sunucuyla koşabilir.
const dir = join(tmpdir(), 'vitrintr-e2e');
mkdirSync(dir, { recursive: true });
const dbPath = join(dir, `e2e-${port}.sqlite`);
for (const s of ['', '-wal', '-shm']) rmSync(dbPath + s, { force: true });
const cfg = loadConfig({
  APP_MODE: 'test', PORT: String(port), DATABASE_PATH: dbPath, FAKE_NOW: process.env.E2E_NOW || '2026-12-21T09:00:00.000Z',
  PUBLIC_ORIGIN: `http://localhost:${port}`, LOG_LEVEL: 'silent', REQUIRE_STAFF_MFA: 'false',
});
const db = openDb(dbPath);
await seedDemo(db, cfg.fakeNow!, 'e2e-only-staff-pw'); // yalnızca bu geçici test veritabanında
db.close();
const app = await buildApp(cfg);
await app.listen({ host: '127.0.0.1', port });
console.log(`e2e server on ${port}`);
