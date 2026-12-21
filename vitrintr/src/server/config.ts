// Ortam ayarları. Varsayılanlar yerel geliştirme içindir; üretimde .env ile verilir.
export type AppMode = 'production' | 'demo' | 'test' | 'development';

export interface Config {
  mode: AppMode;
  host: string;
  port: number;
  databasePath: string;
  /** Kanonik adres (ör. https://alanadi.com). Üretimde zorunlu; vitrintr.com varsayılmaz. */
  publicOrigin: string;
  cookieSecure: boolean;
  trustProxy: boolean;
  sessionTtlDays: number;
  requireStaffMfa: boolean;
  mailTransport: 'outbox' | 'console';
  /** Test modunda sabit saat (ISO). Başka modda yok sayılır. */
  fakeNow: string | null;
  /** Kampanya hedefleri için onaylı iş ortağı alan adları (virgülle). */
  approvedPartnerDomains: string[];
  /** Android TWA doğrulaması için (assetlinks.json). */
  androidPackage: string | null;
  androidCertSha256: string[];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const mode = (env.APP_MODE as AppMode) || 'development';
  if (!['production', 'demo', 'test', 'development'].includes(mode)) throw new Error(`APP_MODE geçersiz: ${mode}`);
  const port = Number(env.PORT || 8080);
  const publicOrigin = (env.PUBLIC_ORIGIN || `http://localhost:${port}`).replace(/\/+$/, '');
  if (mode === 'production') {
    if (!env.PUBLIC_ORIGIN) throw new Error('Üretimde PUBLIC_ORIGIN zorunludur (ör. https://ornek-alanadi.com).');
    if (!publicOrigin.startsWith('https://')) throw new Error('Üretimde PUBLIC_ORIGIN https:// ile başlamalıdır.');
  }
  return {
    mode,
    host: env.HOST || '127.0.0.1',
    port,
    databasePath: env.DATABASE_PATH || 'data/vitrintr.sqlite',
    publicOrigin,
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : publicOrigin.startsWith('https://'),
    trustProxy: env.TRUST_PROXY === 'true',
    sessionTtlDays: Number(env.SESSION_TTL_DAYS || 14),
    requireStaffMfa: env.REQUIRE_STAFF_MFA ? env.REQUIRE_STAFF_MFA === 'true' : mode === 'production',
    mailTransport: env.MAIL_TRANSPORT === 'console' ? 'console' : 'outbox',
    fakeNow: mode === 'test' && env.FAKE_NOW ? new Date(env.FAKE_NOW).toISOString() : null,
    approvedPartnerDomains: (env.APPROVED_PARTNER_DOMAINS || '').split(',').map((s) => s.trim()).filter(Boolean),
    androidPackage: env.ANDROID_PACKAGE || null,
    androidCertSha256: (env.ANDROID_CERT_SHA256 || '').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

/** .env dosyası varsa yükler (Node yerleşik). Ortamda zaten tanımlı değişkenler ezilmez. */
export function loadDotEnv(path = '.env') {
  try { process.loadEnvFile(path); } catch { /* dosya yok */ }
}
