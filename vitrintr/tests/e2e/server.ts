import { rmSync } from 'node:fs';
import { loadConfig } from '../../src/server/config.ts';
import { buildApp } from '../../src/server/app.ts';
import { seedDemo } from '../../src/server/demo.ts';
import { legacyFile } from '../../scripts/lib.ts';
for (const s of ['', '-wal', '-shm']) rmSync(`var/e2e.sqlite${s}`, { force: true });
const S = await buildApp(loadConfig({ APP_ENV: 'test', PORT: '3199', DATABASE_PATH: 'var/e2e.sqlite', OUTBOX_DIR: 'var/e2e-outbox', RATE_LIMITS: 'off' }));
await seedDemo(S.db, S.auth, legacyFile(), Date.now(), 'kurallar'); S.catalog.invalidate();
await S.app.listen({ port: 3199, host: '127.0.0.1' });
