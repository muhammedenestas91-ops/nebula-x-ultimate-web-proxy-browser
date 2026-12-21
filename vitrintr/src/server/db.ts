import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { readdirSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type DB = DatabaseSync;

const HERE = dirname(fileURLToPath(import.meta.url));
// Kaynakta: src/server → ../../migrations ; derlenmiş: dist → ../migrations
function migrationsDir(): string {
  for (const p of [join(HERE, '../../migrations'), join(HERE, '../migrations'), join(process.cwd(), 'migrations')]) {
    try { readdirSync(p); return p; } catch { /* sonraki */ }
  }
  throw new Error('migrations klasörü bulunamadı');
}

export function openDb(path: string): DB {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  return db;
}

/** Sıralı ve tekrar çalıştırılabilir migration. */
export function migrate(db: DB): string[] {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set((db.prepare('SELECT name FROM schema_migrations').all() as { name: string }[]).map((r) => r.name));
  const dir = migrationsDir();
  const applied: string[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    tx(db, () => {
      db.exec(readFileSync(join(dir, f), 'utf8'));
      db.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(f, new Date().toISOString());
    });
    applied.push(f);
  }
  return applied;
}

let depth = 0;
/** İşlem bütünlüğü: iç içe çağrılar SAVEPOINT kullanır. */
export function tx<T>(db: DB, fn: () => T): T {
  const sp = `sp${depth}`;
  db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
  depth++;
  try {
    const r = fn();
    depth--;
    db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    return r;
  } catch (e) {
    depth--;
    db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw e;
  }
}

export function all<T>(db: DB, sql: string, ...p: SQLInputValue[]): T[] {
  return db.prepare(sql).all(...p) as T[];
}
export function get<T>(db: DB, sql: string, ...p: SQLInputValue[]): T | undefined {
  return db.prepare(sql).get(...p) as T | undefined;
}
export function run(db: DB, sql: string, ...p: SQLInputValue[]) {
  return db.prepare(sql).run(...p);
}
