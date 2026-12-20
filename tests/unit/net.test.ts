import { test } from "node:test";
import assert from "node:assert/strict";
import { CircuitBreaker, backoffDelay } from "../../server/src/net/circuit.ts";
import { SharedCache, isCacheableResponse, freshnessMs } from "../../server/src/net/cache.ts";
import { SampleWindow, percentile } from "../../server/src/net/stats.ts";
import { RateLimiter, KeyedSemaphore } from "../../server/src/net/limiter.ts";
import { EgressPool } from "../../server/src/net/egress.ts";
import { GuardedResolver } from "../../server/src/security/resolver.ts";
import { siteOf, fetchSite, sameSiteContext } from "../../server/src/session/sameSite.ts";

test("circuit breaker opens after threshold, half-opens once, closes on success", () => {
  const cb = new CircuitBreaker({ threshold: 3, baseCooldownMs: 1000, maxCooldownMs: 10_000, maxKeys: 10 });
  const t = 1_000_000;
  for (let i = 0; i < 3; i++) { assert.equal(cb.allow("o", t), true); cb.failure("o", t); }
  assert.equal(cb.state("o", t), "open");
  assert.equal(cb.allow("o", t + 500), false);
  assert.equal(cb.allow("o", t + 1001), true, "half-open probe");
  assert.equal(cb.allow("o", t + 1002), false, "only one probe");
  cb.failure("o", t + 1003);
  assert.equal(cb.retryAfterMs("o", t + 1003), 2000, "cooldown doubles");
  cb.success("o");
  assert.equal(cb.state("o"), "closed");
});

test("backoff is bounded with jitter", () => {
  assert.equal(backoffDelay(0, 100, 2000, () => 1), 100);
  assert.equal(backoffDelay(10, 100, 2000, () => 1), 2000);
  assert.equal(backoffDelay(3, 100, 2000, () => 0), 0);
});

test("cache eligibility is conservative", () => {
  const h = { "content-type": "text/css", "cache-control": "public, max-age=60" };
  assert.equal(isCacheableResponse("GET", 200, h, false), true);
  assert.equal(isCacheableResponse("POST", 200, h, false), false);
  assert.equal(isCacheableResponse("GET", 200, h, true), false, "authorization");
  assert.equal(isCacheableResponse("GET", 200, { ...h, "set-cookie": "a=1" }, false), false);
  assert.equal(isCacheableResponse("GET", 200, { ...h, "cache-control": "private, max-age=60" }, false), false);
  assert.equal(isCacheableResponse("GET", 200, { ...h, vary: "Cookie" }, false), false);
  assert.equal(isCacheableResponse("GET", 200, { "content-type": "text/html", "cache-control": "max-age=60" }, false), false, "html never shared");
  assert.equal(freshnessMs({ "cache-control": "max-age=10, s-maxage=20" }), 20_000);
});

test("shared cache evicts LRU by bytes and dedups in-flight requests", async () => {
  const c = new SharedCache(100, 60);
  const e = (n: number) => ({ status: 200, headers: {}, body: Buffer.alloc(n), storedAt: Date.now(), expiresAt: Date.now() + 1000 });
  c.set("a", e(40)); c.set("b", e(40));
  c.get("a");
  c.set("c", e(40));
  assert.ok(c.get("a") && c.get("c") && !c.get("b"), "b evicted (LRU)");
  c.set("huge", e(70));
  assert.equal(c.get("huge"), null, "over entry limit");
  const lead = c.beginInflight("k");
  const follower = c.beginInflight("k");
  assert.equal(lead.leader, true); assert.equal(follower.leader, false);
  lead.done!(e(1));
  assert.equal((await follower.wait!)?.body.length, 1);
  c.set("x", { ...e(1), expiresAt: Date.now() - 1 });
  assert.equal(c.get("x"), null, "expired");
});

test("percentiles and sample windows", () => {
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
  assert.equal(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  const w = new SampleWindow(3);
  for (const t of [10, 20, 30, 40]) w.push({ at: Date.now(), ttfb: t, total: t, bytes: 0, ok: true, timeout: false });
  assert.equal(w.count, 3);
  assert.equal(w.summary().p50Ttfb, 30);
});

test("rate limiter and semaphore", async () => {
  const rl = new RateLimiter(60, 2);
  assert.equal(rl.take("k"), true); assert.equal(rl.take("k"), true); assert.equal(rl.take("k"), false);
  const s = new KeyedSemaphore(1, 1000);
  const r1 = await s.acquire("a");
  let got = false;
  const p = s.acquire("a").then((r) => { got = true; return r; });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(got, false);
  r1();
  (await p)();
  assert.equal(s.inUse("a"), 0);
});

test("egress selector prefers measured-faster healthy nodes and keeps sessions sticky", () => {
  const pool = new EgressPool({ resolver: new GuardedResolver({ allowPrivate: false }), proxies: ["http://127.0.0.1:1", "http://127.0.0.1:2"], includeDirect: false, connectTimeoutMs: 1000, headersTimeoutMs: 1000, bodyTimeoutMs: 1000, keepAliveTimeoutMs: 1000, connectionsPerOrigin: 2 });
  const [a, b] = pool.nodes;
  for (let i = 0; i < 20; i++) {
    pool.record(a, { at: Date.now(), ttfb: 400, total: 500, bytes: 1000, ok: true, timeout: false }, false);
    pool.record(b, { at: Date.now(), ttfb: 60, total: 80, bytes: 1000, ok: true, timeout: false }, false);
  }
  assert.equal(pool.pick("s1").id, b.id);
  // b becomes faster-but-flaky: timeouts dominate the score
  for (let i = 0; i < 2; i++) pool.record(b, { at: Date.now(), ttfb: 5000, total: 5000, bytes: 0, ok: false, timeout: true }, true);
  assert.equal(pool.pick("s1").id, b.id, "sticky while still healthy");
  pool.record(b, { at: Date.now(), ttfb: 5000, total: 5000, bytes: 0, ok: false, timeout: true }, true);
  assert.equal(b.healthy, false, "3 consecutive failures => unhealthy");
  assert.equal(pool.pick("s1").id, a.id, "moved only because node became unhealthy");
  void pool.close();
});

test("site computation and SameSite contexts", () => {
  assert.equal(siteOf("www.google.com"), "google.com");
  assert.equal(siteOf("a.b.example.co.uk"), "example.co.uk");
  assert.equal(siteOf("www.hepsiburada.com.tr"), "hepsiburada.com.tr");
  assert.equal(fetchSite(new URL("https://a.google.com"), new URL("https://www.google.com/x")), "same-site");
  assert.equal(fetchSite(new URL("https://evil.example"), new URL("https://www.google.com/x")), "cross-site");
  assert.equal(fetchSite(null, new URL("https://www.google.com/x")), "none");
  assert.equal(sameSiteContext("cross-site", true, "GET"), "lax");
  assert.equal(sameSiteContext("cross-site", false, "GET"), "none");
  assert.equal(sameSiteContext("cross-site", true, "POST"), "none");
  assert.equal(sameSiteContext("same-site", false, "POST"), "strict");
});
