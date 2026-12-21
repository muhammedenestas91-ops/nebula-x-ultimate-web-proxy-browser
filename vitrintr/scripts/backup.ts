import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, ROOT } from '../src/server/config.ts';
import { backup } from '../src/server/backup.ts';
const dir = path.resolve(ROOT, process.env.BACKUP_DIR || 'var/backups'); mkdirSync(dir, { recursive: true });
const out = path.join(dir, `vitrintr-${new Date().toISOString().replace(/[:.]/g, '-')}.vtbk`);
backup(loadConfig().dbPath, out, process.env.BACKUP_KEY || ''); console.log(`Şifreli yedek: ${out}`);
