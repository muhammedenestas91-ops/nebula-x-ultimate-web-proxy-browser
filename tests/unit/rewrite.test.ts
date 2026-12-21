import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { encodeProxyUrl, decodeProxyRest, parseProxyPath, rewriteUrl, rewriteSrcset } from "../../server/src/proxy/codec.ts";
import { rewriteCss } from "../../server/src/proxy/rewriteCss.ts";
import { createHtmlRewriter, rewriteImportMap } from "../../server/src/proxy/rewriteHtml.ts";
import { classifyResponse, sniffChallenge } from "../../server/src/proxy/classify.ts";

const P = "/fp/capcapcapcapcapcap12/";
const base = new URL("https://site.example/dir/page.html?x=1");

test("codec round-trips URLs including ports, queries and IPv6", () => {
  for (const u of ["https://a.example/", "http://a.example:8080/p/q?x=1&y=%20", "https://[2001:db8::1]/x", "https://a.example/?q=only"]) {
    const enc = encodeProxyUrl(P, u);
    const parsed = parseProxyPath(enc);
    assert.equal(parsed?.cap, "capcapcapcapcapcap12");
    assert.equal(parsed?.target?.href, new URL(u).href, u);
  }
  assert.equal(decodeProxyRest("https/a.example?q=1")?.href, "https://a.example/?q=1");
  assert.equal(decodeProxyRest("gopher/a.example/"), null);
});

test("rewriteUrl handles relative, root-relative, protocol-relative and passthrough", () => {
  assert.equal(rewriteUrl("img.png", base, P), P + "https/site.example/dir/img.png");
  assert.equal(rewriteUrl("/a?b=1", base, P), P + "https/site.example/a?b=1");
  assert.equal(rewriteUrl("//cdn.example/x.js", base, P), P + "https/cdn.example/x.js");
  for (const s of ["#top", "data:text/plain,hi", "javascript:void(0)", "mailto:a@b.c", "blob:https://x/1", "wss://x/"]) assert.equal(rewriteUrl(s, base, P), s);
  assert.equal(rewriteUrl(P + "https/x/", base, P), P + "https/x/");
});

test("srcset rewriting keeps descriptors", () => {
  assert.equal(rewriteSrcset("a.png 1x, /b.png 2x", base, P), `${P}https/site.example/dir/a.png 1x, ${P}https/site.example/b.png 2x`);
  assert.equal(rewriteSrcset("a.png 480w,b.png 800w", base, P), `${P}https/site.example/dir/a.png 480w, ${P}https/site.example/dir/b.png 800w`);
});

test("CSS url() and @import are rewritten", () => {
  const out = rewriteCss(`@import "x.css"; a{background:url( "/i.png" )} b{background:url(data:image/png;base64,AA)}`, base, P);
  assert.match(out, /@import "\/fp\/capcapcapcapcapcap12\/https\/site.example\/dir\/x.css"/);
  assert.match(out, /url\("\/fp\/capcapcapcapcapcap12\/https\/site.example\/i.png"\)/);
  assert.match(out, /url\(data:image\/png;base64,AA\)/);
});

async function rewriteHtml(html: string) {
  const rw = createHtmlRewriter({ url: base, prefix: P, inject: "<!--NX-->" });
  let out = "";
  rw.on("data", (c: string | Buffer) => { out += c.toString(); });
  await new Promise<void>((resolve, reject) => {
    rw.on("end", resolve); rw.on("error", reject);
    // feed in tiny chunks to exercise streaming boundaries
    const chunks = html.match(/[\s\S]{1,7}/g) ?? [];
    Readable.from(chunks).pipe(rw);
  });
  return out;
}

test("HTML rewriter: attributes, meta, base, style, injection, target", async () => {
  const out = await rewriteHtml(`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="3;url=/next"><base href="/base/"><style>body{background:url(bg.png)}</style></head>
<body><a href="rel.html" target="_top">x</a><img src="i.png" srcset="i.png 1x" integrity="sha-1"><form action="/post"></form><svg><use xlink:href="sprite.svg#a"/></svg><script>var a="<a href='/x'>";</script></body></html>`);
  assert.ok(out.indexOf("<!--NX-->") > out.indexOf("<head>") && out.indexOf("<!--NX-->") < out.indexOf("<meta"), "injected right after <head>");
  assert.ok(!/Content-Security-Policy/.test(out), "CSP meta dropped");
  assert.ok(!/no-referrer/.test(out), "referrer meta dropped");
  assert.match(out, /content="3;url=\/fp\/capcapcapcapcapcap12\/https\/site.example\/next"/);
  assert.match(out, /href="\/fp\/capcapcapcapcapcap12\/https\/site.example\/base\/rel.html" target="_self"/);
  assert.match(out, /url\(\/fp\/capcapcapcapcapcap12\/https\/site.example\/base\/bg.png\)/);
  assert.ok(!/integrity/.test(out));
  assert.match(out, /action="\/fp\/capcapcapcapcapcap12\/https\/site.example\/post"/);
  assert.match(out, /xlink:href="\/fp\/capcapcapcapcapcap12\/https\/site.example\/base\/sprite.svg#a"/);
  assert.match(out, /var a="<a href='\/x'>";/, "script content untouched");
});

test("HTML rewriter injects into documents without <head>", async () => {
  const out = await rewriteHtml(`<p>hello <a href="/x">x</a></p>`);
  assert.ok(out.startsWith("<!--NX--><p>"));
});

test("import maps are rewritten", () => {
  const out = JSON.parse(rewriteImportMap(`{"imports":{"lit":"https://cdn.example/lit.js","./a/":"/a/"}}`, base, P));
  assert.equal(out.imports.lit, P + "https/cdn.example/lit.js");
});

test("response classification separates challenges, rate limits and errors", () => {
  const u = new URL("https://www.google.com/search?q=x");
  assert.equal(classifyResponse(302, u, {}, "https://www.google.com/sorry/index?continue=x"), "captcha");
  assert.equal(classifyResponse(429, u, {}), "rate_limited");
  assert.equal(classifyResponse(403, u, { "cf-mitigated": "challenge" }), "captcha");
  assert.equal(classifyResponse(403, u, {}), "forbidden");
  assert.equal(sniffChallenge('<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>'), true);
  assert.equal(sniffChallenge("<title>captcha at DuckDuckGo</title>"), false); // a search for the word is not a challenge
  assert.equal(classifyResponse(503, u, {}), "server_error");
  assert.equal(classifyResponse(200, u, {}), "ok");
  assert.equal(sniffChallenge('<div class="g-recaptcha" data-sitekey="x">'), true);
  assert.equal(sniffChallenge("<p>normal</p>"), false);
});
