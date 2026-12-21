import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { Config } from './config.ts';

export interface Mail { to: string; subject: string; text: string }
export type SendMail = (m: Mail) => Promise<void>;

/** SMTP yalnızca üretimde kullanılır. Diğer ortamlarda ileti gönderilmez, var/outbox klasörüne yazılır. */
export function makeMailer(c: Config): SendMail {
  if (c.env === 'production') {
    if (!c.smtpUrl) return async () => { throw new Error('E-posta sağlayıcısı yapılandırılmamış.'); };
    const t = nodemailer.createTransport(c.smtpUrl);
    return async (m) => { await t.sendMail({ from: c.mailFrom, ...m }); };
  }
  let n = 0;
  return async (m) => {
    mkdirSync(c.outboxDir, { recursive: true });
    writeFileSync(path.join(c.outboxDir, `${Date.now()}-${String(++n).padStart(4, '0')}.json`), JSON.stringify(m, null, 2));
  };
}
