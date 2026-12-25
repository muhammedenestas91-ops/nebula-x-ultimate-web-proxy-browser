import { test } from "node:test";
import assert from "node:assert/strict";
import { FilterEngine, isThirdParty, parseScriptlet } from "../../server/src/adblock/engine.ts";
import { resourceType } from "../../server/src/adblock/service.ts";

const LIST = `
! comment
[Adblock Plus 2.0]
||ads.example^
||tracker.test^$third-party
||cdn.example.org/ads/*$script
/banner/*/ad_
@@||ads.example/allowed.js
||important.example^$important
@@||important.example^
||popup.example^$popup
/^regex/
||onlyimg.example^$image,domain=site.com|~sub.site.com
@@||allowed-site.com^$document
@@||nohide.com^$generichide
##.ad-banner
##div[id^="google_ads"]
example.net##.local-ad
example.net#@#.ad-banner
##.x:has-text(Ad)
example.com#%#//scriptlet('abort')
`;

const e = new FilterEngine();
e.add(LIST);
e.addHosts("||dnsblocked.test^\n||ok.dnsblocked.test^\n@@||good.dnsblocked.test^\n");
const m = (url: string, type: any = "script", pageHost: string | null = "site.com") => e.match({ url, type, pageHost }).blocked;

test("adblock: host-anchored rules match the host and its subdomains only", () => {
  assert.equal(m("https://ads.example/x.js"), true);
  assert.equal(m("https://a.b.ads.example/x.js"), true);
  assert.equal(m("https://notads.example/x.js"), false);
  assert.equal(m("https://ads.example.com/x.js"), false);
});

test("adblock: exceptions, $important, third-party, types and domain=", () => {
  assert.equal(m("https://ads.example/allowed.js"), false);
  assert.equal(m("https://important.example/a.js"), true);
  assert.equal(m("https://tracker.test/p.gif", "image", "site.com"), true);
  assert.equal(m("https://tracker.test/p.gif", "image", "tracker.test"), false); // first party
  assert.equal(m("https://cdn.example.org/ads/x.js", "script"), true);
  assert.equal(m("https://cdn.example.org/ads/x.png", "image"), false);
  assert.equal(m("https://onlyimg.example/a.png", "image", "site.com"), true);
  assert.equal(m("https://onlyimg.example/a.png", "image", "sub.site.com"), false);
  assert.equal(m("https://onlyimg.example/a.png", "image", "other.com"), false);
  assert.equal(m("https://x.com/banner/123/ad_1.png", "image"), true);
});

test("adblock: unsupported rules are skipped, pages themselves are never blocked", () => {
  assert.equal(m("https://popup.example/"), false);
  assert.equal(m("https://ads.example/", "document", "ads.example"), false);
});

test("adblock: DNS-style hosts block third-party requests only and honour exceptions", () => {
  assert.equal(m("https://dnsblocked.test/a.js"), true);
  assert.equal(m("https://x.dnsblocked.test/a.js"), true);
  assert.equal(m("https://good.dnsblocked.test/a.js"), false);
  assert.equal(m("https://dnsblocked.test/a.js", "script", "dnsblocked.test"), false);
});

test("adblock: page exceptions and element hiding", () => {
  assert.equal(e.pageException("allowed-site.com", "urlblock"), true);
  assert.equal(m("https://ads.example/x.js", "script", "allowed-site.com"), false);
  assert.equal(e.pageException("nohide.com", "generichide"), true);
  assert.equal(e.pageException("site.com", "generichide"), false);
  const css = e.genericCss();
  assert.match(css, /\.ad-banner\{display:none!important\}/);
  assert.match(css, /google_ads/);
  assert.doesNotMatch(css, /has-text/);
  const site = e.siteCss("www.example.net");
  assert.match(site.css, /\.local-ad/);
  assert.deepEqual(site.unhide, [".ad-banner"]);
});

test("adblock: third-party uses registrable domains; fetch destinations map to types", () => {
  assert.equal(isThirdParty("static.bbc.co.uk", "www.bbc.co.uk"), false);
  assert.equal(isThirdParty("cdn.other.co.uk", "www.bbc.co.uk"), true);
  assert.equal(resourceType("script", false), "script");
  assert.equal(resourceType("", false), "xmlhttprequest");
  assert.equal(resourceType("iframe", true), "subdocument");
  assert.equal(resourceType("document", true), "document");
});

test("adblock: host-level check for Compatibility mode tunnels", () => {
  const h = new FilterEngine();
  h.add("||ads.example^\n||cdn.example^$script\n@@||ok.ads.example^\n||path.example/ads/");
  h.addHosts("||tracker.test^\n@@||safe.tracker.test^\n");
  assert.equal(h.blocksHost("ads.example"), true);
  assert.equal(h.blocksHost("x.ads.example"), true);
  assert.equal(h.blocksHost("ok.ads.example"), false);
  assert.equal(h.blocksHost("cdn.example"), false); // has options: needs the request type
  assert.equal(h.blocksHost("path.example"), false); // needs the path
  assert.equal(h.blocksHost("tracker.test"), true);
  assert.equal(h.blocksHost("safe.tracker.test"), false);
  assert.equal(h.blocksHost("example.com"), false);
});

test("plain ||host^ rules: packed host sets keep rule semantics", () => {
  const f = new FilterEngine();
  // Two lists, so the packed sets are merged; duplicates and an unsorted order on purpose.
  f.add("||zeta.example^\n||alpha.example^\n||alpha.example^\n@@||ok.alpha.example^");
  f.add("||mid.example^\n||pinned.example^$important\n@@||pinned.example^\n||localhost^");
  f.addHosts("||dns-only.example^\n||dns-b.example^\n@@||fine.dns-only.example^");
  const m = (url: string, type: "script" | "image" | "document" = "script", pageHost: string | null = "news.test") => f.match({ url, type, pageHost }).blocked;
  assert.equal(m("https://alpha.example/x.js"), true);
  assert.equal(m("https://cdn.zeta.example/x.js"), true, "subdomains match");
  assert.equal(m("https://mid.example/a.png", "image"), true, "rules from the second list");
  assert.equal(m("https://notalpha.example/x.js"), false, "only whole labels match");
  assert.equal(m("https://alpha.example/", "document"), false, "the page itself is never blocked by a plain rule");
  assert.equal(m("https://ok.alpha.example/x.js"), false, "a plain @@ exception wins over a plain rule");
  assert.equal(m("https://pinned.example/x.js"), true, "$important still beats the exception");
  assert.equal(m("http://localhost:4000/x.js"), true, "hosts without a dot");
  assert.equal(m("https://dns-only.example/x.js"), true, "DNS list: third-party request");
  assert.equal(m("https://dns-only.example/x.js", "script", "dns-only.example"), false, "DNS list: not on its own site");
  assert.equal(m("https://fine.dns-only.example/x.js"), false, "DNS list exception");
  assert.equal(f.blocksHost("alpha.example"), true);
  assert.equal(f.blocksHost("ok.alpha.example"), false);
  assert.equal(f.blocksHost("dns-b.example"), true);
  assert.equal(f.blocksHost("unlisted.example"), false);
  assert.equal(f.stats().networkRules, 10); // 8 list rules (duplicates counted) + 2 DNS hosts
});

test("patterns: anchors and separators; no rule can make matching slow", () => {
  const f = new FilterEngine();
  f.add("|https://start.example/x\n/tail.js|\n/sep^\n||dom.example/path^\n*a*a*a*a*a*b");
  const m = (url: string) => f.match({ url, type: "script", pageHost: "p.test" }).blocked;
  assert.equal(m("https://start.example/x1"), true);
  assert.equal(m("http://other.test/?u=https://start.example/x"), false, "| anchors at the start");
  assert.equal(m("https://a.test/lib/tail.js"), true);
  assert.equal(m("https://a.test/lib/tail.js?v=1"), false, "| anchors at the end");
  assert.equal(m("https://a.test/sep/x"), true);
  assert.equal(m("https://a.test/sep"), true, "^ matches the end of the URL");
  assert.equal(m("https://a.test/separate"), false, "^ does not match a letter");
  assert.equal(m("https://cdn.dom.example/path?q"), true, "|| matches subdomains");
  assert.equal(m("https://notdom.example/path?q"), false, "|| starts at a label");
  assert.equal(m("https://x.test/?r=dom.example/path?q"), false, "|| only in the host part");
  // With regular expressions this rule took about 15 s on a 100-character URL; here it must stay instant.
  const t0 = performance.now();
  for (let i = 0; i < 50; i++) m("https://e.test/" + "a".repeat(8000) + i);
  assert.ok(performance.now() - t0 < 500, `took ${performance.now() - t0} ms`);
});

test("scriptlet rules: known names per site, exceptions, $jsinject, site.*, raw JavaScript never kept", () => {
  const e = new FilterEngine();
  e.add(`
youtube.com,youtubekids.com#%#//scriptlet('set-constant', 'ytInitialPlayerResponse.adPlacements', 'undefined')
youtube.com#%#//scriptlet("json-prune", "playerResponse.adPlacements adSlots")
m.youtube.com#%#//scriptlet('json-prune-fetch-response', 'a\\'b', '', '/player\\?/')
example.com,~safe.example.com#%#//scriptlet('abort-on-property-read', 'adsbygoogle')
example.com#%#//scriptlet('some-unknown-scriptlet', 'x')
example.com#%#window.evil = 1;
#%#//scriptlet('set-constant', 'generic', 'true')
news.*#%#//scriptlet('prevent-window-open')
music.youtube.com#@%#//scriptlet('set-constant', 'ytInitialPlayerResponse.adPlacements', 'undefined')
kids.youtubekids.com#@%#//scriptlet('set-constant')
nojs.example.com#@%#//scriptlet()
@@||quiet.example.com^$jsinject
`);
  const js = (h: string) => e.siteScriptlets(h).map((k) => JSON.parse(k) as string[]);
  assert.deepEqual(js("m.youtube.com"), [
    ["json-prune-fetch-response", "a'b", "", "/player\\?/"],
    ["set-constant", "ytInitialPlayerResponse.adPlacements", "undefined"],
    ["json-prune", "playerResponse.adPlacements adSlots"],
  ]);
  assert.deepEqual(js("music.youtube.com"), [["json-prune", "playerResponse.adPlacements adSlots"]]);
  assert.deepEqual(js("kids.youtubekids.com"), []);
  assert.deepEqual(js("www.example.com"), [["abort-on-property-read", "adsbygoogle"]]);
  assert.deepEqual(js("safe.example.com"), []);
  assert.deepEqual(js("nojs.example.com"), []);
  assert.deepEqual(js("quiet.example.com"), []);
  assert.deepEqual(js("www.news.com.tr"), [["prevent-window-open"]]);
  assert.deepEqual(js("unrelated.org"), []);
  assert.equal(e.scriptletRules, 5);
  assert.deepEqual(parseScriptlet("//scriptlet('a', \"b, c\" , 'd\\'e')"), ["a", "b, c", "d'e"]);
  assert.equal(parseScriptlet("//scriptlet('a', b)"), null);
  assert.equal(parseScriptlet("window.x=1"), null);
});
