import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { createApp, type NebulaApp } from "../../server/src/app.ts";
import { loadConfig, type AppConfig } from "../../server/src/config.ts";
import { startFixtureSite, type FixtureSite } from "../fixtures/site.ts";

let site: FixtureSite;
let app: NebulaApp;
let base = "";
let cap = "";
let sidCookie = "";
let dataDir = "";
let config: AppConfig;

function makeConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  process.env.NEBULA_DATA_DIR = dataDir;
  const c = loadConfig();
  return { ...c, allowPrivateTargets: true, allowedPorts: new Set([80, 443, site.port]), logLevel: "silent", ...overrides, remote: { ...c.remote, enabled: false } };
}

const H = (extra: Record<string, string> = {}) => ({ "x-nebula-client": "1", cookie: sidCookie, ...extra });
const nav = { "sec-fetch-dest": "iframe", "sec-fetch-mode": "navigate" };
const fp = (p: string, c = cap) => `${base}/fp/${c}/http/127.0.0.1:${site.port}${p}`;
/** A new browsing context with an empty cookie jar (only cookie-free requests use the shared cache). */
const freshCap = async () => (await (await fetch(`${base}/api/context/incognito`, { method: "POST", headers: H() })).json()).cap as string;

before(async () => {
  dataDir = mkdtempSync(path.join(os.tmpdir(), "nebula-it-"));
  site = await startFixtureSite();
  config = makeConfig();
  app = await createApp(config, { logger: false });
  const port = await app.listen(0, "127.0.0.1");
  base = `http://127.0.0.1:${port}`;
  const r = await fetch(`${base}/api/bootstrap`);
  sidCookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
  cap = (await r.json()).cap;
});

after(async () => {
  await app.close();
  await site.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test("bootstrap issues a session and a capability token", () => {
  assert.match(sidCookie, /^nx_sid=/);
  assert.match(cap, /^[A-Za-z0-9_-]{16,64}$/);
});

test("HTML is rewritten, security headers stripped, runtime injected, cookies kept server-side", async () => {
  const r = await fetch(fp("/"), { headers: nav });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-security-policy"), null);
  assert.equal(r.headers.get("x-frame-options"), null);
  assert.equal(r.headers.get("set-cookie"), null, "upstream cookies never reach the browser");
  assert.equal(r.headers.get("x-nebula-class"), "ok");
  const html = await r.text();
  assert.match(html, /self\.__NX__=/);
  assert.match(html, /src="\/__nx\/runtime\.js\?v=/);
  assert.match(html, new RegExp(`href="/fp/${cap}/http/127\\.0\\.0\\.1:${site.port}/style\\.css"`));
  assert.ok(!html.includes("integrity="));
  // srv=1 was set by "/" and must be sent on the next request (HttpOnly, server-side jar)
  const p2 = await (await fetch(fp("/page2.html"), { headers: { ...nav, referer: fp("/") } })).text();
  assert.match(p2, /srv=1/);
});

test("cookies survive redirects, SameSite rules are applied by context", async () => {
  const r = await fetch(fp("/set-cookie"), { headers: nav, redirect: "manual" });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), `/fp/${cap}/http/127.0.0.1:${site.port}/show-cookie`);
  const same = await (await fetch(fp("/show-cookie"), { headers: { "sec-fetch-dest": "empty", referer: fp("/") } })).text();
  assert.match(same, /a=1/); assert.match(same, /lax=2/); assert.match(same, /strict=3/);
  // cross-site subresource request: only SameSite=None-compatible cookies... (a=1 has no SameSite => Lax by default in tough-cookie? it is "none" context)
  const cross = await (await fetch(fp("/show-cookie"), { headers: { "sec-fetch-dest": "empty", referer: `${base}/fp/${cap}/https/evil.example/` } })).text();
  assert.doesNotMatch(cross, /strict=3/, "SameSite=Strict not sent cross-site");
  assert.doesNotMatch(cross, /lax=2/, "SameSite=Lax not sent on cross-site subresources");
});

test("incognito contexts have isolated cookie jars and can be destroyed", async () => {
  const r = await fetch(`${base}/api/context/incognito`, { method: "POST", headers: H() });
  const { cap: inc } = await r.json();
  assert.notEqual(inc, cap);
  const t = await (await fetch(`${base}/fp/${inc}/http/127.0.0.1:${site.port}/show-cookie`)).text();
  assert.equal(t, "cookies:");
  assert.equal((await fetch(`${base}/api/context/${inc}`, { method: "DELETE", headers: H() })).status, 200);
  assert.equal((await fetch(`${base}/fp/${inc}/http/127.0.0.1:${site.port}/show-cookie`)).status, 404);
});

test("cookie jars persist across server restarts (SQLite)", async () => {
  app.core.sessions.flush();
  const app2 = await createApp(config, { logger: false });
  const port2 = await app2.listen(0, "127.0.0.1");
  try {
    const t = await (await fetch(`http://127.0.0.1:${port2}/fp/${cap}/http/127.0.0.1:${site.port}/show-cookie`, { headers: nav })).text();
    assert.match(t, /a=1/);
  } finally { await app2.close(); }
});

test("compressed HTML (gzip, br) and legacy charsets are decoded and rewritten", async () => {
  for (const p of ["/gzip", "/br"]) {
    const r = await fetch(fp(p), { headers: nav });
    assert.equal(r.headers.get("content-encoding"), null);
    assert.match(await r.text(), new RegExp(`/fp/${cap}/http/127\\.0\\.0\\.1:${site.port}/page2\\.html`));
  }
  const t = await (await fetch(fp("/latin5"), { headers: nav })).text();
  assert.match(t, /Güneş Işık/);
});

test("POST bodies are forwarded and redirects are rewritten", async () => {
  const r = await fetch(fp("/submit"), { method: "POST", headers: { ...nav, "content-type": "application/x-www-form-urlencoded" }, body: "q=nebula+x" });
  assert.match(await r.text(), /POST:q=nebula\+x/);
  const red = await fetch(fp("/redirect"), { headers: nav, redirect: "manual" });
  assert.equal(red.status, 301);
  assert.equal(red.headers.get("location"), `/fp/${cap}/http/127.0.0.1:${site.port}/page2.html`);
});

test("429 and challenge pages are classified separately from network errors", async () => {
  const r = await fetch(fp("/ratelimited"), { headers: nav });
  assert.equal(r.status, 429);
  assert.equal(r.headers.get("x-nebula-class"), "rate_limited");
  const s = await fetch(fp("/sorry-redirect"), { headers: nav, redirect: "manual" });
  assert.equal(s.headers.get("x-nebula-class"), "captcha");
  const dead = await fetch(`${base}/fp/${cap}/http/127.0.0.1:1/`, { headers: nav });
  assert.equal(dead.headers.get("x-nebula-error"), "connect");
  assert.match(await dead.text(), /Could not connect/);
});

test("static resources: shared cache hit + request de-duplication", async () => {
  const c = await freshCap();
  const before = site.hits.get("/static.js") ?? 0;
  const hdr = { "sec-fetch-dest": "script", "accept-encoding": "gzip, br" };
  const results = await Promise.all(Array.from({ length: 10 }, () => fetch(fp("/static.js", c), { headers: hdr }).then(async (r) => ({ cache: r.headers.get("x-nebula-cache"), body: await r.text() }))));
  assert.equal((site.hits.get("/static.js") ?? 0) - before, 1, "10 concurrent requests => 1 upstream fetch");
  assert.ok(results.every((r) => r.body.includes("STATIC_OK")));
  const again = await fetch(fp("/static.js", c), { headers: hdr });
  assert.equal(again.headers.get("x-nebula-cache"), "HIT");
  assert.equal((site.hits.get("/static.js") ?? 0) - before, 1);
  const css = await fetch(fp("/style.css", c), { headers: { "sec-fetch-dest": "style" } });
  await css.text();
  assert.equal((await fetch(fp("/style.css", c), { headers: { "sec-fetch-dest": "style" } })).headers.get("x-nebula-cache"), "HIT");
});

test("requests that carry the session's cookies never use the shared cache", async () => {
  const c = await freshCap();
  const set = await fetch(`${base}/fc/${c}`, { method: "POST", headers: { "content-type": "application/json", referer: fp("/", c) }, body: JSON.stringify({ url: `http://127.0.0.1:${site.port}/`, cookie: "mine=1; path=/" }) });
  assert.equal(set.status, 200);
  const before = site.hits.get("/static.js") ?? 0;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(fp("/static.js", c), { headers: { "sec-fetch-dest": "script", "accept-encoding": "gzip, br" } });
    await r.text();
    assert.equal(r.headers.get("x-nebula-cache"), null, "not served from or stored in the shared cache");
  }
  assert.equal((site.hits.get("/static.js") ?? 0) - before, 3);
});

test("downloads stream with filename; navigations to attachments go to the download manager", async () => {
  const size = 3 * 1024 * 1024 + 17;
  const r = await fetch(`${base}/fd/${cap}/http/127.0.0.1:${site.port}/download?size=${size}`);
  assert.match(r.headers.get("content-disposition") ?? "", /nebula-test\.bin/);
  assert.equal(Number(r.headers.get("content-length")), size);
  assert.equal((await r.arrayBuffer()).byteLength, size);
  const stub = await (await fetch(fp(`/download?size=10`), { headers: nav })).text();
  assert.match(stub, /"__nx":"download"/);
});

test("WebSocket bridge relays messages", async () => {
  const ws = new WebSocket(`${base.replace("http", "ws")}/fw/${cap}?u=${encodeURIComponent(`ws://127.0.0.1:${site.port}/echo`)}`);
  const msg = await new Promise<string>((resolve, reject) => {
    ws.on("open", () => ws.send("hello"));
    ws.on("message", (d) => resolve(d.toString()));
    ws.on("error", reject);
    setTimeout(() => reject(new Error("ws timeout")), 5000);
  });
  ws.close();
  assert.equal(msg, "echo:hello");
});

test("document.cookie writes from the runtime reach the jar", async () => {
  const r = await fetch(`${base}/fc/${cap}`, { method: "POST", headers: { "content-type": "application/json", referer: fp("/") }, body: JSON.stringify({ url: `http://127.0.0.1:${site.port}/`, cookie: "jsset=42; path=/" }) });
  assert.match((await r.json()).cookies, /jsset=42/);
  // A page may not write (or read back) another site's cookies, nor write without saying which page it is.
  const other = await fetch(`${base}/fc/${cap}`, { method: "POST", headers: { "content-type": "application/json", referer: fp("/") }, body: JSON.stringify({ url: "https://bank.example/", cookie: "sid=evil" }) });
  assert.equal(other.status, 403);
  const anon = await fetch(`${base}/fc/${cap}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: `http://127.0.0.1:${site.port}/`, cookie: "x=1" }) });
  assert.equal(anon.status, 403);
  assert.match(await (await fetch(fp("/show-cookie"), { headers: nav })).text(), /jsset=42/);
});

test("referer fallback sends escaped root-relative requests back into the proxy", async () => {
  const r = await fetch(`${base}/api2/thing?x=1`, { headers: { referer: fp("/") }, redirect: "manual" });
  assert.equal(r.status, 307);
  assert.equal(r.headers.get("location"), `/fp/${cap}/http/127.0.0.1:${site.port}/api2/thing?x=1`);
});

test("API: CSRF header required, metrics are measured, privacy endpoints work", async () => {
  assert.equal((await fetch(`${base}/api/context/incognito`, { method: "POST", headers: { cookie: sidCookie } })).status, 403);
  const m = await (await fetch(`${base}/api/metrics`, { headers: H() })).json();
  assert.ok(m.proxy.requests > 0);
  assert.ok(m.proxy.ttfb.p50 !== null);
  assert.ok(m.cache.hits > 0);
  assert.equal(m.egress[0].id, "direct");
  const ck = await (await fetch(`${base}/api/privacy/cookies?cap=${cap}`, { headers: H() })).json();
  assert.ok(ck.total >= 1);
  await fetch(`${base}/api/privacy/cookies?cap=${cap}`, { method: "DELETE", headers: H() });
  assert.equal((await (await fetch(`${base}/api/privacy/cookies?cap=${cap}`, { headers: H() })).json()).total, 0);
  assert.equal((await fetch(`${base}/api/privacy/cookies?cap=someoneelsescap12345`, { headers: H() })).status, 404);
});

test("service worker registration by proxied sites is refused", async () => {
  const r = await fetch(fp("/static.js"), { headers: { "service-worker": "script" } });
  assert.equal(r.status, 403);
});

test("concurrency permits are always released (cache hits, HEAD, 304, download stub)", async () => {
  const script = { "sec-fetch-dest": "script", "accept-encoding": "gzip" };
  const c = await freshCap();
  // more requests than the per-session limit (96): a leaked permit would hang here
  for (let i = 0; i < 150; i++) {
    const r = await fetch(fp("/static.js", c), { headers: script });
    await r.arrayBuffer();
  }
  for (let i = 0; i < 20; i++) await fetch(fp("/page2.html"), { method: "HEAD" });
  for (let i = 0; i < 20; i++) await (await fetch(fp("/download?size=10"), { headers: nav })).text();
  const lm = (await fetch(fp("/img.png"))).headers.get("last-modified");
  if (lm) for (let i = 0; i < 5; i++) await fetch(fp("/img.png"), { headers: { "if-modified-since": lm } });
  assert.equal(app.core.semaphore.totalActive, 0);
  assert.ok(app.core.cache.hits >= 100);
});

test("SSRF protection with production settings", async () => {
  const strict = await createApp({ ...config, allowPrivateTargets: false, allowedPorts: new Set([80, 443]) }, { logger: false, dbFile: ":memory:" });
  const port = await strict.listen(0, "127.0.0.1");
  try {
    const b = `http://127.0.0.1:${port}`;
    const c = (await (await fetch(`${b}/api/bootstrap`)).json()).cap;
    for (const t of [`http/127.0.0.1:${site.port}/`, "http/localhost/", "http/169.254.169.254/", "http/[::1]/", "http/10.0.0.8/", "https/example.com:6379/"]) {
      const r = await fetch(`${b}/fp/${c}/${t}`, { headers: nav });
      assert.equal(r.status, 403, t);
      assert.equal(r.headers.get("x-nebula-error"), "blocked_target", t);
    }
    const ws = new WebSocket(`ws://127.0.0.1:${port}/fw/${c}?u=${encodeURIComponent(`ws://127.0.0.1:${site.port}/echo`)}`);
    const code = await new Promise((resolve) => { ws.on("unexpected-response", (_q, res) => resolve(res.statusCode)); ws.on("open", () => resolve("open")); ws.on("error", () => resolve("error")); });
    assert.notEqual(code, "open");
  } finally { await strict.close(); }
});

test("with an access password, /api/health stays public and other APIs require login", async () => {
  const locked = await createApp({ ...config, accessPassword: "pw-for-test" }, { logger: false, dbFile: ":memory:" });
  const port = await locked.listen(0, "127.0.0.1");
  try {
    const b = `http://127.0.0.1:${port}`;
    const h = await fetch(`${b}/api/health`);
    assert.equal(h.status, 200);
    assert.equal((await h.json()).ok, true);
    assert.equal((await fetch(`${b}/api/health?probe=1`)).status, 200);
    assert.equal((await fetch(`${b}/api/metrics`)).status, 401);
  } finally { await locked.close(); }
});

test("circuit breaker stops hammering a failing origin", async () => {
  const deadOrigin = `${base}/fp/${cap}/http/127.0.0.1:2`;
  const statuses: string[] = [];
  for (let i = 0; i < 7; i++) statuses.push((await fetch(`${deadOrigin}/`, { headers: nav })).headers.get("x-nebula-error") ?? "");
  assert.ok(statuses.includes("circuit_open"), statuses.join(","));
});

test("rate limiting per session", async () => {
  const limited = await createApp({ ...config, limits: { ...config.limits, rateLimitPerMinute: 30 } }, { logger: false, dbFile: ":memory:" });
  const port = await limited.listen(0, "127.0.0.1");
  try {
    const b = `http://127.0.0.1:${port}`;
    const c = (await (await fetch(`${b}/api/bootstrap`)).json()).cap;
    const codes = await Promise.all(Array.from({ length: 20 }, () => fetch(`${b}/fp/${c}/http/127.0.0.1:${site.port}/page2.html`).then((r) => r.status)));
    assert.ok(codes.includes(429), codes.join(","));
  } finally { await limited.close(); }
});

test("privacy reset destroys the session and its contexts", async () => {
  const r = await fetch(`${base}/api/privacy/reset`, { method: "POST", headers: H() });
  assert.equal(r.status, 200);
  assert.equal((await fetch(fp("/page2.html"))).status, 404);
});
