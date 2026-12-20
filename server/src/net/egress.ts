import os from "node:os";
import { Agent, ProxyAgent, type Dispatcher } from "undici";
import { SampleWindow, type Sample } from "./stats.js";
import type { GuardedResolver } from "../security/resolver.js";

export interface EgressNodeInfo {
  id: string; label: string; kind: "direct" | "proxy"; healthy: boolean; score: number | null;
  stats: ReturnType<SampleWindow["summary"]>; consecutiveFailures: number; unhealthyUntil: number;
  load: { cpu: number | null; memUsedRatio: number | null }; sessions: number;
}

export class EgressNode {
  readonly window = new SampleWindow(300);
  consecutiveFailures = 0;
  unhealthyUntil = 0;
  trips = 0;
  constructor(public id: string, public label: string, public kind: "direct" | "proxy", public dispatcher: Dispatcher) {}
  get healthy() { return Date.now() >= this.unhealthyUntil; }
}

/** Local process/host load — only measurable for the "direct" node (this host). */
export class HostLoad {
  private last = process.cpuUsage();
  private lastAt = process.hrtime.bigint();
  cpu = 0; // fraction of one core-set (0..1 over all cores)
  constructor() {
    const t = setInterval(() => this.sample(), 2000);
    t.unref();
  }
  sample() {
    const now = process.hrtime.bigint();
    const u = process.cpuUsage(this.last);
    const elapsedUs = Number(now - this.lastAt) / 1000;
    this.cpu = elapsedUs > 0 ? (u.user + u.system) / elapsedUs / os.cpus().length : 0;
    this.last = process.cpuUsage();
    this.lastAt = now;
  }
  get memUsedRatio() { return 1 - os.freemem() / os.totalmem(); }
}

export interface EgressOptions {
  resolver: GuardedResolver;
  proxies: string[];
  includeDirect: boolean;
  connectTimeoutMs: number;
  headersTimeoutMs: number;
  bodyTimeoutMs: number;
  keepAliveTimeoutMs: number;
  connectionsPerOrigin: number;
}

/**
 * Smart Connection Selector: picks among *authorized* egress nodes (direct
 * and/or configured forward proxies) using measured TTFB, p95, success rate,
 * timeout rate, throughput and (for this host) CPU/RAM load.
 * Sessions are sticky: a session only moves when its node becomes unhealthy.
 * This is NOT IP rotation: no node is chosen to evade a site's checks.
 */
export class EgressPool {
  nodes: EgressNode[] = [];
  private assignments = new Map<string, string>();
  readonly load = new HostLoad();

  constructor(opts: EgressOptions) {
    const common = {
      keepAliveTimeout: opts.keepAliveTimeoutMs,
      keepAliveMaxTimeout: Math.max(opts.keepAliveTimeoutMs, 60_000),
      connections: opts.connectionsPerOrigin,
      pipelining: 1,
      headersTimeout: opts.headersTimeoutMs,
      bodyTimeout: opts.bodyTimeoutMs,
    };
    if (opts.includeDirect || opts.proxies.length === 0) {
      const direct = new Agent({
        ...common,
        connect: {
          timeout: opts.connectTimeoutMs,
          lookup: opts.resolver.lookup as any,
          rejectUnauthorized: true, // TLS certificate validation is always on
          maxCachedSessions: 1000,  // TLS session resumption
        },
      });
      this.nodes.push(new EgressNode("direct", "Direct (this server)", "direct", direct));
    }
    opts.proxies.forEach((uri, i) => {
      const u = new URL(uri);
      const label = `Proxy ${i + 1} (${u.hostname}:${u.port || (u.protocol === "https:" ? 443 : 80)})`;
      const token = u.username ? `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString("base64")}` : undefined;
      const clean = `${u.protocol}//${u.host}`;
      const agent = new ProxyAgent({
        uri: clean,
        token,
        ...common,
        proxyTls: { timeout: opts.connectTimeoutMs },
        requestTls: { rejectUnauthorized: true, timeout: opts.connectTimeoutMs, maxCachedSessions: 1000 } as any,
        connect: { timeout: opts.connectTimeoutMs },
      } as any);
      this.nodes.push(new EgressNode(`proxy-${i + 1}`, label, "proxy", agent));
    });
  }

  get usesProxy() { return this.nodes.some((n) => n.kind === "proxy"); }

  score(n: EgressNode): number | null {
    const s = n.window.summary();
    const base = s.n === 0 ? 250 : 0.6 * (s.avgTtfb ?? 1000) + 0.4 * (s.p95Ttfb ?? 1000);
    const penalty = s.n === 0 ? 0 : (1 - (s.successRate ?? 1)) * 2000 + (s.timeoutRate ?? 0) * 3000;
    const loadPenalty = n.kind === "direct" && this.load.cpu > 0.85 ? 200 : 0;
    const tputBonus = s.throughputBps ? Math.min(100, (s.throughputBps / 1e6) * 10) : 0;
    return Math.round(base + penalty + loadPenalty - tputBonus);
  }

  pick(sessionKey: string): EgressNode {
    const assigned = this.assignments.get(sessionKey);
    if (assigned) {
      const node = this.nodes.find((n) => n.id === assigned);
      if (node && node.healthy) return node;
    }
    const healthy = this.nodes.filter((n) => n.healthy);
    const pool = healthy.length ? healthy : this.nodes;
    let best = pool[0];
    let bestScore = Infinity;
    for (const n of pool) {
      const sc = this.score(n) ?? Infinity;
      if (sc < bestScore) { best = n; bestScore = sc; }
    }
    this.assignments.set(sessionKey, best.id);
    if (this.assignments.size > 50_000) this.assignments.delete(this.assignments.keys().next().value!);
    return best;
  }

  assignedNodeId(sessionKey: string) { return this.assignments.get(sessionKey) ?? null; }

  record(node: EgressNode, s: Sample, networkFailure: boolean) {
    node.window.push(s);
    if (networkFailure) {
      node.consecutiveFailures++;
      if (node.consecutiveFailures >= 3 && this.nodes.length > 1) {
        node.trips++;
        node.unhealthyUntil = Date.now() + Math.min(300_000, 10_000 * 2 ** (node.trips - 1));
        node.consecutiveFailures = 0;
      }
    } else {
      node.consecutiveFailures = 0;
      node.trips = 0;
    }
  }

  startHealthChecks(url: string, intervalMs: number) {
    if (!url) return;
    const probe = async () => {
      for (const n of this.nodes) {
        const started = Date.now();
        try {
          const u = new URL(url);
          const res = await n.dispatcher.request({ origin: u.origin, path: u.pathname + u.search, method: "GET", headersTimeout: 5000, bodyTimeout: 5000 });
          const ttfb = Date.now() - started;
          let bytes = 0;
          for await (const c of res.body) bytes += (c as Buffer).length;
          const ok = res.statusCode < 500;
          this.record(n, { at: Date.now(), ttfb, total: Date.now() - started, bytes, ok, timeout: false }, !ok);
          if (ok && n.unhealthyUntil > Date.now()) n.unhealthyUntil = 0; // recovered
        } catch (err: any) {
          const timeout = /TIMEOUT/i.test(err?.code ?? "");
          this.record(n, { at: Date.now(), ttfb: Date.now() - started, total: Date.now() - started, bytes: 0, ok: false, timeout }, true);
        }
      }
    };
    const t = setInterval(probe, intervalMs);
    t.unref();
    probe();
  }

  info(): EgressNodeInfo[] {
    const counts = new Map<string, number>();
    for (const id of this.assignments.values()) counts.set(id, (counts.get(id) ?? 0) + 1);
    return this.nodes.map((n) => ({
      id: n.id, label: n.label, kind: n.kind, healthy: n.healthy, score: this.score(n),
      stats: n.window.summary(), consecutiveFailures: n.consecutiveFailures, unhealthyUntil: n.unhealthyUntil,
      load: n.kind === "direct" ? { cpu: this.load.cpu, memUsedRatio: this.load.memUsedRatio } : { cpu: null, memUsedRatio: null },
      sessions: counts.get(n.id) ?? 0,
    }));
  }

  async close() { await Promise.all(this.nodes.map((n) => n.dispatcher.close().catch(() => {}))); }
}
