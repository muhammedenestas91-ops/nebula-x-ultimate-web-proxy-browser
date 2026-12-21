import { randomBytes } from 'node:crypto';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export type AppEnv = 'production' | 'development' | 'demo' | 'test';
export interface Config {
  env: AppEnv; port: number; host: string; baseUrl: string; dbPath: string; secret: string; trustProxy: boolean;
  smtpUrl: string; mailFrom: string; outboxDir: string; contactName: string;
  androidPackage: string; androidFingerprints: string[]; rateLimits: boolean; now: () => number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const appEnv = (env.APP_ENV || 'production') as AppEnv;
  if (!['production', 'development', 'demo', 'test'].includes(appEnv)) throw new Error(`Geçersiz APP_ENV: ${appEnv}`);
  const port = Number(env.PORT || 3000);
  const baseUrl = (env.BASE_URL || (appEnv === 'production' ? '' : `http://localhost:${port}`)).replace(/\/$/, '');
  if (!baseUrl) throw new Error('Üretimde BASE_URL zorunludur (ör. https://alanadiniz.com).');
  if (appEnv === 'production' && !baseUrl.startsWith('https://')) throw new Error('Üretimde BASE_URL https ile başlamalıdır.');
  const secret = env.AUTH_SECRET || (appEnv === 'production' ? '' : 'yerel-gelistirme-anahtari-uretimde-kullanilmaz');
  if (secret.length < 32) throw new Error(`AUTH_SECRET en az 32 karakter olmalıdır. Örnek: ${randomBytes(32).toString('base64url')}`);
  return {
    env: appEnv, port, host: env.HOST || (appEnv === 'production' ? '0.0.0.0' : '127.0.0.1'), baseUrl,
    dbPath: path.resolve(ROOT, env.DATABASE_PATH || 'var/vitrintr.sqlite'), secret, trustProxy: env.TRUST_PROXY === 'true',
    smtpUrl: env.SMTP_URL || '', mailFrom: env.MAIL_FROM || '', outboxDir: path.resolve(ROOT, env.OUTBOX_DIR || 'var/outbox'),
    contactName: env.OPERATOR_NAME || '',
    androidPackage: env.ANDROID_PACKAGE || '', androidFingerprints: (env.ANDROID_SHA256 || '').split(',').map((s) => s.trim()).filter(Boolean),
    rateLimits: env.RATE_LIMITS !== 'off' || appEnv === 'production', now: Date.now,
  };
}
/** E-posta sağlayıcısı yoksa üretimde üyelik kapalıdır: doğrulama iletisi gönderilemez. */
export const mailEnabled = (c: Config) => c.env !== 'production' || Boolean(c.smtpUrl && c.mailFrom);
