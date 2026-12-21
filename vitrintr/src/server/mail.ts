// E-posta: bu sürümde gerçek gönderim YOK. Mesajlar "mail_outbox" tablosuna yazılır (veya konsola).
// Üretimde bir e-posta sağlayıcısı bağlanana kadar doğrulama/yenileme e-postaları operatör tarafından iletilmelidir.
import { type DB, run } from './db.ts';
import type { Config } from './config.ts';

export function sendMail(db: DB, cfg: Config, nowIso: string, to: string, subject: string, body: string) {
  run(db, 'INSERT INTO mail_outbox (to_email, subject, body, created_at) VALUES (?,?,?,?)', to, subject, body, nowIso);
  if (cfg.mailTransport === 'console' && cfg.mode !== 'test') console.log(`[outbox] ${subject} → ${to}\n${body}`);
}
