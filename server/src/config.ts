import os from "node:os";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

function env(name: string, fallback?: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}
function envInt(name: string, fallback: number): number {
  const v = env(name);
  if (v === undefined) return fallback;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) throw new Error(`Environment variable ${name} must be an integer`);
  return n;
}
function envBool(name: string, fallback: boolean): boolean {
  const v = env(name);
  if (v === undefined) return fallback;
  return ["1", "true", "yes", "on"].includes(v.toLowerCase());
}
function envList(name: string): string[] {
  return (env(name) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export interface AppConfig {
  host: string;
  port: number;
  dataDir: string;
  /** Behind NGINX / a load balancer: trust X-Forwarded-* from it. */
  trustProxy: boolean;
  /** Optional password gate for the whole app. Empty = open (logged as a warning). */
  accessPassword: string;
  /** HMAC secret for auth + capability tokens. Generated & persisted when not provided. */
  secret: string;
  /** If set, proxied content is only served from this origin (recommended in production). */
  contentOrigin: string;
  /** Shared key of the content-origin relay (edge/edge.mjs); empty = no relay. */
  edgeKey: string;
  /** TESTING ONLY: allow proxying to loopback/private targets. Never enable in production. */
  allowPrivateTargets: boolean;
  allowedPorts: Set<number>;
  /** Authorized upstream HTTP(S) forward proxies used as egress nodes. Empty = direct. */
  egressProxies: string[];
  /** Also keep a "direct" egress when egress proxies are configured. */
  egressIncludeDirect: boolean;
  /** "local" (default): names are resolved and checked here even when an egress proxy is used.
   *  "proxy": the authorized egress proxy resolves names (only literal IPs / local names are checked here). */
  egressProxyDns: "local" | "proxy";
  healthcheckUrl: string;
  healthcheckIntervalMs: number;
  upstream: {
    connectTimeoutMs: number;
    headersTimeoutMs: number;
    bodyTimeoutMs: number;
    keepAliveTimeoutMs: number;
    connectionsPerOrigin: number;
    maxRetries: number;
  };
  limits: {
    maxRequestBodyBytes: number;
    maxCssRewriteBytes: number;
    maxConcurrentPerSession: number;
    rateLimitPerMinute: number;
    maxWsPerSession: number;
  };
  cache: { maxBytes: number; maxEntryBytes: number };
  remote: {
    enabled: boolean;
    headless: boolean;
    maxContexts: number;
    maxPagesPerContext: number;
    idleTimeoutMs: number;
    jpegQuality: number;
    maxDownloadBytes: number;
  };
  adblock: { enabled: boolean; lists: string[] };
  logLevel: string;
}

function loadEdgeKey(): string {
  const k = env("NEBULA_EDGE_KEY", "") ?? "";
  if (k && k.length < 32) throw new Error("NEBULA_EDGE_KEY must be at least 32 characters");
  return k;
}

function loadSecret(dataDir: string): string {
  const fromEnv = env("NEBULA_SECRET");
  if (fromEnv) {
    if (fromEnv.length < 32) throw new Error("NEBULA_SECRET must be at least 32 characters");
    return fromEnv;
  }
  const file = path.join(dataDir, ".secret");
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  const s = randomBytes(48).toString("base64url");
  writeFileSync(file, s, { mode: 0o600 });
  return s;
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(env("NEBULA_DATA_DIR", "./data")!);
  mkdirSync(dataDir, { recursive: true });
  const allowedPorts = new Set(
    (env("NEBULA_ALLOWED_PORTS", "80,443,8080,8443")!)
      .split(",")
      .map((p) => Number.parseInt(p.trim(), 10))
      .filter((n) => n > 0 && n < 65536),
  );
  return {
    host: env("HOST", "0.0.0.0")!,
    port: envInt("PORT", 8080),
    dataDir,
    trustProxy: envBool("TRUST_PROXY", false),
    accessPassword: env("NEBULA_ACCESS_PASSWORD", "")!,
    secret: loadSecret(dataDir),
    contentOrigin: (env("NEBULA_CONTENT_ORIGIN", "") ?? "").replace(/\/$/, ""),
    edgeKey: loadEdgeKey(),
    allowPrivateTargets: envBool("NEBULA_ALLOW_PRIVATE_TARGETS", false),
    allowedPorts,
    egressProxies: envList("NEBULA_EGRESS_PROXIES"),
    egressIncludeDirect: envBool("NEBULA_EGRESS_INCLUDE_DIRECT", true),
    egressProxyDns: env("NEBULA_EGRESS_PROXY_DNS", "local") === "proxy" ? "proxy" : "local",
    healthcheckUrl: env("NEBULA_HEALTHCHECK_URL", "")!,
    healthcheckIntervalMs: envInt("NEBULA_HEALTHCHECK_INTERVAL_MS", 30_000),
    upstream: {
      connectTimeoutMs: envInt("NEBULA_CONNECT_TIMEOUT_MS", 10_000),
      headersTimeoutMs: envInt("NEBULA_HEADERS_TIMEOUT_MS", 25_000),
      bodyTimeoutMs: envInt("NEBULA_BODY_TIMEOUT_MS", 60_000),
      keepAliveTimeoutMs: envInt("NEBULA_KEEPALIVE_MS", 30_000),
      connectionsPerOrigin: envInt("NEBULA_CONNECTIONS_PER_ORIGIN", 32),
      maxRetries: envInt("NEBULA_MAX_RETRIES", 2),
    },
    limits: {
      maxRequestBodyBytes: envInt("NEBULA_MAX_REQUEST_BODY", 50 * 1024 * 1024),
      maxCssRewriteBytes: envInt("NEBULA_MAX_CSS_REWRITE", 8 * 1024 * 1024),
      maxConcurrentPerSession: envInt("NEBULA_MAX_CONCURRENT_PER_SESSION", 96),
      rateLimitPerMinute: envInt("NEBULA_RATE_LIMIT_PER_MINUTE", 3000),
      maxWsPerSession: envInt("NEBULA_MAX_WS_PER_SESSION", 32),
    },
    cache: {
      maxBytes: envInt("NEBULA_CACHE_MAX_BYTES", defaultCacheBytes()),
      maxEntryBytes: envInt("NEBULA_CACHE_MAX_ENTRY_BYTES", 4 * 1024 * 1024),
    },
    remote: {
      enabled: envBool("NEBULA_REMOTE_ENABLED", true),
      headless: envBool("NEBULA_REMOTE_HEADLESS", true),
      maxContexts: envInt("NEBULA_REMOTE_MAX_CONTEXTS", 8),
      maxPagesPerContext: envInt("NEBULA_REMOTE_MAX_PAGES", 6),
      idleTimeoutMs: envInt("NEBULA_REMOTE_IDLE_MS", 10 * 60_000),
      jpegQuality: envInt("NEBULA_REMOTE_JPEG_QUALITY", 70),
      maxDownloadBytes: envInt("NEBULA_REMOTE_MAX_DOWNLOAD", 512 * 1024 * 1024),
    },
    adblock: {
      enabled: envBool("NEBULA_ADBLOCK", true),
      lists: envList("NEBULA_ADBLOCK_LISTS"),
    },
    logLevel: env("LOG_LEVEL", "info")!,
  };
}

/**
 * Shared cache size when NEBULA_CACHE_MAX_BYTES is not set: 256 MB, but never more than 15% of the memory this
 * process may use (container limit when there is one), so a small instance such as a 512 MB host is not pushed
 * out of memory by its own cache.
 */
function defaultCacheBytes(): number {
  const limit = (process as unknown as { constrainedMemory?: () => number }).constrainedMemory?.() || os.totalmem();
  return Math.max(16 * 1024 * 1024, Math.min(256 * 1024 * 1024, Math.floor(limit * 0.15)));
}
