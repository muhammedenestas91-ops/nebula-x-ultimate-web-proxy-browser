import dns from "node:dns";
import net from "node:net";
import { isBlockedIp } from "./ip.js";
import { ProxyError } from "./errors.js";

export interface ResolvedAddress { address: string; family: 4 | 6 }

interface CacheEntry { at: number; addrs?: ResolvedAddress[]; error?: Error }

/**
 * Guarded resolver with a small TTL cache.
 *  - Every resolution result is validated: if ANY address is non-public the
 *    host is refused (prevents mixed-answer and DNS-rebinding tricks).
 *  - `lookup()` is handed to net/tls.connect, so the address that was checked
 *    is the address that is connected to (IP pinning, no TOCTOU window).
 */
export class GuardedResolver {
  private cache = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<ResolvedAddress[]>>();
  public hits = 0;
  public misses = 0;

  constructor(
    private opts: { allowPrivate: boolean; ttlMs?: number; negativeTtlMs?: number; maxEntries?: number } = { allowPrivate: false },
  ) {}

  private get ttl() { return this.opts.ttlMs ?? 60_000; }

  check(addrs: ResolvedAddress[], host: string): ResolvedAddress[] {
    if (addrs.length === 0) throw new ProxyError("dns", `No addresses for ${host}`);
    if (!this.opts.allowPrivate) {
      for (const a of addrs) {
        if (isBlockedIp(a.address)) throw new ProxyError("blocked_target", `Destination ${host} resolves to a non-public address and is blocked`, 403);
      }
    }
    return addrs;
  }

  /** Checks that need no DNS: literal IPs and local-only names. */
  checkName(host: string): void {
    const h = host.replace(/^\[|\]$/g, "").toLowerCase();
    if (net.isIP(h)) { this.check([{ address: h, family: net.isIP(h) as 4 | 6 }], h); return; }
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h.endsWith(".lan")) {
      if (!this.opts.allowPrivate) throw new ProxyError("blocked_target", `Destination ${h} is a local name and is blocked`, 403);
    }
  }

  async resolve(host: string): Promise<ResolvedAddress[]> {
    const h = host.replace(/^\[|\]$/g, "").toLowerCase();
    if (net.isIP(h)) return this.check([{ address: h, family: net.isIP(h) as 4 | 6 }], h);
    this.checkName(h);
    const now = Date.now();
    const c = this.cache.get(h);
    if (c && now - c.at < (c.error ? (this.opts.negativeTtlMs ?? 5_000) : this.ttl)) {
      this.hits++;
      if (c.error) throw c.error;
      return c.addrs!;
    }
    const pending = this.inflight.get(h);
    if (pending) { this.hits++; return pending; }
    this.misses++;
    const p = dns.promises
      .lookup(h, { all: true, verbatim: true })
      .then((res) => {
        const addrs = this.check(res.map((r) => ({ address: r.address, family: r.family as 4 | 6 })), h);
        this.store(h, { at: Date.now(), addrs });
        return addrs;
      })
      .catch((err) => {
        const e = err instanceof ProxyError ? err : new ProxyError("dns", `DNS lookup failed for ${h} (${err?.code ?? err})`);
        this.store(h, { at: Date.now(), error: e });
        throw e;
      })
      .finally(() => this.inflight.delete(h));
    this.inflight.set(h, p);
    return p;
  }

  private store(h: string, e: CacheEntry) {
    if (this.cache.size >= (this.opts.maxEntries ?? 4096)) {
      const first = this.cache.keys().next().value;
      if (first !== undefined) this.cache.delete(first);
    }
    this.cache.set(h, e);
  }

  /** net.connect-compatible lookup function that only ever yields validated addresses. */
  lookup = (hostname: string, options: dns.LookupOptions | number | undefined, callback?: (...args: any[]) => void) => {
    const cb = (typeof options === "function" ? options : callback) as (...args: any[]) => void;
    const all = typeof options === "object" && options !== null && (options as dns.LookupOptions).all;
    this.resolve(hostname).then(
      (addrs) => {
        // Prefer IPv4 first: more broadly routable from typical hosting.
        const sorted = [...addrs].sort((a, b) => a.family - b.family);
        if (all) cb(null, sorted.map((a) => ({ address: a.address, family: a.family })));
        else cb(null, sorted[0].address, sorted[0].family);
      },
      (err) => cb(err),
    );
  };

  clear() { this.cache.clear(); }
  get size() { return this.cache.size; }
}
