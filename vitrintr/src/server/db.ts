import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.ts';

export type Row = Record<string, any>;
export class Db {
  readonly raw: DatabaseSync;
  #cache = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
    this.raw = openRaw(file);
  }
  #stmt(sql: string) {
    let s = this.#cache.get(sql);
    if (!s) this.#cache.set(sql, (s = this.raw.prepare(sql)));
    return s;
  }
  all(sql: string, ...p: SQLInputValue[]): Row[] { return this.#stmt(sql).all(...p) as Row[]; }
  get(sql: string, ...p: SQLInputValue[]): Row | undefined { return this.#stmt(sql).get(...p) as Row | undefined; }
  run(sql: string, ...p: SQLInputValue[]): number { return Number(this.#stmt(sql).run(...p).changes); }
  /** Eşzamanlı (sync) işlem: hata olursa tamamı geri alınır. */
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.raw.exec('COMMIT'); return r; } catch (e) { this.raw.exec('ROLLBACK'); throw e; }
  }
  close() { this.#cache.clear(); this.raw.close(); }
}
export function openRaw(file: string): DatabaseSync {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  return db;
}

export function migrate(db: Db): string[] {
  db.raw.exec('CREATE TABLE IF NOT EXISTS schema_migration (name TEXT PRIMARY KEY, at INTEGER NOT NULL) STRICT');
  const done = new Set(db.all('SELECT name FROM schema_migration').map((r) => r.name));
  const dir = path.join(ROOT, 'migrations');
  const applied: string[] = [];
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    db.tx(() => {
      db.raw.exec(readFileSync(path.join(dir, name), 'utf8'));
      db.run('INSERT INTO schema_migration (name, at) VALUES (?, ?)', name, Date.now());
    });
    applied.push(name);
  }
  return applied;
}
