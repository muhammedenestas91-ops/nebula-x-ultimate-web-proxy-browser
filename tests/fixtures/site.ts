/**
 * Local target site used by integration, e2e and performance tests.
 * Covers: relative/absolute/root-relative URLs, CSS url(), JS fetch/XHR,
 * WebSockets, cookies, redirects, compression, charsets, downloads,
 * POST forms, 429/challenge pages and a pushState SPA.
 */
import http from "node:http";
import zlib from "node:zlib";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";

export interface FixtureSite { url: string; port: number; close(): Promise<void>; hits: Map<string, number> }

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

export async function startFixtureSite(port = 0): Promise<FixtureSite> {
  const hits = new Map<string, number>();
  let origin = "";
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    hits.set(u.pathname, (hits.get(u.pathname) ?? 0) + 1);
    const cookies = req.headers.cookie ?? "";
    const html = (body: string, extraHeaders: Record<string, string> = {}) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...extraHeaders });
      res.end(body);
    };
    switch (u.pathname) {
      case "/":
        return html(`<!doctype html><html><head><title>Fixture Home</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'">
<link rel="stylesheet" href="/style.css" integrity="sha384-bogus">
<link rel="icon" href="/favicon.png">
</head><body>
<h1 id="h">Hello Fixture</h1>
<a id="rel" href="page2.html">Relative</a>
<a id="abs" href="${origin}/page2.html">Absolute</a>
<a id="blank" href="/page2.html" target="_blank">New tab</a>
<a id="top" href="/page2.html" target="_top">Top</a>
<img id="img" src="/img.png" srcset="/img.png 1x, /img.png?2 2x">
<div id="bg" style="background:url('/img.png?bg')">bg</div>
<form id="f" method="post" action="/submit"><input name="q" value="nebula"><button id="sub">Send</button></form>
<div id="fetch">pending</div><div id="xhr">pending</div><div id="ws">pending</div><div id="jscookie">pending</div>
<script>
fetch('/api/data').then(r=>r.json()).then(d=>{document.getElementById('fetch').textContent='fetch:'+d.ok});
var x=new XMLHttpRequest();x.open('GET','${origin}/api/data');x.onload=function(){document.getElementById('xhr').textContent='xhr:'+JSON.parse(x.responseText).ok};x.send();
var ws=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+'${origin.replace(/^https?:\/\//, "")}/echo');
ws.onopen=function(){ws.send('ping')};ws.onmessage=function(e){document.getElementById('ws').textContent='ws:'+e.data};
document.cookie='jsc=fromjs; path=/';
document.getElementById('jscookie').textContent='jscookie:'+(document.cookie.indexOf('jsc=fromjs')>=0);
</script></body></html>`, { "content-security-policy": "default-src 'none'", "x-frame-options": "DENY", "set-cookie": "srv=1; Path=/; HttpOnly" });
      case "/page2.html":
        return html(`<!doctype html><title>Page Two</title><p id="p2">second page</p><p id="cookie">${cookies.replace(/</g, "")}</p>`);
      case "/style.css": {
        res.writeHead(200, { "content-type": "text/css", "cache-control": "public, max-age=600" });
        return res.end(`@import "/extra.css"; body{background:url(/img.png) no-repeat} #h{color:rgb(1, 2, 3)}`);
      }
      case "/extra.css":
        res.writeHead(200, { "content-type": "text/css", "cache-control": "public, max-age=600" });
        return res.end(`p{margin:0}`);
      case "/img.png": case "/favicon.png":
        res.writeHead(200, { "content-type": "image/png", "cache-control": "public, max-age=3600", "content-length": PNG.length });
        return res.end(PNG);
      case "/static.js": {
        const body = Buffer.from("/*" + "x".repeat(20_000) + "*/ window.STATIC_OK=1;");
        const gz = zlib.gzipSync(body);
        res.writeHead(200, { "content-type": "application/javascript", "content-encoding": "gzip", "cache-control": "public, max-age=600", "content-length": gz.length });
        return res.end(gz);
      }
      case "/article.html":
        return html(`<!doctype html><html><head><title>Harbour story</title></head><body>
<nav><a href="/">Home</a> <a href="/page2.html">Other</a></nav>
<article><h1>The Harbour at Dawn</h1>
<p>The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. </p>
<p>The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. </p>
<p>The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. </p>
<p>The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. </p>
<p>The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. The quiet harbour town woke slowly, its fishing boats rocking against the stone quay while gulls argued over the morning catch. </p>
</article><footer>Footer links</footer></body></html>`);
      case "/audio.html":
        return html(`<!doctype html><title>Sound</title><button id="play">Play</button><audio id="a" loop></audio>
<script>
// one second of a quiet 440 Hz tone, built here so the fixture needs no media file
const rate = 8000, n = rate, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / rate * 2 * Math.PI * 440) * 800, true);
const a = document.getElementById("a");
a.src = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
document.getElementById("play").onclick = () => a.play();
</script>`);
      case "/compat-ad.html": // "localhost" is on the test filter list; 127.0.0.1 is not
        return html(`<!doctype html><title>Compat ads</title><h1 id="h">Compat ads</h1>
<img id="ok" src="/img.png"><img id="ad" src="${origin.replace("127.0.0.1", "localhost")}/img.png">`);
      case "/video.html":
        return html(`<!doctype html><title>Video</title><div style="position:relative;width:480px;height:270px">
<video id="v" width="480" height="270" style="background:#000"></video>
<div id="overlay" style="position:absolute;inset:0"></div></div>`);
      case "/ads.html":
        return html(`<!doctype html><html><head><title>Ad page</title></head><body>
<h1 id="ads-title">Ad page</h1>
<div class="nx-test-ad" id="ad1">AD BANNER</div>
<div class="nx-site-ad" id="ad2">SITE AD</div>
<p id="content">Real content</p>
<script src="/nx-test-ad.js"></script>
<img id="trk" src="/nx-tracker.gif">
<script>document.getElementById("content").dataset.adran = String(!!window.NX_AD_RAN);</script>
</body></html>`);
      case "/nx-test-ad.js":
        res.writeHead(200, { "content-type": "application/javascript" });
        return res.end("window.NX_AD_RAN = true;");
      case "/nx-tracker.gif": // 7 px wide, so a test can tell it from the blocker's 1 px blank
        res.writeHead(200, { "content-type": "image/svg+xml" });
        return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"/>');
      case "/api/data":
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
        return res.end(JSON.stringify({ ok: true, cookie: cookies }));
      case "/set-cookie":
        res.writeHead(302, { location: "/show-cookie", "set-cookie": ["a=1; Path=/", "lax=2; Path=/; SameSite=Lax", "strict=3; Path=/; SameSite=Strict"] });
        return res.end();
      case "/show-cookie":
        res.writeHead(200, { "content-type": "text/plain" });
        return res.end(`cookies:${cookies}`);
      case "/redirect":
        res.writeHead(301, { location: `${origin}/page2.html` });
        return res.end();
      case "/gzip": {
        const body = zlib.gzipSync(`<!doctype html><title>Gz</title><a href="/page2.html" id="gz">gz link</a>`);
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
        return res.end(body);
      }
      case "/br": {
        const body = zlib.brotliCompressSync(`<!doctype html><title>Br</title><a href="/page2.html" id="br">br link</a>`);
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "br" });
        return res.end(body);
      }
      case "/latin5": {
        // "Güneş Işık" in windows-1254
        const body = Buffer.concat([Buffer.from("<!doctype html><title>T</title><p id='tr'>"), Buffer.from([0x47, 0xfc, 0x6e, 0x65, 0xfe, 0x20, 0x49, 0xfe, 0xfd, 0x6b]), Buffer.from("</p>")]);
        res.writeHead(200, { "content-type": "text/html; charset=windows-1254" });
        return res.end(body);
      }
      case "/submit": {
        let body = "";
        for await (const c of req) body += c;
        return html(`<!doctype html><title>Submitted</title><p id="posted">${req.method}:${body.replace(/</g, "")}</p>`);
      }
      case "/download": {
        const size = Number(u.searchParams.get("size") ?? 1024 * 1024);
        res.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": 'attachment; filename="nebula-test.bin"', "content-length": size });
        const chunk = Buffer.alloc(64 * 1024, 7);
        let sent = 0;
        const pump = () => {
          while (sent < size) {
            const n = Math.min(chunk.length, size - sent);
            sent += n;
            if (!res.write(n === chunk.length ? chunk : chunk.subarray(0, n))) { res.once("drain", pump); return; }
          }
          res.end();
        };
        return pump();
      }
      case "/slow":
        await new Promise((r) => setTimeout(r, Number(u.searchParams.get("ms") ?? 500)));
        return html(`<!doctype html><title>Slow</title><p id="slow">slow ok</p>`);
      case "/ratelimited":
        res.writeHead(429, { "content-type": "text/html", "retry-after": "30" });
        return res.end("<!doctype html><title>Too Many</title>slow down");
      case "/challenge":
        return html(`<!doctype html><title>Verify</title><form id="captcha-form"><div class="g-recaptcha" data-sitekey="x"></div></form>`);
      case "/sorry-redirect":
        res.writeHead(302, { location: "/sorry/index?continue=x" });
        return res.end();
      case "/sorry/index":
        res.writeHead(429, { "content-type": "text/html" });
        return res.end("<!doctype html><title>Sorry</title><div id='captcha-form'>unusual traffic from your computer network</div>");
      case "/escape":
        // Navigates the frame to a root-relative address the proxy never saw, with no Referer.
        return html(`<!doctype html><meta name="referrer" content="no-referrer"><title>Escape</title><script>setTimeout(() => { location.href = "/landing?via=escape"; }, 50);</script>`);
      case "/escape-root":
        return html(`<!doctype html><title>Escape root</title><script>setTimeout(() => { location.href = "/"; }, 50);</script>`);
      case "/landing":
        return html(`<!doctype html><title>Landing</title><h1 id="landing">landed</h1>`);
      case "/spa":
        return html(`<!doctype html><title>SPA</title><div id="root">spa</div><script>
history.pushState({}, '', '/spa/route-2'); document.getElementById('root').textContent='route:'+location.pathname.split('/').pop();</script>`);
      case "/bench":
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": 2048 });
        return res.end(`<!doctype html><title>bench</title>${"<p>benchmark payload</p>".repeat(80)}`.padEnd(2048, " "));
      case "/bench.bin":
        res.writeHead(200, { "content-type": "application/octet-stream", "content-length": 16384 });
        return res.end(Buffer.alloc(16384, 1));
      default:
        res.writeHead(404, { "content-type": "text/plain" });
        return res.end("not found");
    }
  });
  const wss = new WebSocketServer({ server, path: "/echo" });
  wss.on("connection", (ws) => ws.on("message", (m) => ws.send(`echo:${m}`)));
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const p = (server.address() as AddressInfo).port;
  origin = `http://127.0.0.1:${p}`;
  return {
    url: origin, port: p, hits,
    close: () => new Promise<void>((r) => { wss.close(); server.closeAllConnections(); server.close(() => r()); }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const s = await startFixtureSite(Number(process.env.FIXTURE_PORT ?? 4555));
  console.log(`fixture site on ${s.url}`);
}
