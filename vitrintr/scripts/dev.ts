// Tek komutla yerel çalıştırma: npm run dev
// - İstemci derlenir (geliştirme modunda),
// - veritabanı göçleri uygulanır,
// - APP_MODE=demo ise (varsayılan) ve veritabanı boşsa v3.2 verisi içe aktarılıp DEMO verisi yüklenir,
// - sunucu başlatılır.
// Demo personel şifresi DEMO_STAFF_PASSWORD'dan alınır; yoksa rastgele üretilip yalnızca data/demo-credentials.txt'ye yazılır (repoya girmez).
import { spawnSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const { loadDotEnv } = await import('../src/server/config.ts');
loadDotEnv();
process.env.APP_MODE ||= 'demo';
process.env.DATABASE_PATH ||= process.env.APP_MODE === 'demo' ? 'data/demo.sqlite' : 'data/vitrintr.sqlite';
mkdirSync('data', { recursive: true });

const r = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/build.ts', '--dev'], { stdio: 'inherit' });
if (r.status !== 0) process.exit(r.status ?? 1);

const { loadConfig } = await import('../src/server/config.ts');
const { openDb, migrate, get } = await import('../src/server/db.ts');
const cfg = loadConfig();
const db = openDb(cfg.databasePath);
migrate(db);
if (cfg.mode === 'demo' && !get(db, 'SELECT 1 FROM stores LIMIT 1')) {
  let pw = process.env.DEMO_STAFF_PASSWORD;
  if (!pw) {
    const credFile = 'data/demo-credentials.txt';
    pw = existsSync(credFile) ? readFileSync(credFile, 'utf8').match(/şifre: (\S+)/)?.[1] : undefined;
    if (!pw) {
      pw = randomBytes(12).toString('base64url');
      writeFileSync(credFile, `YEREL DEMO hesapları (yalnızca bu bilgisayar; üretimde kullanılmaz)\nadmin@demo.invalid, editor@demo.invalid, moderator@demo.invalid, uye@demo.invalid, uye2@demo.invalid\nşifre: ${pw}\n`, { mode: 0o600 });
    }
    console.log(`Demo hesap bilgileri: ${credFile}`);
  }
  const { seedDemo } = await import('./seed-demo.ts');
  await seedDemo(db, new Date().toISOString(), pw);
  console.log('Demo verisi yüklendi.');
}
db.close();

const child = spawn(process.execPath, ['--import', 'tsx', '--disable-warning=ExperimentalWarning', 'src/server/main.ts'], { stdio: 'inherit', env: process.env });
child.on('exit', (code) => process.exit(code ?? 0));
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => child.kill(s));
