import { DatabaseSync } from "node:sqlite";
import path from "node:path";

export function openDatabase(dataDir: string, file = "nebula.sqlite"): DatabaseSync {
  const db = new DatabaseSync(file === ":memory:" ? ":memory:" : path.join(dataDir, file));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS sessions (
      sid TEXT PRIMARY KEY,
      created INTEGER NOT NULL,
      last_seen INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contexts (
      cap TEXT PRIMARY KEY,
      sid TEXT NOT NULL REFERENCES sessions(sid) ON DELETE CASCADE,
      created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS contexts_sid ON contexts(sid);
    CREATE TABLE IF NOT EXISTS cookie_jars (
      cap TEXT PRIMARY KEY REFERENCES contexts(cap) ON DELETE CASCADE,
      data TEXT NOT NULL,
      updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS remote_state (
      cap TEXT NOT NULL REFERENCES contexts(cap) ON DELETE CASCADE,
      engine TEXT NOT NULL,
      data TEXT NOT NULL,
      updated INTEGER NOT NULL,
      PRIMARY KEY (cap, engine)
    );
  `);
  return db;
}
