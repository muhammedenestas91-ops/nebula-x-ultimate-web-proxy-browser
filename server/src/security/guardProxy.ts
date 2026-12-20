import http, { type IncomingMessage, type ServerResponse } from "node:http";
import net from "node:net";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { pipeline, type Duplex } from "node:stream";
import type { Hypercore } from "../hypercore.js";
import { validateTargetUrl } from "./url.js";
import { classifyNetworkError } from "./errors.js";

/**
 * Local authenticated forward proxy that every remote-browser context is
 * forced through. It applies the same SSRF policy (guarded + pinned DNS,
 * port allow-list) and egress selection as Fast mode. Chromium never makes
 * its own DNS decisions for http(s) traffic.
 * Username = context key, password = per-process secret.
 */
export class GuardProxy {
  private server: http.Server;
  readonly secret = randomBytes(24).toString("base64url");
  private contexts = new Map<string, string>(); // username -> cap
  port = 0;

  constructor(private core: Hypercore) {
    this.server = http.createServer((req, res) => this.onRequest(req, res));
    this.server.on("connect", (req, socket, head) => this.onConnect(req, socket as Duplex, head));
    this.server.on("clientError", (_e, socket) => socket.destroy());
  }

  async listen(): Promise<number> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.port = (this.server.address() as net.AddressInfo).port;
    return this.port;
  }

  register(cap: string): { server: string; username: string; password: string } {
    const username = randomBytes(12).toString("base64url");
    this.contexts.set(username, cap);
    return { server: `http://127.0.0.1:${this.port}`, username, password: this.secret };
  }
  unregister(username: string) { this.contexts.delete(username); }

  private auth(req: IncomingMessage): string | null {
    const h = String(req.headers["proxy-authorization"] ?? "");
    const m = /^Basic\s+(.+)$/i.exec(h);
    if (!m) return null;
    const [user, ...rest] = Buffer.from(m[1], "base64").toString().split(":");
    const pass = Buffer.from(rest.join(":"));
    const want = Buffer.from(this.secret);
    if (pass.length !== want.length || !timingSafeEqual(pass, want)) return null;
    return this.contexts.get(user) ?? null;
  }

  private onConnect(req: IncomingMessage, client: Duplex, head: Buffer) {
    const started = Date.now();
    const cap = this.auth(req);
    if (!cap) {
      client.end("HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"nebula\"\r\n\r\n");
      return;
    }
    const [host, portStr] = splitHostPort(req.url ?? "");
    const port = Number(portStr || 443);
    let bytes = 0;
    const done = (status: number, errorKind: string | null) => {
      this.core.metrics.record({ at: Date.now(), mode: "remote", host, status, ttfb: null, total: Date.now() - started, bytes, cacheHit: false, egress: this.core.egress.assignedNodeId(cap), errorKind, classification: null });
    };
    (async () => {
      validateTargetUrl(`https://${host.includes(":") ? `[${host}]` : host}:${port}/`, { allowPrivate: this.core.config.allowPrivateTargets, allowedPorts: this.core.config.allowedPorts });
      const node = this.core.egress.pick(cap);
      const addrs = node.kind === "proxy" ? (await this.core.precheckViaProxy(host), []) : await this.core.resolver.resolve(host);
      let upstream: net.Socket;
      if (node.kind === "proxy") {
        upstream = await connectViaProxy(this.core.config.egressProxies[Number(node.id.split("-")[1]) - 1], host, port);
      } else {
        const addr = [...addrs].sort((a, b) => a.family - b.family)[0].address;
        upstream = await new Promise<net.Socket>((resolve, reject) => {
          const s = net.connect({ host: addr, port, timeout: this.core.config.upstream.connectTimeoutMs });
          s.once("connect", () => { s.setTimeout(0); resolve(s); });
          s.once("timeout", () => { s.destroy(); reject(Object.assign(new Error("connect timeout"), { code: "ETIMEDOUT" })); });
          s.once("error", reject);
        });
      }
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
      upstream.on("data", (c: Buffer) => { bytes += c.length; });
      pipeline(client, upstream, () => {});
      pipeline(upstream, client, () => done(200, null));
    })().catch((err) => {
      const e = classifyNetworkError(err);
      done(e.status, e.kind);
      try { client.end(`HTTP/1.1 ${e.status} ${e.kind}\r\nX-Nebula-Error: ${e.kind}\r\nContent-Length: 0\r\n\r\n`); } catch { /* ignore */ }
    });
  }

  private async onRequest(req: IncomingMessage, res: ServerResponse) {
    const cap = this.auth(req);
    if (!cap) {
      res.writeHead(407, { "proxy-authenticate": 'Basic realm="nebula"' });
      res.end();
      return;
    }
    const started = Date.now();
    let host = "?";
    try {
      const target = validateTargetUrl(req.url ?? "", { allowPrivate: this.core.config.allowPrivateTargets, allowedPorts: this.core.config.allowedPorts, schemes: ["http:"] });
      host = target.host;
      const node = this.core.egress.pick(cap);
      if (node.kind === "proxy") await this.core.precheckViaProxy(target.hostname);
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined || /^(proxy-|connection$|keep-alive$|host$|transfer-encoding$|te$|upgrade$)/i.test(k)) continue;
        headers[k] = Array.isArray(v) ? v.join(", ") : v;
      }
      const hasBody = !["GET", "HEAD"].includes(req.method ?? "GET");
      const up = await node.dispatcher.request({
        origin: target.origin, path: target.pathname + target.search, method: (req.method ?? "GET") as any, headers,
        body: hasBody ? req : undefined,
      });
      const ttfb = Date.now() - started;
      const out: Record<string, string | string[]> = {};
      for (const [k, v] of Object.entries(up.headers)) if (v !== undefined && !/^(connection|keep-alive|transfer-encoding)$/i.test(k)) out[k] = v as any;
      res.writeHead(up.statusCode, out);
      let bytes = 0;
      up.body.on("data", (c: Buffer) => { bytes += c.length; });
      pipeline(up.body, res, (err) => {
        this.core.metrics.record({ at: Date.now(), mode: "remote", host, status: up.statusCode, ttfb, total: Date.now() - started, bytes, cacheHit: false, egress: node.id, errorKind: err ? "upstream" : null, classification: null });
      });
    } catch (err) {
      const e = classifyNetworkError(err);
      this.core.metrics.record({ at: Date.now(), mode: "remote", host, status: e.status, ttfb: null, total: Date.now() - started, bytes: 0, cacheHit: false, egress: null, errorKind: e.kind, classification: null });
      if (!res.headersSent) { res.writeHead(e.status, { "x-nebula-error": e.kind, "content-type": "text/plain" }); res.end(`NEBULA X: ${e.message}`); }
      else res.destroy();
    }
  }

  close() { this.server.close(); }
}

function splitHostPort(s: string): [string, string] {
  if (s.startsWith("[")) {
    const i = s.indexOf("]");
    return [s.slice(1, i), s.slice(i + 2)];
  }
  const i = s.lastIndexOf(":");
  return i < 0 ? [s, ""] : [s.slice(0, i), s.slice(i + 1)];
}

/** Opens a CONNECT tunnel through an authorized upstream HTTP proxy. */
function connectViaProxy(proxyUri: string, host: string, port: number): Promise<net.Socket> {
  const p = new URL(proxyUri);
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { host: `${host}:${port}` };
    if (p.username) headers["proxy-authorization"] = `Basic ${Buffer.from(`${decodeURIComponent(p.username)}:${decodeURIComponent(p.password)}`).toString("base64")}`;
    const req = http.request({ host: p.hostname, port: Number(p.port || 80), method: "CONNECT", path: `${host}:${port}`, headers, timeout: 15_000 });
    req.once("connect", (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); reject(Object.assign(new Error(`egress proxy refused: ${res.statusCode}`), { code: "ECONNREFUSED" })); return; }
      resolve(socket);
    });
    req.once("timeout", () => { req.destroy(Object.assign(new Error("proxy connect timeout"), { code: "ETIMEDOUT" })); });
    req.once("error", reject);
    req.end();
  });
}
