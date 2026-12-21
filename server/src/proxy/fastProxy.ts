import { getDomain } from "tldts";
import { resourceType } from "../adblock/service.js";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Transform, pipeline, type Readable } from "node:stream";
import zlib from "node:zlib";
import type { Dispatcher } from "undici";
import type { Hypercore } from "../hypercore.js";
import { ProxyError, classifyNetworkError } from "../security/errors.js";
import { validateTargetUrl } from "../security/url.js";
import { backoffDelay } from "../net/circuit.js";
import { isCacheableResponse, freshnessMs, type CacheEntry } from "../net/cache.js";
import { fetchSite, sameSiteContext } from "../session/sameSite.js";
import { encodeProxyUrl, parseProxyPath, proxyPrefix, rewriteUrl, FP } from "./codec.js";
import { createHtmlRewriter } from "./rewriteHtml.js";
import { rewriteCss } from "./rewriteCss.js";
import { classifyResponse, type Classification } from "./classify.js";
import { errorPage, pageLang } from "./errorPage.js";
import { getSessionLang } from "../session/lang.js";
import { clientIp } from "../net/clientIp.js";

/** Request headers never forwarded upstream (hop-by-hop, managed, or identifying). */
const DROP_REQ = new Set([
  "host", "connection", "keep-alive", "proxy-connection", "proxy-authorization", "te", "trailer", "transfer-encoding",
  "upgrade", "cookie", "origin", "referer", "accept-encoding", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto",
  "x-forwarded-port", "x-real-ip", "forwarded", "via", "cf-connecting-ip", "true-client-ip", "sec-fetch-site",
  "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-user", "service-worker", "x-nebula-dest", "priority", "content-length",
]);

/** Response headers never passed back to the browser. */
const DROP_RES = new Set([
  "connection", "keep-alive", "transfer-encoding", "set-cookie", "content-security-policy", "content-security-policy-report-only",
  "x-frame-options", "strict-transport-security", "cross-origin-opener-policy", "cross-origin-embedder-policy",
  "cross-origin-resource-policy", "alt-svc", "report-to", "nel", "reporting-endpoints", "referrer-policy", "public-key-pins",
  "expect-ct", "clear-site-data", "permissions-policy", "origin-agent-cluster", "service-worker-allowed", "proxy-authenticate",
]);

const RUNTIME_PATH = "/__nx/runtime.js";
/** 1×1 transparent GIF: what a blocked image gets, so pages show no broken-image icon. */
const BLANK_GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

const isHtml = (ct: string) => /^\s*(text\/html|application\/xhtml\+xml)/i.test(ct);
const isCss = (ct: string) => /^\s*text\/css/i.test(ct);

function charsetOf(ct: string): string {
  const m = /charset\s*=\s*["']?([\w.:-]+)/i.exec(ct);
  return (m?.[1] ?? "utf-8").toLowerCase();
}

function decoderFor(encoding: string | undefined): Transform | null {
  switch ((encoding ?? "").toLowerCase().trim()) {
    case "gzip": case "x-gzip": return zlib.createGunzip();
    case "deflate": return zlib.createInflate();
    case "br": return zlib.createBrotliDecompress();
    case "": case "identity": return null;
    default: throw new ProxyError("upstream", `Unsupported content-encoding ${encoding}`);
  }
}

/** Streaming bytes -> string decoder that respects the document charset. */
function textDecoderStream(charset: string): Transform {
  let dec: InstanceType<typeof TextDecoder>;
  try { dec = new TextDecoder(charset); } catch { dec = new TextDecoder("utf-8"); }
  return new Transform({
    readableObjectMode: true, // emit JS strings: the HTML rewriter only accepts string chunks
    transform(chunk: Buffer, _e, cb) { const s = dec.decode(chunk, { stream: true }); cb(null, s.length ? s : undefined); },
    flush(cb) { const s = dec.decode(); cb(null, s.length ? s : undefined); },
  });
}

/** Drop an upstream body without leaking an unhandled AbortError. */
function discard(body: Readable) {
  body.on("error", () => {});
  body.destroy();
}

function headerStr(h: string | string[] | undefined): string {
  return Array.isArray(h) ? h.join(", ") : (h ?? "");
}



/** The page (target URL) that initiated this request, taken from our own Referer. */
function initiatorOf(req: IncomingMessage): URL | null {
  const ref = req.headers.referer;
  if (!ref) return null;
  try {
    const r = new URL(ref);
    const parsed = parseProxyPath(r.pathname + r.search);
    return parsed?.target ?? null;
  } catch { return null; }
}

function runtimeInject(core: Hypercore, cap: string, sid: string, target: URL, cookies: string, cls: Classification): string {
  const cfg = {
    prefix: proxyPrefix(cap),
    url: target.href,
    cookies,
    cls,
    cookieEndpoint: `/fc/${cap}`,
    wsEndpoint: `/fw/${cap}`,
    v: core.runtimeVersion,
    lang: getSessionLang(sid) ?? null,
  };
  const json = JSON.stringify(cfg).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `<script data-nx>self.__NX__=${json}</script><script data-nx src="${RUNTIME_PATH}?v=${core.runtimeVersion}"></script>${core.adblock.injectFor(sid, target.hostname)}`;
}

function downloadStub(url: string, filename: string, size: string | null): string {
  const payload = JSON.stringify({ __nx: "download", url, filename, size }).replace(/</g, "\\u003c");
  return `<!doctype html><meta charset="utf-8"><title>Download</title><body style="background:#050509;color:#cbd5e1;font:14px system-ui;display:grid;place-items:center;height:100vh;margin:0">
<div>Download handed to NEBULA X download manager: <b>${filename.replace(/[<>&"]/g, "")}</b></div>
<script>try{parent.postMessage(${payload},"*")}catch(e){}</script></body>`;
}

export function filenameFrom(disposition: string, url: URL): string {
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/i.exec(disposition);
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, "")); } catch { /* ignore */ } }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(disposition);
  if (plain) return plain[1].trim();
  const last = url.pathname.split("/").filter(Boolean).pop();
  return last ? decodeURIComponent(last) : "download";
}

export type FastMode = "proxy" | "download";

export async function handleFastProxy(core: Hypercore, req: IncomingMessage, res: ServerResponse, mode: FastMode = "proxy") {
  const started = Date.now();
  const path = req.url ?? "/";
  const isDownload = mode === "download";
  const parsed = parseProxyPath(isDownload ? path.replace(/^\/fd\//, FP) : path);
  const method = (req.method ?? "GET").toUpperCase();
  const dest = String(req.headers["sec-fetch-dest"] ?? "");
  const isNavigation = !isDownload && (dest === "document" || dest === "iframe" || dest === "frame" || req.headers["sec-fetch-mode"] === "navigate");
  let target: URL | null = parsed?.target ?? null;
  let egressId: string | null = null;
  let ttfb: number | null = null;
  let bytes = 0;
  let cacheHit = false;
  let classification: Classification | null = null;

  const finishMetric = (status: number, errorKind: string | null) => {
    core.metrics.record({
      at: Date.now(), mode: "fast", host: target?.host ?? "?", status, ttfb, total: Date.now() - started,
      bytes, cacheHit, egress: egressId, errorKind, classification,
    });
  };

  // Language of NEBULA X's own pages in the tab: on a separate content origin the UI's language cookie is not
  // sent, so the language the UI reported for this session is used.
  const langFor = (c: string | undefined) => { const i = c ? core.sessions.resolveCap(c) : null; return i ? getSessionLang(i.sid) : undefined; };
  const fail = (err: unknown) => {
    const e = classifyNetworkError(err);
    finishMetric(e.status, e.kind);
    if (res.headersSent) { res.destroy(); return; }
    const headers: Record<string, string> = { "x-nebula-error": e.kind, "cache-control": "no-store" };
    if (isDownload && core.config.contentOrigin) { headers["access-control-allow-origin"] = "*"; headers["access-control-expose-headers"] = "x-nebula-error"; }
    if (isNavigation) {
      res.writeHead(e.status, { ...headers, "content-type": "text/html; charset=utf-8" });
      res.end(errorPage(e.kind, e.message, target?.href ?? null, pageLang(req.headers, langFor(parsed?.cap))));
    } else {
      res.writeHead(e.status, { ...headers, "content-type": "text/plain; charset=utf-8" });
      res.end(`NEBULA X: ${e.kind}: ${e.message}`);
    }
  };

  const info = parsed ? core.sessions.resolveCap(parsed.cap) : null;
  if (!parsed) return fail(new ProxyError("invalid_url", "Not a proxy address", 404));
  // Unknown capability: usually the server restarted (a free host sleeping) and lost its sessions. The tab
  // reports it and NEBULA X reopens the page with a fresh context (FastView).
  if (!info) return fail(new ProxyError("context_expired", "This tab's browsing context expired (the server restarted). NEBULA X reopens the page.", 404));
  if (!target) return fail(new ProxyError("invalid_url", "Malformed proxy URL", 400));
  const cap = info.cap;

  if (!core.rateLimiter.take(`cap:${cap}`) || !core.rateLimiter.take(`ip:${clientIp(req, core.config.trustProxy)}`)) {
    return fail(new ProxyError("rate_limited", "Rate limit exceeded", 429));
  }

  let release: (() => void) | null = null;
  // The concurrency permit is released in `finally`, unless a streaming pipeline
  // took ownership of it (then `done` releases it when the stream ends).
  let handedOff = false;
  /** Set while this request leads a de-duplicated fetch: it must always be settled, also when an error is thrown. */
  let inflightDone: ((e: CacheEntry | null) => void) | null = null;
  try {
    target = validateTargetUrl(target, { allowPrivate: core.config.allowPrivateTargets, allowedPorts: core.config.allowedPorts });
    // Built-in ad and tracker blocker (AdGuard filter lists): answered here, before anything is sent upstream.
    const abType = resourceType(dest, isNavigation);
    const abPage = isNavigation && abType === "document" ? target.hostname : (initiatorOf(req)?.hostname ?? null);
    const blocked = core.adblock.check(info.sid, target, abType, abPage);
    if (blocked) {
      const h: Record<string, string> = { "x-nebula-blocked": "adblock", "cache-control": "no-store" };
      if (abType === "subdocument") { res.writeHead(200, { ...h, "content-type": "text/html; charset=utf-8" }); res.end("<!doctype html><title></title>"); }
      else if (abType === "image") { res.writeHead(200, { ...h, "content-type": "image/gif" }); res.end(BLANK_GIF); }
      else if (blocked.redirect) { res.writeHead(200, { ...h, "content-type": "text/javascript; charset=utf-8" }); res.end("/* blocked by NEBULA X */"); }
      else { res.writeHead(403, { ...h, "content-type": "text/plain; charset=utf-8" }); res.end(); }
      return;
    }
    const originKey = target.origin;
    if (!core.circuit.allow(originKey)) {
      throw new ProxyError("circuit_open", `Paused for ${Math.ceil(core.circuit.retryAfterMs(originKey) / 1000)}s after repeated failures`, 503);
    }

    release = await core.semaphore.acquire(cap).catch(() => { throw new ProxyError("rate_limited", "Too many concurrent requests for this session", 503); });

    // ---------- build upstream request ----------
    const initiator = initiatorOf(req);
    const site = fetchSite(isNavigation && !initiator ? null : initiator, target);
    const ssc = sameSiteContext(site, isNavigation, method);
    const jar = core.sessions.jar(cap);
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v === undefined || DROP_REQ.has(k) || k.startsWith("x-nebula") || k.startsWith("proxy-")) continue;
      headers[k] = headerStr(v);
    }
    headers["accept-encoding"] = "gzip, deflate, br";
    const cookie = jar.getCookieStringSync(target.href, { http: true, sameSiteContext: ssc } as any);
    if (cookie) headers["cookie"] = cookie;
    if (initiator) {
      headers["referer"] = initiator.href.split("#")[0];
      if (req.headers.origin) headers["origin"] = req.headers.origin === "null" ? "null" : initiator.origin;
    } else if (req.headers.origin === "null") headers["origin"] = "null";
    if (dest) {
      headers["sec-fetch-dest"] = isNavigation ? "document" : dest;
      headers["sec-fetch-mode"] = isNavigation ? "navigate" : String(req.headers["sec-fetch-mode"] ?? "no-cors");
      headers["sec-fetch-site"] = site;
      if (req.headers["sec-fetch-user"]) headers["sec-fetch-user"] = String(req.headers["sec-fetch-user"]);
    }

    // ---------- shared cache / request de-duplication ----------
    const staticDest = ["script", "style", "image", "font"].includes(dest);
    const acceptsEnc = String(req.headers["accept-encoding"] ?? "");
    const encClass = /br/.test(acceptsEnc) ? "br" : /gzip/.test(acceptsEnc) ? "gzip" : "id";
    // Only requests without the session's cookies use the shared cache: a response to a request that carried
    // cookies may be personal and is never stored for, or served to, other sessions. Origin is part of the key
    // because responses may vary by it (CORS headers).
    const cacheKey = method === "GET" && staticDest && !cookie && !req.headers.range && !req.headers.authorization && !isDownload
      ? `${target.href}|${encClass}|${headerStr(req.headers.origin ?? "")}` : null;
    if (cacheKey) {
      let entry = core.cache.get(cacheKey);
      if (!entry) {
        const flight = core.cache.beginInflight(cacheKey);
        if (!flight.leader) entry = await flight.wait!;
        else inflightDone = flight.done!;
      }
      if (entry) {
        core.cache.hits++;
        cacheHit = true;
        ttfb = 0;
        bytes = entry.body.length;
        res.writeHead(entry.status, { ...entry.headers, "x-nebula-cache": "HIT", "age": String(Math.floor((Date.now() - entry.storedAt) / 1000)) });
        res.end(method === "HEAD" ? undefined : entry.body);
        finishMetric(entry.status, null);
        return;
      }
      core.cache.misses++;
    }

    // ---------- dispatch with bounded retries (idempotent requests only) ----------
    const hasBody = !(method === "GET" || method === "HEAD");
    const idempotent = method === "GET" || method === "HEAD" || method === "OPTIONS";
    let upstream: Dispatcher.ResponseData | null = null;
    let lastErr: unknown = null;
    const attempts = idempotent ? core.config.upstream.maxRetries + 1 : 1;
    for (let attempt = 0; attempt < attempts && !upstream; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, backoffDelay(attempt, 150, 1500)));
      if (req.destroyed) throw new ProxyError("upstream", "Client went away");
      const node = core.egress.pick(cap);
      egressId = node.id;
      if (node.kind === "proxy") await core.precheckViaProxy(target.hostname); // SSRF check (proxy resolves remotely)
      const t0 = Date.now();
      try {
        let body: Readable | undefined;
        if (hasBody) {
          let seen = 0;
          const max = core.config.limits.maxRequestBodyBytes;
          body = req.pipe(new Transform({
            transform(chunk: Buffer, _e, cb) {
              seen += chunk.length;
              if (seen > max) cb(new ProxyError("too_large", "Request body too large", 413)); else cb(null, chunk);
            },
          }));
          if (req.headers["content-length"]) headers["content-length"] = String(req.headers["content-length"]);
        }
        upstream = await node.dispatcher.request({
          origin: target.origin,
          path: target.pathname + target.search,
          method: method as Dispatcher.HttpMethod,
          headers,
          body,
          headersTimeout: core.config.upstream.headersTimeoutMs,
          bodyTimeout: core.config.upstream.bodyTimeoutMs,
        });
        ttfb = Date.now() - t0;
        core.egress.record(node, { at: Date.now(), ttfb, total: ttfb, bytes: 0, ok: true, timeout: false }, false);
      } catch (err) {
        lastErr = err;
        const pe = classifyNetworkError(err);
        if (pe.kind === "blocked_target" || pe.kind === "invalid_url" || pe.kind === "too_large") throw pe;
        core.egress.record(node, { at: Date.now(), ttfb: Date.now() - t0, total: Date.now() - t0, bytes: 0, ok: false, timeout: pe.kind === "timeout" }, true);
        if (pe.kind === "dns" || pe.kind === "tls") break; // retrying will not help
      }
    }
    if (!upstream) {
      inflightDone?.(null);
      const pe = classifyNetworkError(lastErr);
      if (pe.kind !== "dns") core.circuit.failure(target.origin);
      throw pe;
    }
    core.circuit.success(target.origin);

    // ---------- process response ----------
    const status = upstream.statusCode;
    const uh = upstream.headers as Record<string, string | string[] | undefined>;
    const setCookies = uh["set-cookie"];
    if (setCookies) {
      for (const sc of Array.isArray(setCookies) ? setCookies : [setCookies]) {
        try { jar.setCookieSync(sc, target.href, { http: true, ignoreError: true, sameSiteContext: ssc } as any); } catch { /* invalid cookie */ }
      }
      core.sessions.markDirty(cap);
    }
    const location = typeof uh["location"] === "string" ? uh["location"] : null;
    classification = classifyResponse(status, target, uh, location);

    const ct = headerStr(uh["content-type"]);
    const out: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(uh)) {
      if (v === undefined || DROP_RES.has(k)) continue;
      out[k] = v as string | string[];
    }
    if (location) {
      try { out["location"] = encodeProxyUrl(proxyPrefix(cap), new URL(location, target)); } catch { delete out["location"]; }
    }
    for (const h of ["link", "refresh"]) {
      const v = typeof uh[h] === "string" ? (uh[h] as string) : null;
      if (!v) continue;
      if (h === "refresh") out[h] = v.replace(/(url\s*=\s*)(\S+)/i, (_m, p: string, u: string) => p + rewriteUrl(u, target!, proxyPrefix(cap)));
      else out[h] = v.replace(/<([^>]+)>/g, (_m, u: string) => `<${rewriteUrl(u, target!, proxyPrefix(cap))}>`);
    }
    out["referrer-policy"] = "same-origin";
    out["x-nebula-class"] = classification;
    out["x-nebula-egress"] = egressId ?? "direct";
    if (isNavigation) out["x-nebula-final-url"] = target.href;

    const disposition = headerStr(uh["content-disposition"]);
    const noBody = method === "HEAD" || status === 204 || status === 304 || (status >= 100 && status < 200);

    if (isDownload) {
      const fname = filenameFrom(disposition, target);
      out["content-disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`;
      out["cache-control"] = "no-store";
      out["access-control-expose-headers"] = "content-length, content-disposition, content-type, x-nebula-class";
      // The download manager (UI origin) reads this from the content origin. No credentials are involved:
      // the capability in the path is what authorizes the request, as for any proxied request.
      if (core.config.contentOrigin) out["access-control-allow-origin"] = "*";
    } else if (isNavigation && method === "GET" && status === 200 && /^\s*attachment/i.test(disposition)) {
      // Hand off to the download manager instead of a silent native download.
      discard(upstream.body);
      const fname = filenameFrom(disposition, target);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      res.end(downloadStub(target.href, fname, headerStr(uh["content-length"]) || null));
      finishMetric(200, null);
      return;
    }

    if (noBody) {
      discard(upstream.body);
      res.writeHead(status, out);
      res.end();
      inflightDone?.(null);
      finishMetric(status, null);
      return;
    }

    const encoding = headerStr(uh["content-encoding"]);
    const rewriteHtml = !isDownload && isHtml(ct);
    const rewriteStyles = !isDownload && isCss(ct);
    const countBytes = new Transform({ transform(c: Buffer, _e, cb) { bytes += c.length; cb(null, c); } });

    const done = (err?: Error | null) => {
      release?.();
      release = null;
      if (err) {
        inflightDone?.(null);
        if (!res.headersSent) fail(err);
        else { res.destroy(); finishMetric(status, "upstream"); }
        return;
      }
      finishMetric(status, null);
    };

    if (rewriteHtml) {
      const decoder = decoderFor(encoding);
      delete out["content-length"]; delete out["content-encoding"]; delete out["etag"]; delete out["last-modified"];
      out["content-type"] = ct.replace(/;\s*charset=[^;]*/i, "") + "; charset=utf-8";
      out["cache-control"] = "private, no-cache";
      const cookiesForJs = jar.getCookieStringSync(target.href, { http: false } as any);
      const rewriter = createHtmlRewriter({ url: target, prefix: proxyPrefix(cap), inject: runtimeInject(core, cap, info.sid, target, cookiesForJs, classification) });
      res.writeHead(status, out);
      const stages: any[] = [upstream.body];
      if (decoder) stages.push(decoder);
      stages.push(textDecoderStream(charsetOf(ct)), rewriter, countBytes, res);
      handedOff = true; (pipeline as any)(...stages, done);
      inflightDone?.(null);
      return;
    }

    if (rewriteStyles) {
      const decoder = decoderFor(encoding);
      const chunks: Buffer[] = [];
      let size = 0;
      const src: Readable = decoder ? upstream.body.pipe(decoder) : upstream.body;
      let overflow = false;
      try {
        for await (const c of src.iterator({ destroyOnReturn: false })) {
          size += (c as Buffer).length;
          if (size > core.config.limits.maxCssRewriteBytes) { overflow = true; chunks.push(c as Buffer); break; }
          chunks.push(c as Buffer);
        }
      } catch (err) { return done(err as Error); }
      delete out["content-length"]; delete out["content-encoding"];
      if (overflow) {
        // Too large to rewrite in memory: stream the rest unmodified.
        res.writeHead(status, out);
        for (const c of chunks) res.write(c);
        bytes += size;
        handedOff = true; (pipeline as any)(src, countBytes, res, done);
        inflightDone?.(null);
        return;
      }
      const css = rewriteCss(new TextDecoder(charsetOf(ct)).decode(Buffer.concat(chunks)), target, proxyPrefix(cap));
      const body = Buffer.from(css, "utf8");
      out["content-type"] = "text/css; charset=utf-8";
      out["content-length"] = String(body.length);
      bytes = body.length;
      if (cacheKey && isCacheableResponse(method, status, uh, false)) {
        const entry: CacheEntry = { status, headers: sanitizeForCache(out), body, storedAt: Date.now(), expiresAt: Date.now() + freshnessMs(uh) };
        core.cache.set(cacheKey, entry);
        inflightDone?.(entry);
      } else inflightDone?.(null);
      res.writeHead(status, { ...out, "x-nebula-cache": "MISS" });
      res.end(body);
      return done();
    }

    // Pass-through (images, scripts, media, downloads...): stream with backpressure,
    // keep upstream compression as-is (no wasted CPU on re-encoding).
    const cacheable = cacheKey !== null && isCacheableResponse(method, status, uh, false)
      && (encClass === "br" || !/br/i.test(encoding)) && (encClass !== "id" || !encoding);
    const declared = Number(headerStr(uh["content-length"]) || "0");
    if (cacheable && declared <= core.cache.maxEntryBytes) {
      const buf: Buffer[] = [];
      let tooBig = false;
      let size = 0;
      const tee = new Transform({
        transform(c: Buffer, _e, cb) {
          if (!tooBig) { size += c.length; if (size > core.cache.maxEntryBytes) { tooBig = true; buf.length = 0; } else buf.push(c); }
          cb(null, c);
        },
        flush(cb) {
          if (!tooBig) {
            const entry: CacheEntry = { status, headers: sanitizeForCache(out), body: Buffer.concat(buf), storedAt: Date.now(), expiresAt: Date.now() + freshnessMs(uh) };
            core.cache.set(cacheKey!, entry);
            inflightDone?.(entry);
          } else inflightDone?.(null);
          cb();
        },
      });
      res.writeHead(status, { ...out, "x-nebula-cache": "MISS" });
      handedOff = true; (pipeline as any)(upstream.body, tee, countBytes, res, (err: Error | null) => { if (err) inflightDone?.(null); done(err); });
      return;
    }
    inflightDone?.(null);
    res.writeHead(status, out);
    handedOff = true; (pipeline as any)(upstream.body, countBytes, res, done);
  } catch (err) {
    inflightDone?.(null);
    fail(err);
  } finally {
    if (!handedOff) { release?.(); release = null; }
  }
}

function sanitizeForCache(h: Record<string, string | string[]>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    if (k === "set-cookie" || k.startsWith("x-nebula")) continue;
    out[k] = Array.isArray(v) ? v.join(", ") : v;
  }
  return out;
}

/** document.cookie writes from the runtime shim (JS-visible cookies only). */
export async function handleCookieWrite(core: Hypercore, cap: string, body: { url?: string; cookie?: string }, req: IncomingMessage) {
  if (!core.sessions.resolveCap(cap)) throw new ProxyError("invalid_url", "Unknown context", 404);
  if (typeof body.url !== "string" || typeof body.cookie !== "string" || body.cookie.length > 8192) throw new ProxyError("invalid_url", "Bad cookie request", 400);
  const url = validateTargetUrl(body.url, { allowPrivate: core.config.allowPrivateTargets, allowedPorts: core.config.allowedPorts });
  // A page may only set cookies of its own site (as document.cookie in a browser): the page is the one the
  // request comes from, not the one named in the body.
  const from = initiatorOf(req);
  if (!from || (getDomain(from.hostname) ?? from.hostname) !== (getDomain(url.hostname) ?? url.hostname)) {
    throw new ProxyError("blocked_target", "Cookies can only be set for the page's own site", 403);
  }
  const jar = core.sessions.jar(cap);
  try { jar.setCookieSync(body.cookie, url.href, { http: false, ignoreError: true } as any); } catch { /* ignore invalid */ }
  core.sessions.markDirty(cap);
  return { cookies: jar.getCookieStringSync(url.href, { http: false } as any) };
}
