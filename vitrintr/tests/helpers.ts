import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { buildApp, type Services } from '../src/server/app.ts';
import { seedDemo, createUser, DEMO_PASSWORD } from '../src/server/demo.ts';
import { importLegacy } from '../src/server/legacy.ts';
import { legacyFile } from '../scripts/lib.ts';

export const NOW = Date.parse('2026-12-21T09:00:00Z');
const secrets = new Map<string, string>();
export async function start(o: { seed?: 'demo' | 'import' | 'none'; env?: string; extra?: NodeJS.ProcessEnv; now?: number } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'vitrintr-')), base = 'https://vitrin.test';
  const config = loadConfig({ APP_ENV: o.env ?? 'test', BASE_URL: base, AUTH_SECRET: 'x'.repeat(40), DATABASE_PATH: path.join(dir, 'db.sqlite'), OUTBOX_DIR: path.join(dir, 'out'), RATE_LIMITS: 'off', ...o.extra });
  const clock = { now: o.now ?? NOW }; config.now = () => clock.now;
  const S = await buildApp(config);
  if (o.seed === 'demo') await seedDemo(S.db, S.auth, legacyFile(), clock.now, 'kurallar');
  if (o.seed === 'import') importLegacy(S.db, legacyFile(), clock.now);
  S.catalog.invalidate();
  return { ...S, clock, dir, base, outbox: () => readdirSync(config.outboxDir).sort().map((f) => JSON.parse(readFileSync(path.join(config.outboxDir, f), 'utf8')) as { to: string; subject: string; text: string }),
    client: (): Client => new Client(S.app, base), addUser: (id: string, role: 'member' | 'editor' | 'moderator' | 'admin') => createUser(S.db, S.auth, { id, name: id, email: `${id}@example.com`, role, password: DEMO_PASSWORD }, clock.now),
    async close() { await S.app.close(); rmSync(dir, { recursive: true, force: true }); } };
}
export type T = Awaited<ReturnType<typeof start>>;

export function totp(secret: string, at = Date.now()) {
  let bits = ''; for (const c of secret.replace(/=+$/, '')) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2))), msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', key).update(msg).digest(), o = h[19]! & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Çerez tutan ayrı bir tarayıcı gibi davranır. */
export class Client {
  jar = new Map<string, string>(); app: Services['app']; base: string;
  constructor(app: Services['app'], base: string) { this.app = app; this.base = base; }
  async req(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, o: { origin?: string | null; form?: boolean } = {}) {
    const headers: Record<string, string> = { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
    const origin = o.origin === undefined ? this.base : o.origin; if (origin && method !== 'GET') headers.origin = origin;
    if (body !== undefined) headers['content-type'] = o.form ? 'application/x-www-form-urlencoded' : 'application/json';
    const r = await this.app.inject({ method, url, headers, payload: body === undefined ? undefined : o.form ? new URLSearchParams(Object.entries(body as Record<string, string | string[]>).flatMap(([k, v]) => [v].flat().map((x) => [k, x] as [string, string]))).toString() : JSON.stringify(body) });
    for (const c of [r.headers['set-cookie'] ?? []].flat()) { const [k, ...v] = c.split(';')[0]!.split('='); if (/max-age=0/i.test(c)) this.jar.delete(k!); else this.jar.set(k!, v.join('=')); }
    return { status: r.statusCode, body: r.body, headers: r.headers, json: () => r.json() as any };
  }
  get = (u: string) => this.req('GET', u); post = (u: string, b: unknown = {}, o = {}) => this.req('POST', u, b, o); form = (u: string, b: Record<string, string | string[]>) => this.req('POST', u, b, { form: true });
  async login(id: string, twoFactor = false) {
    const r = await this.post('/api/auth/sign-in/email', { email: `${id}@example.com`, password: DEMO_PASSWORD }); if (r.status !== 200) throw new Error(`giriş ${r.status} ${r.body}`);
    if (r.json().twoFactorRedirect) { const v = await this.post('/api/auth/two-factor/verify-totp', { code: totp(secrets.get(id)!) }); if (v.status !== 200) throw new Error(`2fa ${v.body}`); }
    else if (twoFactor) { const e = (await this.post('/api/auth/two-factor/enable', { password: DEMO_PASSWORD })).json(); secrets.set(id, new URL(e.totpURI).searchParams.get('secret')!); const v = await this.post('/api/auth/two-factor/verify-totp', { code: totp(secrets.get(id)!) }); if (v.status !== 200) throw new Error(`2fa ${v.body}`); }
    return this;
  }
}
