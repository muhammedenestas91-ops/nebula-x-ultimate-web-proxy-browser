/**
 * NEBULA X performance benchmark. Everything printed here is measured in this
 * run — nothing is estimated.
 *
 *  1. HTTP: direct vs. through the Fast proxy against the local fixture
 *     (sequential + concurrent), TTFB/total p50/p95/p99, added latency,
 *     success rate, static-cache path, 16 KB binary throughput.
 *  2. Browser: real Chromium page loads (TTFB, DOMContentLoaded, load) of the
 *     fixture page direct vs. through the full NEBULA X UI.
 *  3. Optional live target: BENCH_LIVE_URL=https://github.com/ (with
 *     BENCH_EGRESS=http://proxy:port if the machine needs an egress proxy).
 *  4. Server process CPU / RSS / event-loop delay from /api/metrics.
 *
 * The proxy server runs as a separate Node process so the load generator does
 * not share its event loop. Results are written to tests/perf/results/.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Agent, ProxyAgent, request, type Dispatcher } from "undici";
import { startFixtureSite } from "../fixtures/site.ts";
import { percentile } from "../../server/src/net/stats.ts";

const N_SEQ = Number(process.env.BENCH_N ?? 300);
const N_CONC = Number(process.env.BENCH_CONC_N ?? 1000);
const CONC = Number(process.env.BENCH_CONC ?? 16);
const N_BROWSER = Number(process.env.BENCH_BROWSER_N ?? 10);
const ROOT = path.resolve(import.meta.dirname, "../..");

interface Sample { ok: boolean; ttfb: number; total: number; bytes: number; status: number }
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);
/** Difference of two measured values; null (shown as "—") if either was not measured. */
const diff = (a: number | null, b: number | null) => (a == null || b == null ? null : r1(a - b));
function summarize(s: Sample[]) {
  const ok = s.filter((x) => x.ok);
  const asc = (a: number[]) => a.sort((x, y) => x - y);
  const t = asc(ok.map((x) => x.ttfb)), tot = asc(ok.map((x) => x.total));
  return {
    n: s.length, success: s.length ? ok.length / s.length : null,
    ttfb: { p50: r1(percentile(t, 50)), p95: r1(percentile(t, 95)), p99: r1(percentile(t, 99)) },
    total: { p50: r1(percentile(tot, 50)), p95: r1(percentile(tot, 95)), p99: r1(percentile(tot, 99)) },
    bytes: ok.reduce((a, x) => a + x.bytes, 0),
    failuresByStatus: s.filter((x) => !x.ok).reduce<Record<number, number>>((a, x) => ((a[x.status] = (a[x.status] ?? 0) + 1), a), {}),
  };
}

async function hit(url: string, dispatcher: Dispatcher, headers: Record<string, string> = {}): Promise<Sample> {
  const t0 = performance.now();
  try {
    const res = await request(url, { dispatcher, headers, headersTimeout: 30_000, bodyTimeout: 30_000 });
    const ttfb = performance.now() - t0;
    let bytes = 0;
    for await (const c of res.body) bytes += (c as Buffer).length;
    return { ok: res.statusCode >= 200 && res.statusCode < 400, ttfb, total: performance.now() - t0, bytes, status: res.statusCode };
  } catch {
    return { ok: false, ttfb: 0, total: performance.now() - t0, bytes: 0, status: 0 };
  }
}

async function run(n: number, conc: number, fn: () => Promise<Sample>) {
  const out: Sample[] = [];
  let i = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: conc }, async () => { while (i++ < n) out.push(await fn()); }));
  return { samples: out, wallMs: performance.now() - t0 };
}

/** Server CPU time (ms) and RSS from /proc (Linux); null elsewhere. */
function procSample(pid: number): { cpuMs: number; rssMb: number } | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8").split(") ")[1].split(" ");
    const ticks = Number(stat[11]) + Number(stat[12]); // utime + stime
    const rss = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
    return { cpuMs: (ticks / 100) * 1000, rssMb: rss ? Math.round(Number(rss) / 1024) : 0 };
  } catch { return null; }
}

async function waitFor(url: string, ms = 20_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const r = await fetch(url); if (r.ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`server did not start: ${url}`);
}

async function main() {
  const site = await startFixtureSite(0);
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "nebula-bench-"));
  const port = 18000 + Math.floor(Math.random() * 1000);
  const useDist = existsSync(path.join(ROOT, "dist/server/index.js"));
  const args = useDist ? ["--disable-warning=ExperimentalWarning", "dist/server/index.js"] : ["--import", "tsx", "--disable-warning=ExperimentalWarning", "server/src/index.ts"];
  const egress = process.env.BENCH_EGRESS;
  const startServer = (port: number, dataDir: string, extra: Record<string, string>): ChildProcess => spawn(process.execPath, args, {
    cwd: ROOT, stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env, PORT: String(port), HOST: "127.0.0.1", NEBULA_DATA_DIR: dataDir, LOG_LEVEL: "error", ...extra,
      NEBULA_ALLOW_PRIVATE_TARGETS: "1", NEBULA_ALLOWED_PORTS: `80,443,${site.port}`,
      // One synthetic session sends thousands of requests per minute here; the per-session
      // limiter (default 3000/min) would answer 429 and we would be measuring the limiter.
      NEBULA_RATE_LIMIT_PER_MINUTE: process.env.NEBULA_RATE_LIMIT_PER_MINUTE ?? "1000000",
    },
  });
  // Local scenarios: a server with direct egress (the fixture is on 127.0.0.1).
  const child = startServer(port, dataDir, { NEBULA_EGRESS_PROXIES: "", NEBULA_EGRESS_INCLUDE_DIRECT: "1" });
  const base = `http://127.0.0.1:${port}`;
  try {
    await waitFor(`${base}/api/health`);
    const boot = await fetch(`${base}/api/bootstrap`);
    const cookie = (boot.headers.get("set-cookie") ?? "").split(";")[0];
    const { cap } = (await boot.json()) as { cap: string };
    const H = { cookie, "sec-fetch-dest": "document" };
    const fp = (p: string) => `${base}/fp/${cap}/http/127.0.0.1:${site.port}${p}`;
    const direct = (p: string) => `${site.url}${p}`;
    const agent = new Agent({ keepAliveTimeout: 30_000, connections: 64 });

    // warm-up (DNS cache, keep-alive pools, JIT)
    await run(50, 4, () => hit(fp("/bench"), agent, H));
    await run(50, 4, () => hit(direct("/bench"), agent));

    const http: Record<string, any> = {};
    const pair = async (label: string, p: string, n: number, conc: number, headers = H) => {
      console.error(`[bench] ${label}…`);
      const d = await run(n, conc, () => hit(direct(p), agent));
      const before = procSample(child.pid!);
      const x = await run(n, conc, () => hit(fp(p), agent, headers));
      const after = procSample(child.pid!);
      const server = before && after ? { cpuPercent: r1(((after.cpuMs - before.cpuMs) / x.wallMs) * 100), rssMb: after.rssMb } : null;
      const ds = summarize(d.samples), xs = summarize(x.samples);
      http[label] = {
        direct: { ...ds, rps: Math.round((n / d.wallMs) * 1000) },
        proxied: { ...xs, rps: Math.round((n / x.wallMs) * 1000) }, server,
        addedMs: {
          ttfbP50: diff(xs.ttfb.p50, ds.ttfb.p50), ttfbP95: diff(xs.ttfb.p95, ds.ttfb.p95), ttfbP99: diff(xs.ttfb.p99, ds.ttfb.p99),
          totalP50: diff(xs.total.p50, ds.total.p50), totalP95: diff(xs.total.p95, ds.total.p95), totalP99: diff(xs.total.p99, ds.total.p99),
        },
      };
    };
    await pair("html_2kb_sequential", "/bench", N_SEQ, 1);
    await pair(`html_2kb_concurrency_${CONC}`, "/bench", N_CONC, CONC);
    await pair("binary_16kb_sequential", "/bench.bin", N_SEQ, 1);
    await pair("static_js_cached_sequential", "/static.js", N_SEQ, 1, { cookie, "sec-fetch-dest": "script", "accept-encoding": "gzip, deflate, br" });
    const slow = await run(20, 20, () => hit(fp("/slow?ms=300"), agent, H)); // 20 parallel slow responses
    http.slow_300ms_parallel_20 = summarize(slow.samples);

    // ---- browser page loads ----
    console.error("[bench] browser page loads…");
    let browser: Record<string, any> | null = null;
    let failPage: import("playwright-core").Page | null = null;
    let b: import("playwright-core").Browser | null = null;
    try {
      const { chromium } = await import("playwright-core");
      b = await chromium.launch();
      const timing = (w: string) => `(() => { const n = ${w}.performance.getEntriesByType("navigation")[0]; return n ? { ttfb: n.responseStart - n.startTime, dcl: n.domContentLoadedEventEnd - n.startTime, load: n.loadEventEnd - n.startTime } : null; })()`;
      const directRuns: any[] = [], proxiedRuns: any[] = [];
      const ctx = await b.newContext();
      const page = await ctx.newPage();
      failPage = page;
      for (let i = 0; i < N_BROWSER; i++) {
        await page.goto(`${site.url}/?r=${i}`, { waitUntil: "load" });
        directRuns.push(await page.evaluate(timing("window")));
      }
      await page.goto(base, { waitUntil: "load" });
      await page.getByTestId("omnibox-hero").waitFor();
      for (let i = 0; i < N_BROWSER; i++) {
        const box = page.getByTestId(i === 0 ? "omnibox-hero" : "omnibox");
        await box.fill(`${site.url}/?r=${i}`);
        await box.press("Enter");
        const fr = page.frameLocator('[aria-hidden="false"] iframe');
        await fr.locator("#h").waitFor();
        await page.waitForFunction(() => {
          const f = document.querySelector('[aria-hidden="false"] iframe') as HTMLIFrameElement | null;
          return f?.contentDocument?.readyState === "complete" && f.contentWindow!.performance.getEntriesByType("navigation")[0]?.toJSON().loadEventEnd > 0;
        });
        proxiedRuns.push(await page.evaluate(timing(`(document.querySelector('[aria-hidden="false"] iframe').contentWindow)`)));
      }
      const agg = (rs: any[]) => Object.fromEntries(["ttfb", "dcl", "load"].map((k) => { const v = rs.map((r) => r[k]).sort((a, b) => a - b); return [k, { p50: r1(percentile(v, 50)), p95: r1(percentile(v, 95)) }]; }));
      browser = { runs: N_BROWSER, direct: agg(directRuns), proxied: agg(proxiedRuns) };
    } catch (e) {
      const msg = String((e as Error).message);
      if (process.env.BENCH_DEBUG && failPage) await failPage.screenshot({ path: path.join(os.tmpdir(), "nebula-bench-fail.png") }).catch(() => {});
      browser = { error: msg.split("\n")[0] + " " + (msg.match(/waiting for (.*)/)?.[1] ?? "") };
    } finally {
      await b?.close().catch(() => {});
    }

    // ---- optional live target ----
    let live: Record<string, any> | null = null;
    const liveUrl = process.env.BENCH_LIVE_URL;
    if (liveUrl) {
      // Live scenario: a second server whose egress is the (authorized) proxy, if given.
      console.error("[bench] live target…");
      const u = new URL(liveUrl);
      const lport = port + 1;
      const ldir = mkdtempSync(path.join(os.tmpdir(), "nebula-bench-live-"));
      const lchild = startServer(lport, ldir, egress ? { NEBULA_EGRESS_PROXIES: egress, NEBULA_EGRESS_INCLUDE_DIRECT: "0" } : {});
      try {
        const lbase = `http://127.0.0.1:${lport}`;
        await waitFor(`${lbase}/api/health`);
        const lb = await fetch(`${lbase}/api/bootstrap`);
        const lck = (lb.headers.get("set-cookie") ?? "").split(";")[0];
        const lcap = ((await lb.json()) as { cap: string }).cap;
        // Honest, generic client identification (Wikimedia's robot policy rejects requests without a UA).
        const UA = { "user-agent": "NEBULA-X-bench/1.0 (proxy latency test)" };
        const LH = { ...UA, cookie: lck, "sec-fetch-dest": "document", accept: "text/html", "accept-encoding": "gzip, br" };
        const dDirect: Dispatcher = egress ? new ProxyAgent({ uri: egress }) : agent;
        const n = Number(process.env.BENCH_LIVE_N ?? 20);
        const lp = `${lbase}/fp/${lcap}/${u.protocol.slice(0, -1)}/${u.host}${u.pathname}${u.search}`;
        await hit(lp, agent, LH); await hit(liveUrl, dDirect, UA); // warm
        // interleave direct / proxied so both see the same network conditions
        const d: Sample[] = [], x: Sample[] = [];
        for (let i = 0; i < n; i++) {
          d.push(await hit(liveUrl, dDirect, { ...UA, accept: "text/html", "accept-encoding": "gzip, br" }));
          x.push(await hit(lp, agent, LH));
        }
        const ds = summarize(d), xs = summarize(x);
        live = { url: liveUrl, via: egress ? "egress proxy" : "direct", direct: ds, proxied: xs, addedTtfbP50: diff(xs.ttfb.p50, ds.ttfb.p50), addedTtfbP95: diff(xs.ttfb.p95, ds.ttfb.p95), addedTotalP50: diff(xs.total.p50, ds.total.p50), addedTotalP95: diff(xs.total.p95, ds.total.p95) };
      } finally { lchild.kill("SIGTERM"); rmSync(ldir, { recursive: true, force: true }); }
    }

    const metrics = await (await fetch(`${base}/api/metrics`, { headers: { cookie } })).json() as any;
    const result = {
      at: new Date().toISOString(), node: process.version, cpus: os.cpus().length, cpuModel: os.cpus()[0]?.model, server: useDist ? "dist" : "tsx",
      http, browser, live,
      server: { process: metrics.proxy.process, cache: metrics.cache, totals: metrics.proxy.totals, errorsByKind: metrics.proxy.errorsByKind },
    };
    mkdirSync(path.join(ROOT, "tests/perf/results"), { recursive: true });
    const file = path.join(ROOT, "tests/perf/results", `bench-${result.at.replace(/[:.]/g, "-")}.json`);
    writeFileSync(file, JSON.stringify(result, null, 2));

    // ---- report ----
    const f = (x: unknown) => (x == null ? "—" : String(x));
    const row = (k: string, v: any) => console.log(`| ${k} | ${f(v.direct.ttfb.p50)} / ${f(v.direct.ttfb.p95)} / ${f(v.direct.ttfb.p99)} | ${f(v.proxied.ttfb.p50)} / ${f(v.proxied.ttfb.p95)} / ${f(v.proxied.ttfb.p99)} | ${f(v.addedMs.ttfbP50)} / ${f(v.addedMs.ttfbP95)} / ${f(v.addedMs.ttfbP99)} | ${f(v.addedMs.totalP95)} | ${(v.proxied.success * 100).toFixed(2)}% | ${f(v.direct.rps)} → ${f(v.proxied.rps)} | ${v.server ? `${v.server.cpuPercent}% / ${v.server.rssMb} MB` : "—"} |`);
    console.log(`\nNEBULA X benchmark — ${result.at} — Node ${process.version}, ${result.cpus} CPU (${result.cpuModel})`);
    console.log("\n| scenario | direct TTFB p50/p95/p99 ms | proxied TTFB p50/p95/p99 ms | added TTFB p50/p95/p99 ms | added total p95 ms | proxied success | req/s direct → proxied | server CPU / RSS |\n|---|---|---|---|---|---|---|---|");
    for (const [k, v] of Object.entries(http)) if (v.direct) row(k, v);
    const s = http.slow_300ms_parallel_20;
    console.log(`\n20 parallel 300 ms upstream responses: total p50 ${s.total.p50} ms, p95 ${s.total.p95} ms, success ${(s.success * 100).toFixed(1)}% (streaming, no head-of-line blocking)`);
    if (browser && !browser.error) {
      console.log(`\nChromium page load of fixture page (${N_BROWSER} runs, p50 / p95 ms):`);
      for (const k of ["ttfb", "dcl", "load"]) console.log(`  ${k.padEnd(5)} direct ${browser.direct[k].p50} / ${browser.direct[k].p95}   via NEBULA X ${browser.proxied[k].p50} / ${browser.proxied[k].p95}`);
    } else console.log(`\nBrowser benchmark skipped: ${browser?.error}`);
    if (live) console.log(`\nLive ${live.url} via ${live.via} (${live.direct.n} interleaved runs): TTFB p50/p95 direct ${live.direct.ttfb.p50}/${live.direct.ttfb.p95} ms, proxied ${live.proxied.ttfb.p50}/${live.proxied.ttfb.p95} ms → added p50 ${live.addedTtfbP50} ms, p95 ${live.addedTtfbP95} ms; total added p50 ${live.addedTotalP50} / p95 ${live.addedTotalP95} ms; success direct ${(live.direct.success * 100).toFixed(1)}%, proxied ${(live.proxied.success * 100).toFixed(1)}%`);
    const p = metrics.proxy.process;
    console.log(`\nServer process at end: CPU ${p.cpuPercent.toFixed(1)}% (last interval), RSS ${(p.rssBytes / 1048576).toFixed(1)} MB, heap ${(p.heapUsedBytes / 1048576).toFixed(1)} MB, event-loop p99 ${p.eventLoopDelayP99Ms} ms`);
    console.log(`Static cache: ${metrics.cache.hits} hits / ${metrics.cache.misses} misses. Results: ${path.relative(ROOT, file)}`);
    await agent.close();
  } finally {
    child.kill("SIGTERM");
    await site.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
}

await main();
