/**
 * Shared static-resource cache (memory, LRU by bytes).
 * Conservative eligibility: only public, explicitly-fresh, cookie-free,
 * static-typed GET 200 responses — never user-specific content.
 */
export interface CacheEntry {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  storedAt: number;
  expiresAt: number;
}

const STATIC_TYPES = /^(text\/css|(text|application)\/(x-)?javascript|application\/ecmascript|text\/ecmascript|image\/|font\/|application\/(font-woff2?|x-font-\w+|vnd\.ms-fontobject|wasm|json\+manifest|manifest\+json))/i;

export function freshnessMs(headers: Record<string, string | string[] | undefined>, now = Date.now()): number {
  const cc = String(headers["cache-control"] ?? "").toLowerCase();
  if (/(^|,)\s*(no-store|no-cache|private)\b/.test(cc)) return 0;
  const sm = /s-maxage\s*=\s*(\d+)/.exec(cc);
  const ma = /(?:^|[,\s])max-age\s*=\s*(\d+)/.exec(cc);
  if (sm) return Number(sm[1]) * 1000;
  if (ma) return Number(ma[1]) * 1000;
  const exp = headers["expires"];
  if (typeof exp === "string") {
    const t = Date.parse(exp);
    if (!Number.isNaN(t)) {
      const date = typeof headers["date"] === "string" ? Date.parse(headers["date"]) : now;
      return Math.max(0, t - (Number.isNaN(date) ? now : date));
    }
  }
  return 0;
}

export function isCacheableResponse(method: string, status: number, headers: Record<string, string | string[] | undefined>, requestHadAuthorization: boolean): boolean {
  if (method !== "GET" || status !== 200 || requestHadAuthorization) return false;
  if (headers["set-cookie"]) return false;
  const vary = String(headers["vary"] ?? "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean);
  if (vary.some((v) => v !== "accept-encoding" && v !== "origin")) return false;
  const ct = String(headers["content-type"] ?? "");
  if (!STATIC_TYPES.test(ct)) return false;
  return freshnessMs(headers) > 0;
}

export class SharedCache {
  private map = new Map<string, CacheEntry>();
  private bytes = 0;
  hits = 0;
  misses = 0;
  stores = 0;
  private inflight = new Map<string, Promise<CacheEntry | null>>();

  constructor(private maxBytes: number, public maxEntryBytes: number) {}

  get(key: string, now = Date.now()): CacheEntry | null {
    const e = this.map.get(key);
    if (!e) return null;
    if (now >= e.expiresAt) { this.delete(key); return null; }
    // LRU bump
    this.map.delete(key);
    this.map.set(key, e);
    return e;
  }

  set(key: string, e: CacheEntry) {
    if (e.body.length > this.maxEntryBytes) return;
    this.delete(key);
    this.map.set(key, e);
    this.bytes += e.body.length;
    this.stores++;
    while (this.bytes > this.maxBytes) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.delete(oldest);
    }
  }

  delete(key: string) {
    const e = this.map.get(key);
    if (e) { this.bytes -= e.body.length; this.map.delete(key); }
  }

  /** Request de-duplication: concurrent identical cacheable requests share one upstream fetch. */
  beginInflight(key: string): { leader: boolean; wait?: Promise<CacheEntry | null>; done?: (e: CacheEntry | null) => void } {
    const existing = this.inflight.get(key);
    if (existing) return { leader: false, wait: existing };
    let done!: (e: CacheEntry | null) => void;
    const p = new Promise<CacheEntry | null>((r) => (done = r));
    this.inflight.set(key, p);
    // Settled once; a late second call must not remove a newer request's entry. Followers stop waiting after
    // 30 s at most and fetch on their own.
    let settled = false;
    const timer = setTimeout(() => finish(null), 30_000);
    timer.unref?.();
    const finish = (e: CacheEntry | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (this.inflight.get(key) === p) this.inflight.delete(key);
      done(e);
    };
    return { leader: true, done: finish };
  }

  clear() { this.map.clear(); this.bytes = 0; }
  stats() { return { entries: this.map.size, bytes: this.bytes, hits: this.hits, misses: this.misses, stores: this.stores, hitRatio: this.hits + this.misses ? this.hits / (this.hits + this.misses) : null }; }
}
