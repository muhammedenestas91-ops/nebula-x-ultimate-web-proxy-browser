import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { CookieJar } from "tough-cookie";

export interface CapInfo { cap: string; sid: string; incognito: boolean }

interface LoadedJar { jar: CookieJar; dirty: boolean; lastUsed: number }

const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const isToken = (s: string) => TOKEN_RE.test(s);
const newToken = (bytes = 24) => randomBytes(bytes).toString("base64url");

/**
 * Sessions & isolated browsing contexts.
 *  - A session (sid, HttpOnly cookie) owns one persistent "normal" context
 *    and any number of in-memory incognito contexts.
 *  - Each context is addressed by an unguessable capability token (cap) that
 *    appears in proxied URLs, so proxied content needs no ambient cookies and
 *    can live on a separate content origin.
 *  - Every context has its own cookie jar; normal jars persist to SQLite,
 *    incognito jars never touch disk.
 */
export class SessionStore {
  private jars = new Map<string, LoadedJar>();
  private incognito = new Map<string, { sid: string; lastUsed: number }>();
  private capCache = new Map<string, CapInfo>();
  private flushTimer: NodeJS.Timeout;

  constructor(private db: DatabaseSync, private opts = { maxLoadedJars: 500, incognitoIdleMs: 6 * 3600_000 }) {
    this.flushTimer = setInterval(() => { this.flush(); this.sweep(); }, 1000);
    this.flushTimer.unref();
  }

  ensureSession(sid: string | undefined): { sid: string; created: boolean } {
    const now = Date.now();
    if (sid && isToken(sid)) {
      const r = this.db.prepare("UPDATE sessions SET last_seen = ? WHERE sid = ?").run(now, sid);
      if (Number(r.changes) > 0) return { sid, created: false };
    }
    const fresh = newToken(32);
    this.db.prepare("INSERT INTO sessions (sid, created, last_seen) VALUES (?, ?, ?)").run(fresh, now, now);
    return { sid: fresh, created: true };
  }

  sessionExists(sid: string) {
    return !!this.db.prepare("SELECT 1 FROM sessions WHERE sid = ?").get(sid);
  }

  normalCap(sid: string): string {
    const row = this.db.prepare("SELECT cap FROM contexts WHERE sid = ? ORDER BY created LIMIT 1").get(sid) as { cap: string } | undefined;
    if (row) return row.cap;
    const cap = newToken();
    this.db.prepare("INSERT INTO contexts (cap, sid, created) VALUES (?, ?, ?)").run(cap, sid, Date.now());
    return cap;
  }

  createIncognito(sid: string): string {
    const owned = [...this.incognito.values()].filter((v) => v.sid === sid).length;
    if (owned >= 32) throw new Error("Too many incognito contexts");
    const cap = newToken();
    this.incognito.set(cap, { sid, lastUsed: Date.now() });
    return cap;
  }

  resolveCap(cap: string): CapInfo | null {
    if (!isToken(cap)) return null;
    const inc = this.incognito.get(cap);
    if (inc) { inc.lastUsed = Date.now(); return { cap, sid: inc.sid, incognito: true }; }
    const cached = this.capCache.get(cap);
    if (cached) return cached;
    const row = this.db.prepare("SELECT sid FROM contexts WHERE cap = ?").get(cap) as { sid: string } | undefined;
    if (!row) return null;
    const info = { cap, sid: row.sid, incognito: false };
    if (this.capCache.size > 10_000) this.capCache.clear();
    this.capCache.set(cap, info);
    return info;
  }

  ownsCap(sid: string, cap: string) {
    const info = this.resolveCap(cap);
    return !!info && info.sid === sid;
  }

  jar(cap: string): CookieJar {
    let j = this.jars.get(cap);
    if (j) { j.lastUsed = Date.now(); return j.jar; }
    let jar: CookieJar | undefined;
    if (!this.incognito.has(cap)) {
      const row = this.db.prepare("SELECT data FROM cookie_jars WHERE cap = ?").get(cap) as { data: string } | undefined;
      if (row) {
        try { jar = CookieJar.deserializeSync(row.data); } catch { jar = undefined; }
      }
    }
    jar ??= new CookieJar(undefined, { looseMode: true, rejectPublicSuffixes: true, allowSpecialUseDomain: true, prefixSecurity: "strict" });
    this.jars.set(cap, { jar, dirty: false, lastUsed: Date.now() });
    return jar;
  }

  markDirty(cap: string) {
    const j = this.jars.get(cap);
    if (j) j.dirty = true;
  }

  flush() {
    const now = Date.now();
    const upsert = this.db.prepare("INSERT INTO cookie_jars (cap, data, updated) VALUES (?, ?, ?) ON CONFLICT(cap) DO UPDATE SET data = excluded.data, updated = excluded.updated");
    for (const [cap, j] of this.jars) {
      if (!j.dirty || this.incognito.has(cap)) continue;
      if (!this.resolveCap(cap)) { this.jars.delete(cap); continue; }
      upsert.run(cap, JSON.stringify(j.jar.serializeSync()), now);
      j.dirty = false;
    }
  }

  private sweep() {
    const now = Date.now();
    for (const [cap, v] of this.incognito) {
      if (now - v.lastUsed > this.opts.incognitoIdleMs) this.deleteIncognito(cap);
    }
    if (this.jars.size > this.opts.maxLoadedJars) {
      const sorted = [...this.jars.entries()].filter(([c]) => !this.incognito.has(c)).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      this.flush();
      for (const [cap] of sorted.slice(0, this.jars.size - this.opts.maxLoadedJars)) this.jars.delete(cap);
    }
  }

  deleteIncognito(cap: string) {
    this.incognito.delete(cap);
    this.jars.delete(cap);
  }

  async cookieSummary(cap: string) {
    const all = await this.jar(cap).store.getAllCookies();
    const byDomain = new Map<string, number>();
    for (const c of all) byDomain.set(c.domain ?? "?", (byDomain.get(c.domain ?? "?") ?? 0) + 1);
    return { total: all.length, domains: [...byDomain.entries()].map(([domain, count]) => ({ domain, count })).sort((a, b) => b.count - a.count) };
  }

  async clearCookies(cap: string, domain?: string) {
    const jar = this.jar(cap);
    if (!domain) await jar.removeAllCookies();
    else {
      const d = domain.replace(/^\./, "").toLowerCase();
      const all = await jar.store.getAllCookies();
      for (const c of all) {
        const cd = (c.domain ?? "").replace(/^\./, "").toLowerCase();
        if (cd === d || cd.endsWith("." + d)) await jar.store.removeCookie(c.domain!, c.path!, c.key);
      }
    }
    this.markDirty(cap);
    this.flush();
  }

  /** Remote-browser storage state persistence (normal contexts only). */
  saveRemoteState(cap: string, engine: string, data: string) {
    if (this.incognito.has(cap)) return;
    this.db.prepare("INSERT INTO remote_state (cap, engine, data, updated) VALUES (?, ?, ?, ?) ON CONFLICT(cap, engine) DO UPDATE SET data = excluded.data, updated = excluded.updated").run(cap, engine, data, Date.now());
  }
  loadRemoteState(cap: string, engine: string): string | null {
    if (this.incognito.has(cap)) return null;
    const row = this.db.prepare("SELECT data FROM remote_state WHERE cap = ? AND engine = ?").get(cap, engine) as { data: string } | undefined;
    return row?.data ?? null;
  }
  clearRemoteState(cap: string) {
    this.db.prepare("DELETE FROM remote_state WHERE cap = ?").run(cap);
  }

  /** Deletes everything belonging to a session (cookies, contexts, remote state). */
  destroySession(sid: string): string[] {
    const caps = (this.db.prepare("SELECT cap FROM contexts WHERE sid = ?").all(sid) as { cap: string }[]).map((r) => r.cap);
    for (const [cap, v] of this.incognito) if (v.sid === sid) { caps.push(cap); this.deleteIncognito(cap); }
    for (const cap of caps) { this.jars.delete(cap); this.capCache.delete(cap); }
    this.db.prepare("DELETE FROM sessions WHERE sid = ?").run(sid);
    return caps;
  }

  /** Remove sessions idle for longer than maxAgeMs. */
  pruneSessions(maxAgeMs: number) {
    const cutoff = Date.now() - maxAgeMs;
    const r = this.db.prepare("DELETE FROM sessions WHERE last_seen < ?").run(cutoff);
    this.capCache.clear();
    return Number(r.changes);
  }

  stats() {
    const n = (this.db.prepare("SELECT COUNT(*) AS n FROM sessions").get() as { n: number }).n;
    return { sessions: n, loadedJars: this.jars.size, incognitoContexts: this.incognito.size };
  }

  close() { clearInterval(this.flushTimer); this.flush(); }
}
