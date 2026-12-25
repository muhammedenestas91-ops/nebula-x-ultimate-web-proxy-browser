import type { Bootstrap } from "./store.ts";
import { IS_NATIVE, native, type NativeAppInfo } from "./native.ts";

async function req<T>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(path, { ...init, credentials: "same-origin", headers: { "x-nebula-client": "1", ...(init.body ? { "content-type": "application/json" } : {}), ...(init.headers ?? {}) } });
  return parse<T>(r);
}

async function parse<T>(r: Response): Promise<T> {
  if (!r.ok) {
    let msg = `${r.status}`;
    try { const j = await r.json(); msg = j.message ?? j.error ?? msg; } catch { /* ignore */ }
    throw Object.assign(new Error(msg), { status: r.status });
  }
  return r.json() as Promise<T>;
}

/** The native apps have no server: the same calls go to the app (the ad blocker and privacy tools run there). */
const nativeApi = {
  bootstrap: async (): Promise<Bootstrap> => {
    const info = await native.call<NativeAppInfo>("app.info");
    return { version: info.version, authRequired: false, cap: "native", contentOrigin: null, features: { fast: true, compat: false, remote: false }, native: info };
  },
  login: async () => ({ ok: true }),
  lang: (lang: "tr" | "en") => native.call<{ ok: true }>("app.lang", { lang }),
  incognito: async () => ({ cap: "native-incognito" }),
  dropContext: () => native.call<{ ok: boolean }>("privacy.dropIncognito"),
  cookies: (cap: string) => native.call<{ total: number; domains: { domain: string; count: number }[] }>("privacy.cookies", { incognito: cap === "native-incognito" }),
  clearCookies: (cap: string, domain?: string) => native.call<{ ok: boolean }>("privacy.clearCookies", { incognito: cap === "native-incognito", domain: domain ?? null }),
  resetSession: () => native.call<{ ok: boolean }>("privacy.clearAll"),
  adblock: (enabled: boolean, allow: string[], rules: string[]) => native.call<{ ok: true; status: AdblockStatus }>("adblock.set", { enabled, allow, rules }),
  adblockInfo: () => native.call<{ status: AdblockStatus; stats: { total: number; byHost: Record<string, number> } }>("adblock.info"),
  adblockResetStats: () => native.call<{ ok: true }>("adblock.resetStats"),
  metrics: (): Promise<Metrics> => Promise.reject(new Error("not available in the app")),
};

export const api = IS_NATIVE ? nativeApi : {
  bootstrap: () => {
    // index.html starts this request before the app code has loaded; use that answer the first time only.
    const w = window as Window & { __nxBoot?: Promise<Response> };
    const early = w.__nxBoot;
    w.__nxBoot = undefined;
    return early ? early.then((r) => parse<Bootstrap>(r)) : req<Bootstrap>("/api/bootstrap");
  },
  login: (password: string) => req<{ ok: boolean }>("/api/login", { method: "POST", body: JSON.stringify({ password }) }),
  lang: (lang: "tr" | "en") => req<{ ok: true }>("/api/lang", { method: "POST", body: JSON.stringify({ lang }) }),
  incognito: () => req<{ cap: string }>("/api/context/incognito", { method: "POST" }),
  dropContext: (cap: string) => req<{ ok: boolean }>(`/api/context/${encodeURIComponent(cap)}`, { method: "DELETE" }),
  cookies: (cap: string) => req<{ total: number; domains: { domain: string; count: number }[] }>(`/api/privacy/cookies?cap=${encodeURIComponent(cap)}`),
  clearCookies: (cap: string, domain?: string) => req<{ ok: boolean }>(`/api/privacy/cookies?cap=${encodeURIComponent(cap)}${domain ? `&domain=${encodeURIComponent(domain)}` : ""}`, { method: "DELETE" }),
  resetSession: () => req<{ ok: boolean }>("/api/privacy/reset", { method: "POST" }),
  adblock: (enabled: boolean, allow: string[], rules: string[]) => req<{ ok: true; status: AdblockStatus }>("/api/adblock", { method: "POST", body: JSON.stringify({ enabled, allow, rules }) }),
  adblockInfo: () => req<{ status: AdblockStatus; stats: { total: number; byHost: Record<string, number> } }>("/api/adblock"),
  adblockResetStats: () => req<{ ok: true }>("/api/adblock/stats", { method: "DELETE" }),
  metrics: () => req<Metrics>("/api/metrics"),
};

export interface Metrics {
  at: number;
  proxy: {
    windowMs: number; requests: number; errors: number; successRate: number | null;
    ttfb: { p50: number | null; p95: number | null; p99: number | null; n: number };
    total: { p50: number | null; p95: number | null; p99: number | null; n: number };
    throughputBps: number; cacheHits: number; byMode: Record<string, number>;
    process: { cpuPercent: number; rssBytes: number; heapUsedBytes: number; eventLoopDelayP99Ms: number; uptimeSec: number };
    totals: { requests: number; errors: number; bytes: number; wsOpen: number; wsTotal: number };
    errorsByKind: Record<string, number>; classifications: Record<string, number>;
  };
  cache: { entries: number; bytes: number; hits: number; misses: number; hitRatio: number | null };
  dns: { entries: number; hits: number; misses: number };
  egress: { id: string; label: string; kind: string; healthy: boolean; score: number | null; sessions: number; stats: { n: number; successRate: number | null; p95Ttfb: number | null; avgTtfb: number | null; timeoutRate: number | null; throughputBps: number | null }; load: { cpu: number | null; memUsedRatio: number | null } }[];
  assignedEgress: string | null;
  circuitsOpen: number;
  sessions: { sessions: number; loadedJars: number; incognitoContexts: number };
  remote: { browsers: string[]; contexts: number; pages: number };
  upstreamInFlight: number;
}

export interface AdblockStatus { available: boolean; loading: boolean; updatedAt: number | null; lists: number; networkRules: number; cosmeticRules: number; error: string | null }
