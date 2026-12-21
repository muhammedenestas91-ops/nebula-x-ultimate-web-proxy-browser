import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { start } from '../helpers.ts';
import { backup, restore } from '../../src/server/backup.ts';
test('şifreli yedek ve geri yükleme', async () => {
  const t = await start({ seed: 'import' }), f = path.join(t.dir, 'y.vtbk'), pass = 'deneme-yedek-anahtari-123';
  try {
    backup(t.config.dbPath, f, pass); assert.equal(readFileSync(f).includes('SQLite format'), false); assert.equal(restore(f, path.join(t.dir, 'geri.sqlite'), pass), 102);
    assert.throws(() => restore(f, path.join(t.dir, 'geri.sqlite'), pass), /üzerine yazılmadı/); assert.throws(() => restore(f, path.join(t.dir, 'g2.sqlite'), 'yanlis-yedek-anahtari-1'));
    const b = readFileSync(f); b[b.length - 1]! ^= 1; writeFileSync(f + 'x', b); assert.throws(() => restore(f + 'x', path.join(t.dir, 'g3.sqlite'), pass)); assert.throws(() => backup(t.config.dbPath, f + 'k', 'kisa'));
  } finally { await t.close(); }
});
