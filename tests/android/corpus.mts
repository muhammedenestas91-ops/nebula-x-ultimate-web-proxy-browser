/**
 * Builds the corpus for tests/android/EngineCheck.java: requests drawn from the filter lists themselves (hosts of every
 * kind of rule, their parents and subdomains, paths and resource types, first- and third-party pages) with the answers
 * of the website's engine (server/src/adblock/engine.ts). The Java port must give the same answers.
 *
 *   npx tsx tests/android/corpus.mts <dir with 2.txt 13.txt 15.txt> <out file>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { getDomain } from "tldts";
import { FilterEngine, type ResourceType } from "../../server/src/adblock/engine.ts";

const [dir, out] = process.argv.slice(2);
const t = ["2.txt", "13.txt", "15.txt"].map((f) => readFileSync(`${dir}/${f}`, "utf8"));
const e = new FilterEngine();
e.add(t[0]); e.add(t[1]); e.addHosts(t[2]);

let seed = 20261225;
const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];

const hosts = new Set<string>(["example.com", "www.hurriyet.com.tr", "en.wikipedia.org", "localhost", "cdn.jsdelivr.net", "www.google.com", "youtube.com", "127.0.0.1", "a.b.c.example.co.uk", "foo.github.io"]);
for (const line of (t[0] + "\n" + t[1]).split("\n")) {
  const m = /\|\|([a-z0-9.-]+\.[a-z]+)/.exec(line);
  if (m && rnd() < 0.6) { hosts.add(m[1]); hosts.add("sub." + m[1]); }
  const d = /domain=([a-z0-9.|~-]+)/.exec(line);
  if (d && rnd() < 0.3) for (const h of d[1].split("|")) hosts.add(h.replace(/^~/, ""));
  const c = /^([a-z0-9.,-]+)##/.exec(line);
  if (c && rnd() < 0.3) for (const h of c[1].split(",")) hosts.add(h);
}
const dns = t[2].split("\n");
for (let i = 0; i < 6000; i++) { const m = /\|\|([a-z0-9.-]+)\^/.exec(pick(dns)); if (m) hosts.add(m[1]); }
// Paths taken from the pattern rules too, so token and wildcard rules get exercised.
const paths = ["/", "/ads/banner.js", "/pagead/js/adsbygoogle.js", "/static/app.css", "/img/logo.png", "/track?id=1&ref=x", "/api/v1/data.json", "/reklam/300x250.gif", "/analytics.js", "/wp-content/plugins/ad-inserter/x.js", "/gtm.js?id=GTM-1", "/banner/ad_728x90.png", "/prebid.js", "/ad.php?zone=3", "/sponsor/", "/v1/pixel?e=view"];
for (const line of t[0].split("\n")) {
  if (rnd() > 0.05 || line.startsWith("!") || line.includes("#")) continue;
  const p = line.replace(/^@@/, "").replace(/\$.*$/, "").replace(/^\|\|[^/^*]+/, "").replace(/^\|/, "").replace(/\^/g, "/").replace(/\*/g, "x").replace(/\|$/, "");
  if (p.startsWith("/") && p.length < 120) paths.push(p);
}
const types: ResourceType[] = ["document", "subdocument", "script", "stylesheet", "image", "xmlhttprequest", "media", "font", "websocket", "ping", "object", "other"];
const H = [...hosts];
const pages = [null, "www.hurriyet.com.tr", "example.com", "www.sozcu.com.tr", "www.youtube.com", "m.youtube.com", "music.youtube.com", "www.google.com.tr", "www.twitch.tv", "en.wikipedia.org", "www.milliyet.com.tr", "twitter.com", ...H.filter(() => rnd() < 0.002)];

const lines: string[] = [];
let blocked = 0;
for (const h of H) {
  for (let k = 0; k < 5; k++) {
    const scheme = rnd() < 0.85 ? "https" : rnd() < 0.5 ? "http" : "wss";
    const url = `${scheme}://${h}${pick(paths)}`;
    const type = pick(types);
    const pageHost = pick(pages);
    const r = e.match({ url, type, pageHost });
    if (r.blocked) blocked++;
    lines.push(JSON.stringify({ k: "m", u: url, t: type, p: pageHost, b: r.blocked, r: r.redirect }));
  }
  lines.push(JSON.stringify({ k: "h", h, b: e.blocksHost(h), d: getDomain(h) }));
}
const pageHosts = [...new Set([...pages.filter(Boolean) as string[], ...H.filter(() => rnd() < 0.05)])];
for (const ph of pageHosts) {
  const ex = (["urlblock", "elemhide", "generichide", "jsinject"] as const).map((k) => e.pageException(ph, k));
  const sc = e.siteCss(ph);
  lines.push(JSON.stringify({ k: "p", h: ph, ex, css: sc.css, unhide: sc.unhide, js: e.siteScriptlets(ph) }));
}
lines.push(JSON.stringify({ k: "g", css: e.genericCss(), stats: { networkRules: e.networkRules, cosmeticRules: e.cosmeticRules, scriptletRules: e.scriptletRules, genericSelectors: e.stats().genericSelectors } }));
writeFileSync(out, lines.join("\n") + "\n");
console.log(`corpus: ${H.length} hosts, ${H.length * 5} requests (${blocked} blocked), ${pageHosts.length} page hosts -> ${out}`);
