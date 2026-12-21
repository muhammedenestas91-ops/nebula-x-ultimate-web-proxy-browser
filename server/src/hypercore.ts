import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import type { AppConfig } from "./config.js";
import { GuardedResolver } from "./security/resolver.js";
import { EgressPool } from "./net/egress.js";
import { CircuitBreaker } from "./net/circuit.js";
import { SharedCache } from "./net/cache.js";
import { Metrics } from "./net/metrics.js";
import { KeyedSemaphore, RateLimiter } from "./net/limiter.js";
import { SessionStore } from "./session/store.js";
import { openDatabase } from "./session/db.js";
import { AdblockService, DEFAULT_LISTS } from "./adblock/service.js";

export const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../server/public");

/** NEBULA HYPERCORE: shared engine state used by all three proxy modes. */
export class Hypercore {
  readonly resolver: GuardedResolver;
  readonly egress: EgressPool;
  readonly circuit = new CircuitBreaker();
  readonly cache: SharedCache;
  readonly metrics = new Metrics();
  readonly rateLimiter: RateLimiter;
  readonly semaphore: KeyedSemaphore;
  readonly db: DatabaseSync;
  readonly sessions: SessionStore;
  readonly adblock: AdblockService;
  readonly runtimeSource: string;
  readonly runtimeVersion: string;

  constructor(readonly config: AppConfig, opts: { dbFile?: string } = {}) {
    this.resolver = new GuardedResolver({ allowPrivate: config.allowPrivateTargets });
    this.egress = new EgressPool({
      resolver: this.resolver,
      proxies: config.egressProxies,
      includeDirect: config.egressIncludeDirect,
      ...config.upstream,
    });
    this.egress.startHealthChecks(config.healthcheckUrl, config.healthcheckIntervalMs);
    this.cache = new SharedCache(config.cache.maxBytes, config.cache.maxEntryBytes);
    this.rateLimiter = new RateLimiter(config.limits.rateLimitPerMinute);
    this.semaphore = new KeyedSemaphore(config.limits.maxConcurrentPerSession);
    this.db = openDatabase(config.dataDir, opts.dbFile);
    this.sessions = new SessionStore(this.db);
    this.adblock = new AdblockService({
      enabled: config.adblock?.enabled ?? false,
      lists: config.adblock?.lists.length ? config.adblock.lists : DEFAULT_LISTS,
      dataDir: config.dataDir,
      log: (m) => console.log(m),
    });
    this.runtimeSource = readFileSync(path.join(PUBLIC_DIR, "runtime.js"), "utf8");
    this.runtimeVersion = createHash("sha256").update(this.runtimeSource).digest("hex").slice(0, 12);
    const prune = setInterval(() => this.sessions.pruneSessions(90 * 24 * 3600_000), 6 * 3600_000);
    prune.unref();
  }

  /** SSRF pre-check for a request that leaves through an egress proxy. */
  async precheckViaProxy(hostname: string): Promise<void> {
    if (this.config.egressProxyDns === "proxy") this.resolver.checkName(hostname);
    else await this.resolver.resolve(hostname);
  }

  async close() {
    this.adblock.stop();
    this.sessions.close();
    await this.egress.close();
    this.db.close();
  }
}
