import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { createHmac, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import { WebSocketServer } from "ws";
import type { AppConfig } from "./config.js";
import { Hypercore, PUBLIC_DIR } from "./hypercore.js";
import { handleFastProxy, handleCookieWrite } from "./proxy/fastProxy.js";
import { handleWsUpgrade } from "./proxy/wsBridge.js";
import { parseProxyPath, encodeProxyUrl, proxyPrefix } from "./proxy/codec.js";
import { configureWisp, handleWispUpgrade } from "./wisp.js";
import { clientIp, markRelayedClient } from "./net/clientIp.js";

const envLimit = (name: string, def: number) => { const n = Number(process.env[name]); return Number.isFinite(n) && n > 0 ? Math.floor(n) : def; };
import { GuardProxy } from "./security/guardProxy.js";
import { RemoteManager } from "./remote/manager.js";
import { ProxyError } from "./security/errors.js";
import { AUTO_HINTS } from "./autoHints.js";
import { setSessionLang } from "./session/lang.js";

const ROOT = path.resolve(PUBLIC_DIR, "../..");
const pkgDir = (name: string) => path.join(ROOT, "node_modules", name);

export const VERSION = "2.0.0";
const SID = "nx_sid";
const AUTH = "nx_auth";

function parseCookies(h: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? "").split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export interface NebulaApp {
  fastify: FastifyInstance;
  server: http.Server;
  core: Hypercore;
  remote: RemoteManager;
  guard: GuardProxy;
  listen(port?: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export async function createApp(config: AppConfig, opts: { dbFile?: string; webRoot?: string; logger?: boolean } = {}): Promise<NebulaApp> {
  const core = new Hypercore(config, { dbFile: opts.dbFile });
  core.adblock.start();
  configureWisp(core);
  const guard = new GuardProxy(core);
  await guard.listen();
  const remote = new RemoteManager(core, guard);
  const contentHost = config.contentOrigin ? new URL(config.contentOrigin).host : "";
  const isSecure = (req: IncomingMessage) => (config.trustProxy ? String(req.headers["x-forwarded-proto"] ?? "").startsWith("https") : false) || (req.socket as any).encrypted === true;

  // ---------- auth ----------
  const sign = (v: string) => createHmac("sha256", config.secret).update(v).digest("base64url");
  const authOk = (req: IncomingMessage) => {
    if (!config.accessPassword) return true;
    const tok = parseCookies(req.headers.cookie)[AUTH];
    if (!tok) return false;
    const [exp, mac] = tok.split(".");
    if (!exp || !mac || Number(exp) < Date.now()) return false;
    const want = Buffer.from(sign(`auth.${exp}`));
    const got = Buffer.from(mac);
    return want.length === got.length && timingSafeEqual(want, got);
  };
  const cookieAttrs = (req: IncomingMessage, maxAge: number) => `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${isSecure(req) ? "; Secure" : ""}`;

  const sessionFor = (req: IncomingMessage, res: ServerResponse): string => {
    const existing = parseCookies(req.headers.cookie)[SID];
    const { sid, created } = core.sessions.ensureSession(existing);
    if (created) {
      const prev = res.getHeader("set-cookie");
      const list = Array.isArray(prev) ? prev : prev ? [String(prev)] : [];
      res.setHeader("set-cookie", [...list, `${SID}=${sid}; ${cookieAttrs(req, 90 * 24 * 3600)}`]);
    }
    return sid;
  };

  // ---------- raw fast path for proxy traffic ----------
  const isContentPath = (p: string) => p.startsWith("/fp/") || p.startsWith("/fd/") || p.startsWith("/fc/") || p.startsWith("/fw/") || p.startsWith("/__nx/");
  // Content-origin relay (edge/edge.mjs): a second hostname whose requests reach this server through a small
  // relay. The relay proves itself with NEBULA_EDGE_KEY; such requests count as arriving on the content host,
  // and the client address it reports is used for rate limits. The relay headers are removed from every
  // request at once, valid or not, so they are never passed on to a proxied site.
  const edgeKey = config.edgeKey && contentHost ? Buffer.from(config.edgeKey) : null;
  const viaEdge = new WeakSet<IncomingMessage>();
  const intake = (req: IncomingMessage) => {
    const key = req.headers["x-nebula-edge-key"], ip = req.headers["x-nebula-client-ip"];
    if (key === undefined && ip === undefined) return;
    delete req.headers["x-nebula-edge-key"]; delete req.headers["x-nebula-client-ip"];
    for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2) {
      const n = req.rawHeaders[i].toLowerCase();
      if (n === "x-nebula-edge-key" || n === "x-nebula-client-ip") req.rawHeaders.splice(i, 2);
    }
    if (!edgeKey || typeof key !== "string") return;
    const got = Buffer.from(key);
    if (got.length !== edgeKey.length || !timingSafeEqual(got, edgeKey)) return;
    viaEdge.add(req);
    if (typeof ip === "string") markRelayedClient(req, ip);
  };
  const hostAllowed = (req: IncomingMessage, contentPath: boolean) => {
    if (!contentHost) return true;
    const host = viaEdge.has(req) ? contentHost : String(req.headers.host ?? "");
    return contentPath ? host === contentHost : host !== contentHost;
  };

  const handleRaw = (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = req.url ?? "/";
    if (url.startsWith("/fp/") || url.startsWith("/fd/")) {
      if (!hostAllowed(req, true)) { res.writeHead(421); res.end(); return true; }
      if (req.headers["service-worker"] === "script") { res.writeHead(403, { "content-type": "text/plain" }); res.end("Service workers of proxied sites are not supported in Fast mode."); return true; }
      void handleFastProxy(core, req, res, url.startsWith("/fd/") ? "download" : "proxy");
      return true;
    }
    if (url.startsWith("/__nx/ab.css")) {
      const css = core.adblock.engine?.genericCss() ?? "";
      res.writeHead(200, { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
      res.end(css);
      return true;
    }
    if (url.startsWith("/__nx/runtime.js")) {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff" });
      res.end(core.runtimeSource);
      return true;
    }
    // Referer fallback: root-relative URLs produced at runtime (e.g. "/search?q=")
    // that escaped rewriting are sent back into the proxy of the page that requested them.
    // The app shell itself ("/") is included when a frame asks for it: a proxied page never means NEBULA X.
    const frameWantsShell = (url === "/" || url === "/index.html") && req.headers["sec-fetch-dest"] === "iframe";
    if ((!isKnownAppPath(url) || frameWantsShell) && req.headers.referer) {
      try {
        const ref = new URL(req.headers.referer);
        const parsed = parseProxyPath(ref.pathname + ref.search);
        if (parsed?.target && core.sessions.resolveCap(parsed.cap)) {
          const dest = encodeProxyUrl(proxyPrefix(parsed.cap), new URL(url, parsed.target.origin));
          res.writeHead(307, { location: dest, "cache-control": "no-store" });
          res.end();
          return true;
        }
      } catch { /* fall through */ }
    }
    return false;
  };

  let fastifyHandler: ((req: IncomingMessage, res: ServerResponse) => void) | null = null;
  const server = http.createServer({ keepAliveTimeout: 65_000, headersTimeout: 66_000, requestTimeout: 0 }, (req, res) => {
    if (config.trustProxy ? String(req.headers["x-forwarded-proto"] ?? "").startsWith("https") : (req.socket as any).encrypted === true) {
      res.setHeader("strict-transport-security", "max-age=15552000");
    }
    intake(req);
    if (handleRaw(req, res)) return;
    fastifyHandler!(req, res);
  });
  // Upper bound on open sockets, so a flood of idle connections cannot exhaust file descriptors or memory.
  server.maxConnections = envLimit("NEBULA_MAX_CONNECTIONS", 4000);

  const fastify = Fastify({
    logger: opts.logger === false ? false : { level: config.logLevel },
    // one trusted hop: req.ip is the address that proxy saw, not an entry the client wrote into X-Forwarded-For
    trustProxy: config.trustProxy ? (_addr: string, hop: number) => hop < 1 : false,
    bodyLimit: 64 * 1024,
    serverFactory: (handler) => { fastifyHandler = handler; return server; },
  });

  fastify.addHook("onRequest", async (req, reply) => {
    const p = req.url;
    if (!hostAllowed(req.raw, isContentPath(p))) return reply.code(421).send({ error: "misdirected" });
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "same-origin");
    // /api/health stays public so load balancers (Render, Cloud Run, Docker) can probe it; it reveals only version + uptime.
    const path = p.split("?", 1)[0];
    if (path.startsWith("/api/") && path !== "/api/login" && path !== "/api/bootstrap" && path !== "/api/health" && !authOk(req.raw)) return reply.code(401).send({ error: "auth_required" });
    if (p.startsWith("/api/") && req.method !== "GET" && req.method !== "HEAD") {
      // CSRF: state-changing API calls must come from our UI (custom header => preflighted cross-origin).
      if (req.headers["x-nebula-client"] !== "1") return reply.code(403).send({ error: "csrf" });
    }
  });

  const apiLimiter = (req: FastifyRequest, reply: FastifyReply, n = 1) => {
    if (!core.rateLimiter.take(`api:${req.ip}`, n)) { reply.code(429).send({ error: "rate_limited" }); return false; }
    return true;
  };

  fastify.get("/api/health", async () => ({ ok: true, version: VERSION, uptimeSec: Math.round(process.uptime()) }));

  fastify.get("/api/bootstrap", async (req, reply) => {
    const authed = authOk(req.raw);
    const base = { version: VERSION, authRequired: !authed, contentOrigin: config.contentOrigin || null };
    if (!authed) return base;
    // A new session is a database row: creating them is rate-limited per client like the other API calls.
    if (!/(?:^|;\s*)nx_sid=/.test(req.headers.cookie ?? "") && !apiLimiter(req, reply)) return;
    const sid = sessionFor(req.raw, reply.raw);
    return {
      ...base,
      cap: core.sessions.normalCap(sid),
      runtimeVersion: core.runtimeVersion,
      engines: remote.engines(),
      features: { fast: true, compat: true, remote: remote.engines().some((e) => e.available) },
      autoHints: AUTO_HINTS,
      egress: core.egress.nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind })),
      sharedEgressNotice: true,
    };
  });

  fastify.post<{ Body: { password?: string } }>("/api/login", async (req, reply) => {
    if (!apiLimiter(req, reply, 20)) return;
    if (!config.accessPassword) return { ok: true };
    const pw = Buffer.from(String(req.body?.password ?? ""));
    const want = Buffer.from(config.accessPassword);
    const ok = pw.length === want.length && timingSafeEqual(pw, want);
    if (!ok) return reply.code(401).send({ ok: false });
    const exp = Date.now() + 30 * 24 * 3600_000;
    reply.header("set-cookie", `${AUTH}=${exp}.${sign(`auth.${exp}`)}; ${cookieAttrs(req.raw, 30 * 24 * 3600)}`);
    return { ok: true };
  });

  const ownedCap = (req: FastifyRequest, cap: string | undefined) => {
    const sid = parseCookies(req.headers.cookie)[SID];
    if (!sid || !cap || !core.sessions.ownsCap(sid, cap)) throw new ProxyError("invalid_url", "Unknown context", 404);
    return { sid, cap };
  };

  fastify.post<{ Body: { lang?: string } }>("/api/lang", async (req, reply) => {
    if (!apiLimiter(req, reply)) return;
    const lang = req.body?.lang;
    if (lang !== "tr" && lang !== "en") return reply.code(400).send({ error: "lang" });
    setSessionLang(sessionFor(req.raw, reply.raw), lang);
    return { ok: true };
  });

  // Built-in ad blocker: the UI reports its switch and allowed sites; the counters show what was blocked.
  fastify.post<{ Body: { enabled?: unknown; allow?: unknown; rules?: unknown } }>("/api/adblock", async (req, reply) => {
    if (!apiLimiter(req, reply)) return;
    const { enabled, allow, rules } = req.body ?? {};
    const strings = (v: unknown) => Array.isArray(v) && v.every((h) => typeof h === "string");
    if (typeof enabled !== "boolean" || !strings(allow) || (rules !== undefined && !strings(rules))) return reply.code(400).send({ error: "adblock" });
    core.adblock.setPrefs(sessionFor(req.raw, reply.raw), { enabled, allow: allow as string[], rules: rules as string[] | undefined });
    return { ok: true, status: core.adblock.getStatus() };
  });
  fastify.get("/api/adblock", async (req, reply) => {
    const sid = sessionFor(req.raw, reply.raw);
    return { status: core.adblock.getStatus(), stats: core.adblock.stats(sid) };
  });
  fastify.delete("/api/adblock/stats", async (req, reply) => {
    core.adblock.resetStats(sessionFor(req.raw, reply.raw));
    return { ok: true };
  });

  fastify.post("/api/context/incognito", async (req, reply) => {
    if (!apiLimiter(req, reply)) return;
    const sid = sessionFor(req.raw, reply.raw);
    return { cap: core.sessions.createIncognito(sid) };
  });
  fastify.delete<{ Params: { cap: string } }>("/api/context/:cap", async (req) => {
    const { cap } = ownedCap(req, req.params.cap);
    const info = core.sessions.resolveCap(cap)!;
    if (!info.incognito) throw new ProxyError("invalid_url", "Only incognito contexts can be deleted this way", 400);
    await remote.closeAllFor(cap);
    core.sessions.deleteIncognito(cap);
    return { ok: true };
  });

  fastify.get<{ Querystring: { cap?: string } }>("/api/privacy/cookies", async (req) => {
    const { cap } = ownedCap(req, req.query.cap);
    return core.sessions.cookieSummary(cap);
  });
  fastify.delete<{ Querystring: { cap?: string; domain?: string } }>("/api/privacy/cookies", async (req) => {
    const { cap } = ownedCap(req, req.query.cap);
    await core.sessions.clearCookies(cap, req.query.domain || undefined);
    return { ok: true };
  });
  fastify.post("/api/privacy/reset", async (req, reply) => {
    const sid = parseCookies(req.headers.cookie)[SID];
    if (sid) {
      const caps = core.sessions.destroySession(sid);
      for (const c of caps) await remote.closeAllFor(c);
    }
    reply.header("set-cookie", `${SID}=; ${cookieAttrs(req.raw, 0)}`);
    return { ok: true };
  });

  fastify.get("/api/engines", async () => remote.engines());

  fastify.get("/api/metrics", async (req) => {
    const sid = parseCookies(req.headers.cookie)[SID];
    const cap = sid && core.sessions.sessionExists(sid) ? core.sessions.normalCap(sid) : null;
    return {
      at: Date.now(),
      proxy: core.metrics.snapshot(),
      cache: core.cache.stats(),
      dns: { entries: core.resolver.size, hits: core.resolver.hits, misses: core.resolver.misses },
      egress: core.egress.info(),
      assignedEgress: cap ? core.egress.assignedNodeId(cap) : null,
      circuitsOpen: core.circuit.openCount,
      sessions: core.sessions.stats(),
      remote: remote.stats(),
      upstreamInFlight: core.semaphore.totalActive,
    };
  });

  fastify.post<{ Params: { cap: string }; Body: { url?: string; cookie?: string } }>("/fc/:cap", async (req, reply) => {
    if (!core.rateLimiter.take(`cap:${req.params.cap}`)) return reply.code(429).send({ error: "rate_limited" });
    return handleCookieWrite(core, req.params.cap, req.body ?? {}, req.raw);
  });

  fastify.get<{ Params: { id: string }; Querystring: { cap?: string } }>("/rb/download/:id", async (req, reply) => {
    const { cap } = ownedCap(req, req.query.cap);
    const d = remote.openDownload(req.params.id, cap);
    if (!d) return reply.code(404).send({ error: "not_found" });
    reply.header("content-type", "application/octet-stream");
    reply.header("content-length", String(d.size));
    reply.header("content-disposition", `attachment; filename*=UTF-8''${encodeURIComponent(d.filename)}`);
    return reply.send(d.stream);
  });

  fastify.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof ProxyError) return reply.code(err.status).send({ error: err.kind, message: err.message });
    const status = (err as any).statusCode ?? 500;
    if (status >= 500) fastify.log.error(err);
    return reply.code(status).send({ error: "error", message: status >= 500 ? "Internal error" : err.message });
  });

  // ---------- static: Scramjet/Epoxy assets + built UI ----------
  // A production build copies the engine into dist/engine with brotli/gzip twins (scripts/precompress.mjs);
  // in development it is served straight from node_modules.
  const webRoot = opts.webRoot ?? path.resolve(PUBLIC_DIR, "../../dist/web");
  const engineRoot = path.resolve(webRoot, "../engine");
  const engineDir = (pkg: string, as: string) => (existsSync(path.join(engineRoot, as)) ? path.join(engineRoot, as) : path.join(pkgDir(pkg), "dist"));
  for (const [pkg, as] of [["@mercuryworkshop/scramjet", "scramjet"], ["@mercuryworkshop/scramjet-controller", "controller"], ["@mercuryworkshop/epoxy-transport", "epoxy"]] as const) {
    await fastify.register(fastifyStatic, { root: engineDir(pkg, as), prefix: `/${as}/`, decorateReply: false, maxAge: "1d", preCompressed: true });
  }
  await fastify.register(fastifyStatic, { root: PUBLIC_DIR, prefix: "/__static/", decorateReply: false });
  if (existsSync(webRoot)) {
    await fastify.register(fastifyStatic, {
      root: webRoot, prefix: "/", wildcard: false, preCompressed: true,
      setHeaders: (reply, file) => {
        if (/\/assets\//.test(file)) reply.header("cache-control", "public, max-age=31536000, immutable");
        else reply.header("cache-control", "no-cache");
        reply.header("x-content-type-options", "nosniff");
        if (file.endsWith(".html")) { reply.header("content-security-policy", "frame-ancestors 'self'"); reply.header("referrer-policy", "strict-origin-when-cross-origin"); }
        if (file.endsWith("sw.js")) reply.header("service-worker-allowed", "/");
      },
    });
    fastify.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api/") && (req.headers.accept ?? "").includes("text/html")) {
        return (reply as any).sendFile("index.html", webRoot);
      }
      return reply.code(404).send({ error: "not_found" });
    });
  }

  // ---------- WebSocket upgrades ----------
  const rbWss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  // Long-lived sockets (WebSocket bridge, Wisp, Remote) held open at once by one client address.
  const openSockets = new Map<string, number>();
  const maxSocketsPerIp = envLimit("NEBULA_MAX_SOCKETS_PER_IP", 64);
  server.on("upgrade", (req, socket, head) => {
    const url = req.url ?? "/";
    const deny = (code: number) => { socket.write(`HTTP/1.1 ${code} Denied\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    intake(req);
    const ip = clientIp(req, config.trustProxy);
    const open = openSockets.get(ip) ?? 0;
    if (open >= maxSocketsPerIp) return deny(429);
    openSockets.set(ip, open + 1);
    socket.once("close", () => { const n = (openSockets.get(ip) ?? 1) - 1; if (n > 0) openSockets.set(ip, n); else openSockets.delete(ip); });
    if (url.startsWith("/fw/")) {
      if (!hostAllowed(req, true)) return deny(421);
      return handleWsUpgrade(core, req, socket, head);
    }
    if (!hostAllowed(req, false)) return deny(421);
    if (url.startsWith("/wisp/")) {
      if (!authOk(req)) return deny(401);
      return handleWispUpgrade(core, req, socket, head);
    }
    if (url.startsWith("/rb/ws")) {
      if (!authOk(req)) return deny(401);
      const cap = new URL(url, "http://x").searchParams.get("cap") ?? "";
      const sid = parseCookies(req.headers.cookie)[SID];
      if (!sid || !core.sessions.ownsCap(sid, cap)) return deny(403);
      if (!core.rateLimiter.take(`ip:${clientIp(req, config.trustProxy)}`, 5)) return deny(429);
      return rbWss.handleUpgrade(req, socket, head, (ws) => remote.attach(ws, cap));
    }
    deny(404);
  });

  await fastify.ready();

  return {
    fastify, server, core, remote, guard,
    async listen(port = config.port, host = config.host) {
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, host, () => resolve()); });
      return (server.address() as import("node:net").AddressInfo).port;
    },
    async close() {
      await remote.close();
      guard.close();
      server.closeAllConnections?.();
      await new Promise<void>((r) => (server.listening ? server.close(() => r()) : r()));
      await fastify.close();
      await core.close();
    },
  };
}

function isKnownAppPath(url: string) {
  return /^\/(api|assets|scramjet|controller|epoxy|wisp|rb|__static|__nx|fc|~)(\/|\?|$)/.test(url) || url === "/" || url === "/index.html" || url === "/sw.js" || url.startsWith("/favicon") || url.startsWith("/manifest") || /^\/(icon-[a-z0-9-]+|apple-touch-icon)\.png(\?|$)/.test(url);
}
