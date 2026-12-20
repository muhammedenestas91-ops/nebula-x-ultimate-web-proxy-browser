import { monitorEventLoopDelay } from "node:perf_hooks";
import { percentile } from "./stats.js";

export interface RequestMetric {
  at: number; mode: "fast" | "compat" | "remote"; host: string; status: number; ttfb: number | null; total: number;
  bytes: number; cacheHit: boolean; egress: string | null; errorKind: string | null; classification: string | null;
}

/** Process-wide metrics. Only stores measured values; nothing is estimated. */
export class Metrics {
  private reqs: RequestMetric[] = [];
  private idx = 0;
  private readonly size = 5000;
  readonly startedAt = Date.now();
  totals = { requests: 0, errors: 0, bytes: 0, wsOpen: 0, wsTotal: 0 };
  errorsByKind: Record<string, number> = {};
  classifications: Record<string, number> = {};
  private eld = monitorEventLoopDelay({ resolution: 20 });
  private cpuLast = process.cpuUsage();
  private cpuAt = Date.now();
  private cpuPct = 0;

  constructor() {
    this.eld.enable();
    const t = setInterval(() => {
      const u = process.cpuUsage(this.cpuLast);
      const dt = (Date.now() - this.cpuAt) * 1000;
      this.cpuPct = dt > 0 ? ((u.user + u.system) / dt) * 100 : 0;
      this.cpuLast = process.cpuUsage();
      this.cpuAt = Date.now();
    }, 1000);
    t.unref();
  }

  record(m: RequestMetric) {
    this.totals.requests++;
    this.totals.bytes += m.bytes;
    if (m.errorKind) { this.totals.errors++; this.errorsByKind[m.errorKind] = (this.errorsByKind[m.errorKind] ?? 0) + 1; }
    if (m.classification && m.classification !== "ok") this.classifications[m.classification] = (this.classifications[m.classification] ?? 0) + 1;
    if (this.reqs.length < this.size) this.reqs.push(m);
    else { this.reqs[this.idx] = m; this.idx = (this.idx + 1) % this.size; }
  }

  snapshot(windowMs = 5 * 60_000) {
    const now = Date.now();
    const recent = this.reqs.filter((r) => now - r.at <= windowMs);
    const ttfb = recent.filter((r) => r.ttfb !== null && !r.cacheHit && !r.errorKind).map((r) => r.ttfb!).sort((a, b) => a - b);
    const total = recent.filter((r) => !r.errorKind).map((r) => r.total).sort((a, b) => a - b);
    const last60 = recent.filter((r) => now - r.at <= 60_000);
    const mem = process.memoryUsage();
    const byMode: Record<string, number> = {};
    for (const r of recent) byMode[r.mode] = (byMode[r.mode] ?? 0) + 1;
    return {
      windowMs,
      requests: recent.length,
      errors: recent.filter((r) => r.errorKind).length,
      successRate: recent.length ? recent.filter((r) => !r.errorKind && r.status < 500).length / recent.length : null,
      ttfb: { p50: percentile(ttfb, 50), p95: percentile(ttfb, 95), p99: percentile(ttfb, 99), n: ttfb.length },
      total: { p50: percentile(total, 50), p95: percentile(total, 95), p99: percentile(total, 99), n: total.length },
      throughputBps: last60.reduce((a, r) => a + r.bytes, 0) / 60,
      cacheHits: recent.filter((r) => r.cacheHit).length,
      byMode,
      process: {
        cpuPercent: Math.round(this.cpuPct * 10) / 10,
        rssBytes: mem.rss, heapUsedBytes: mem.heapUsed, externalBytes: mem.external,
        eventLoopDelayP99Ms: Math.round(this.eld.percentile(99) / 1e4) / 100,
        uptimeSec: Math.round((now - this.startedAt) / 1000),
      },
      totals: this.totals,
      errorsByKind: this.errorsByKind,
      classifications: this.classifications,
    };
  }
}
