import { buildApp } from '../../src/server/app.ts';
import { loadConfig, type Config } from '../../src/server/config.ts';
import { openDb, migrate, run } from '../../src/server/db.ts';
import { hashPassword } from '../../src/server/auth.ts';
import { seedDemo } from '../../scripts/seed-demo.ts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

export const NOW = '2026-12-21T09:00:00.000Z';
export const STAFF_PW = 'test-only-Passw0rd!';

export async function makeApp(opts: { seed?: 'demo' | 'none'; env?: Record<string, string> } = {}) {
  const db = openDb(':memory:');
  migrate(db);
  if (opts.seed === 'demo') await seedDemo(db, NOW, STAFF_PW);
  const cfg: Config = loadConfig({ APP_MODE: 'test', FAKE_NOW: NOW, PUBLIC_ORIGIN: 'http://localhost:8080', ...opts.env } as any);
  const app = await buildApp(cfg, { db });
  return { app, db, cfg };
}

/** Çerez kavanozlu bağımsız istemci ("ikinci tarayıcı"). */
export class Client {
  cookies = new Map<string, string>();
  csrf: string | null = null;
  constructor(private app: FastifyInstance) {}
  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await this.app.inject({
      method: method as any, url, payload: body as any,
      headers: {
        cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
        origin: 'http://localhost:8080',
        ...(this.csrf ? { 'x-csrf-token': this.csrf } : {}),
        ...headers,
      },
    });
    for (const c of res.cookies) { if (c.value === '' || (c as any).maxAge === 0) this.cookies.delete(c.name); else this.cookies.set(c.name, c.value); }
    let json: any = null;
    try { json = res.json(); } catch { /* html */ }
    return { status: res.statusCode, json, body: res.body, headers: res.headers };
  }
  async login(email: string, password = STAFF_PW) {
    const r = await this.req('POST', '/api/v1/auth/login', { email, password });
    if (r.status !== 200) throw new Error(`login failed ${r.status} ${r.body}`);
    this.csrf = r.json.csrf;
    return r;
  }
}

export async function addUser(db: ReturnType<typeof openDb>, email: string, role: string, verified = true) {
  run(db, 'INSERT INTO users (id, email, email_verified_at, password_hash, display_name, role, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
    randomUUID(), email, verified ? NOW : null, await hashPassword(STAFF_PW), email.split('@')[0], role, NOW, NOW);
}
