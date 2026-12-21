import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/server/config.ts';
import { Db, migrate, openRaw } from '../src/server/db.ts';
import { makeAuth } from '../src/server/auth.ts';
import type { Config } from '../src/server/config.ts';
import type { LegacyFile } from '../src/server/legacy.ts';
export const legacyFile = (): LegacyFile => JSON.parse(readFileSync(path.join(ROOT, 'data/legacy-catalog.json'), 'utf8'));
export async function openDb(c: Config) {
  const db = new Db(c.dbPath);
  const authDb = openRaw(c.dbPath);
  const auth = makeAuth(c, authDb, async () => {});
  await auth.migrate();
  migrate(db);
  return { db, auth, close() { db.close(); authDb.close(); } };
}
