import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { Db } from './db.ts';
// Biçim: "VTBK1" | tuz(16) | iv(12) | etiket(16) | AES-256-GCM(sqlite)
const MAGIC = Buffer.from('VTBK1');
const key = (pass: string, salt: Buffer) => { if (pass.length < 20) throw new Error('BACKUP_KEY en az 20 karakter olmalıdır.'); return scryptSync(pass, salt, 32); };
export function backup(dbPath: string, out: string, pass: string) {
  const salt = randomBytes(16), iv = randomBytes(12), k = key(pass, salt), tmp = `${out}.tmp`;
  rmSync(tmp, { force: true });
  const db = new Db(dbPath);
  try { db.raw.prepare('VACUUM INTO ?').run(tmp); const c = createCipheriv('aes-256-gcm', k, iv), body = Buffer.concat([c.update(readFileSync(tmp)), c.final()]); writeFileSync(out, Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]), { mode: 0o600, flag: 'wx' }); }
  finally { db.close(); rmSync(tmp, { force: true }); }
}
export function restore(file: string, dbPath: string, pass: string) {
  if (existsSync(dbPath)) throw new Error(`Hedef dosya var, üzerine yazılmadı: ${dbPath}`);
  const b = readFileSync(file); if (!b.subarray(0, 5).equals(MAGIC)) throw new Error('Tanınmayan yedek dosyası.');
  const d = createDecipheriv('aes-256-gcm', key(pass, b.subarray(5, 21)), b.subarray(21, 33)); d.setAuthTag(b.subarray(33, 49));
  const plain = Buffer.concat([d.update(b.subarray(49)), d.final()]); writeFileSync(dbPath, plain, { mode: 0o600, flag: 'wx' });
  const db = new Db(dbPath); const r = db.get('PRAGMA integrity_check'), n = db.get('SELECT count(*) n FROM store'); db.close();
  if (Object.values(r!)[0] !== 'ok') throw new Error('Geri yüklenen veritabanı bütünlük denetiminden geçmedi.'); return n!.n as number;
}
