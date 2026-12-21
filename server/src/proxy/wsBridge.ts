import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket as UpstreamWebSocket } from "undici";
import { WebSocketServer, type WebSocket } from "ws";
import type { Hypercore } from "../hypercore.js";
import { validateTargetUrl } from "../security/url.js";
import { classifyNetworkError } from "../security/errors.js";
import { fetchSite, sameSiteContext } from "../session/sameSite.js";
import { parseProxyPath } from "./codec.js";

const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024, perMessageDeflate: false });
const perCap = new Map<string, number>();

/**
 * /fw/<cap>?u=<ws(s) url> — bridges a browser WebSocket to an upstream one,
 * using the session's cookie jar, the guarded resolver and the session's egress node.
 */
export function handleWsUpgrade(core: Hypercore, req: IncomingMessage, socket: Duplex, head: Buffer) {
  const reject = (code: number, msg: string) => {
    socket.write(`HTTP/1.1 ${code} ${msg}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    socket.destroy();
  };
  let target: URL;
  let cap: string;
  try {
    const u = new URL(req.url ?? "/", "http://local");
    cap = u.pathname.split("/")[2] ?? "";
    const info = core.sessions.resolveCap(cap);
    if (!info) return reject(404, "Unknown Context");
    target = validateTargetUrl(u.searchParams.get("u") ?? "", { allowPrivate: core.config.allowPrivateTargets, allowedPorts: core.config.allowedPorts, schemes: ["ws:", "wss:"] });
  } catch (err) {
    return reject(400, "Bad Request");
  }
  const n = perCap.get(cap) ?? 0;
  if (n >= core.config.limits.maxWsPerSession) return reject(429, "Too Many WebSockets");
  if (!core.rateLimiter.take(`cap:${cap}`, 5)) return reject(429, "Rate Limited");

  wss.handleUpgrade(req, socket, head, async (client: WebSocket) => {
    perCap.set(cap, (perCap.get(cap) ?? 0) + 1);
    core.metrics.totals.wsOpen++;
    core.metrics.totals.wsTotal++;
    const cleanup = () => {
      const c = (perCap.get(cap) ?? 1) - 1;
      if (c <= 0) perCap.delete(cap); else perCap.set(cap, c);
      core.metrics.totals.wsOpen--;
    };
    let initiator: URL | null = null;
    try {
      const ref = req.headers.referer ? new URL(req.headers.referer) : null;
      initiator = ref ? parseProxyPath(ref.pathname + ref.search)?.target ?? null : null;
    } catch { /* ignore */ }

    const httpTarget = new URL(target.href.replace(/^ws/, "http"));
    const site = fetchSite(initiator, httpTarget);
    const jar = core.sessions.jar(cap);
    const headers: Record<string, string> = {};
    const cookie = jar.getCookieStringSync(httpTarget.href, { http: true, sameSiteContext: sameSiteContext(site, false, "GET") } as any);
    if (cookie) headers.cookie = cookie;
    headers.origin = initiator?.origin ?? httpTarget.origin;
    if (req.headers["user-agent"]) headers["user-agent"] = String(req.headers["user-agent"]);
    if (req.headers["accept-language"]) headers["accept-language"] = String(req.headers["accept-language"]);
    const protocols = String(req.headers["sec-websocket-protocol"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);

    const node = core.egress.pick(cap);
    try {
      if (node.kind === "proxy") await core.precheckViaProxy(target.hostname);
    } catch (err) {
      client.close(1008, classifyNetworkError(err).kind);
      cleanup();
      return;
    }
    let upstream: UpstreamWebSocket;
    try {
      upstream = new UpstreamWebSocket(target.href, { dispatcher: node.dispatcher, protocols, headers } as any);
    } catch (err) {
      client.close(1011, "upstream error");
      cleanup();
      return;
    }
    upstream.binaryType = "arraybuffer";
    const queue: Array<{ data: Buffer | string; binary: boolean }> = [];
    let open = false;

    upstream.onopen = () => {
      open = true;
      for (const m of queue.splice(0)) upstream.send(m.binary ? m.data : m.data.toString());
    };
    upstream.onmessage = (ev) => {
      if (client.readyState !== client.OPEN) return;
      const data = ev.data;
      if (typeof data === "string") client.send(data);
      else client.send(Buffer.from(data as ArrayBuffer), { binary: true });
    };
    upstream.onclose = (ev) => {
      const code = ev.code === 1005 || ev.code === 1006 || ev.code < 1000 ? 1000 : ev.code;
      if (client.readyState === client.OPEN || client.readyState === client.CONNECTING) client.close(code, ev.reason?.slice(0, 120));
    };
    upstream.onerror = () => {
      if (client.readyState === client.OPEN) client.close(1011, "upstream error");
    };
    let queuedBytes = 0;
    client.on("message", (data: Buffer, isBinary: boolean) => {
      if (open) upstream.send(isBinary ? data : data.toString());
      // Messages sent before the site's socket opens wait here: at most 256 of them and 4 MB in all.
      else if (queue.length < 256 && queuedBytes + data.length <= 4 * 1024 * 1024) { queuedBytes += data.length; queue.push({ data, binary: isBinary }); }
    });
    client.on("close", (code, reason) => {
      cleanup();
      try { upstream.close(code >= 3000 || code === 1000 ? code : 1000, reason.toString().slice(0, 120)); } catch { /* already closed */ }
    });
    client.on("error", () => { try { upstream.close(); } catch { /* ignore */ } });
  });
}
