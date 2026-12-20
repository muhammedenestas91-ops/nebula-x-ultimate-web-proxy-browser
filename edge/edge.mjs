// Content-origin relay for NEBULA X.
//
// Proxied pages should run on a different origin than the browser UI, so a hostile site cannot read the UI's
// storage (history, bookmarks, settings). When no second domain is available, this relay gives the content a
// hostname of its own (for example a second free Render service): it forwards every request and WebSocket,
// unchanged, to the main server and proves itself with a shared key. The main server then treats the request as
// arriving on NEBULA_CONTENT_ORIGIN (see "Content-origin relay" in server/src/app.ts).
//
// Environment:
//   NEBULA_UPSTREAM   main server, e.g. https://nebula-x.onrender.com
//   NEBULA_EDGE_KEY   same value as on the main server, at least 32 characters (keep it secret)
//   TRUST_PROXY       "true" behind a load balancer that appends the client to X-Forwarded-For (Render does)
//   PORT              listen port (default 8080)
// No dependencies: node edge/edge.mjs

import http from "node:http";
import https from "node:https";

const upstream = new URL(process.env.NEBULA_UPSTREAM ?? "");
const key = process.env.NEBULA_EDGE_KEY ?? "";
const trustProxy = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY ?? "");
if (!/^https?:$/.test(upstream.protocol)) throw new Error("NEBULA_UPSTREAM must be an http(s) URL");
if (key.length < 32) throw new Error("NEBULA_EDGE_KEY must be at least 32 characters");

const lib = upstream.protocol === "https:" ? https : http;
const agent = new lib.Agent({ keepAlive: true, maxSockets: 256, maxFreeSockets: 32, timeout: 60_000 });

const HOP = new Set(["connection", "keep-alive", "proxy-connection", "transfer-encoding", "te", "trailer", "upgrade", "host",
  "x-nebula-edge-key", "x-nebula-client-ip", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-port",
  "forwarded", "x-real-ip", "true-client-ip", "cf-connecting-ip"]);

function client(req) {
  if (trustProxy) {
    const list = String(req.headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    const last = list.at(-1);
    if (last && /^[0-9a-fA-F:.]{2,45}$/.test(last)) return last;
  }
  return req.socket.remoteAddress ?? "";
}

function forwardHeaders(req, upgrade) {
  const out = {};
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !HOP.has(k)) out[k] = v;
  out.host = upstream.host;
  out["x-nebula-edge-key"] = key;
  out["x-nebula-client-ip"] = client(req);
  if (upgrade) { out.connection = "Upgrade"; out.upgrade = req.headers.upgrade; }
  return out;
}

// Absolute redirects to the main server's own host are turned back to this host.
function fixLocation(headers, req) {
  const loc = headers.location;
  if (typeof loc !== "string" || !loc.startsWith(upstream.origin + "/")) return;
  const proto = trustProxy ? String(req.headers["x-forwarded-proto"] ?? "https").split(",")[0].trim() : "http";
  headers.location = `${proto}://${req.headers.host}${loc.slice(upstream.origin.length)}`;
}

const server = http.createServer({ keepAliveTimeout: 65_000, headersTimeout: 66_000, requestTimeout: 0 }, (req, res) => {
  if (req.url === "/__edge/health") { res.writeHead(200, { "content-type": "text/plain" }); res.end("ok"); return; }
  const up = lib.request({ protocol: upstream.protocol, hostname: upstream.hostname, port: upstream.port || undefined,
    method: req.method, path: req.url, headers: forwardHeaders(req, false), agent }, (ur) => {
    const headers = { ...ur.headers };
    for (const h of ["connection", "keep-alive", "transfer-encoding"]) delete headers[h];
    fixLocation(headers, req);
    res.writeHead(ur.statusCode ?? 502, headers);
    ur.pipe(res);
    ur.on("error", () => res.destroy());
  });
  up.setTimeout(120_000, () => up.destroy(new Error("upstream timeout")));
  up.on("error", () => {
    if (!res.headersSent) { res.writeHead(502, { "content-type": "text/plain; charset=utf-8" }); res.end("Upstream unavailable"); }
    else res.destroy();
  });
  req.on("aborted", () => up.destroy());
  req.pipe(up);
});

server.on("upgrade", (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  const up = lib.request({ protocol: upstream.protocol, hostname: upstream.hostname, port: upstream.port || undefined,
    method: req.method, path: req.url, headers: forwardHeaders(req, true) });
  up.setTimeout(30_000, () => up.destroy(new Error("upstream timeout")));
  up.on("upgrade", (ur, us, uhead) => {
    up.setTimeout(0);
    us.on("error", () => socket.destroy());
    socket.on("close", () => us.destroy());
    us.on("close", () => socket.destroy());
    let out = `HTTP/1.1 101 Switching Protocols\r\n`;
    for (let i = 0; i < ur.rawHeaders.length; i += 2) out += `${ur.rawHeaders[i]}: ${ur.rawHeaders[i + 1]}\r\n`;
    socket.write(out + "\r\n");
    if (uhead?.length) socket.write(uhead);
    if (head?.length) us.write(head);
    us.pipe(socket); socket.pipe(us);
  });
  up.on("response", (ur) => {
    socket.end(`HTTP/1.1 ${ur.statusCode ?? 502} ${ur.statusMessage ?? ""}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    ur.resume();
  });
  up.on("error", () => { if (socket.writable) socket.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n"); });
  up.end();
});

server.listen(Number(process.env.PORT ?? 8080), process.env.HOST ?? "0.0.0.0", () => {
  console.log(`edge relay on :${server.address().port} -> ${upstream.origin}`);
});
