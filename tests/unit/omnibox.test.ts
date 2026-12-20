import { test } from "node:test";
import assert from "node:assert/strict";
import { displayUrl, inlineCompletion, parseInput, rankSuggestions } from "../../web/src/lib/omnibox.ts";
import { alternativeProviders, getProvider, queryFromSearchUrl, SEARCH_PROVIDERS } from "../../web/src/lib/search.ts";

test("omnibox: URL vs search detection", () => {
  const url = (s: string) => { const r = parseInput(s, "google"); assert.equal(r?.kind, "url", s); return r!.url; };
  const search = (s: string) => { const r = parseInput(s, "google"); assert.equal(r?.kind, "search", s); return r as Extract<typeof r, { kind: "search" }>; };
  assert.equal(url("github.com"), "https://github.com/");
  assert.equal(url("en.wikipedia.org/wiki/Nebula"), "https://en.wikipedia.org/wiki/Nebula");
  assert.equal(url("http://example.com/a?b=1"), "http://example.com/a?b=1");
  assert.equal(url("localhost:3000"), "https://localhost:3000/");
  assert.equal(url("192.168.1.1:8080/x"), "https://192.168.1.1:8080/x");
  assert.equal(url("münchen.de"), "https://xn--mnchen-3ya.de/");
  assert.equal(search("how to cook rice").url, "https://www.google.com/search?q=how%20to%20cook%20rice");
  assert.equal(search("node.js tutorial").query, "node.js tutorial"); // has spaces → search
  assert.equal(search("?github.com").query, "github.com");          // forced search
  assert.equal(search("javascript:alert(1)").kind, "search");        // dangerous scheme never navigates
  assert.equal(search("file:///etc/passwd").kind, "search");
  assert.equal(search("hello").kind, "search");
  assert.equal(parseInput("   ", "google"), null);
});

test("omnibox: @keyword picks a provider", () => {
  const r = parseInput("@d privacy tools", "google");
  assert.deepEqual(r, { kind: "search", query: "privacy tools", provider: "duckduckgo", url: "https://duckduckgo.com/?q=privacy%20tools" });
  assert.equal((parseInput("@sp x", "google") as any).provider, "startpage");
  assert.equal((parseInput("@unknown x", "bing") as any).provider, "bing"); // unknown keyword → default engine, full text
});

test("search providers: all six build query URLs and round-trip", () => {
  assert.deepEqual(SEARCH_PROVIDERS.map((p) => p.id), ["google", "bing", "duckduckgo", "brave", "yahoo", "startpage"]);
  for (const p of SEARCH_PROVIDERS) {
    const u = p.searchUrl("a b&c");
    assert.deepEqual(queryFromSearchUrl(u), { provider: p.id, query: "a b&c" }, p.id);
  }
  // Google's /sorry interstitial keeps the original query in ?continue=
  const sorry = "https://www.google.com/sorry/index?continue=" + encodeURIComponent("https://www.google.com/search?q=nebula+x");
  assert.deepEqual(queryFromSearchUrl(sorry), { provider: "google", query: "nebula x" });
  assert.equal(alternativeProviders("google").some((p) => p.id === "google"), false);
  assert.equal(getProvider("nope").id, "google");
});

test("suggestions: local ranking, dedupe, inline completion", () => {
  const now = Date.now();
  const s = rankSuggestions("git", [
    { kind: "history", title: "GitHub", url: "https://github.com/", visits: 20, lastVisit: now },
    { kind: "history", title: "GitHub", url: "https://github.com/", visits: 1, lastVisit: now - 9e9 },
    { kind: "history", title: "Some digital page", url: "https://example.com/digit", visits: 50, lastVisit: now },
    { kind: "bookmark", title: "GitLab", url: "https://gitlab.com/", lastVisit: now },
  ], 8, now);
  assert.equal(s.length, 3);
  assert.equal(s[0].url, "https://github.com/");
  assert.equal(inlineCompletion("git", s[0]), "github.com");
  assert.equal(inlineCompletion("git hub", s[0]), null);
  assert.equal(displayUrl("https://www.example.com/"), "example.com");
});

test("displayUrl keeps non-https schemes so the address bar round-trips", () => {
  assert.equal(displayUrl("http://127.0.0.1:4555/?r=4"), "http://127.0.0.1:4555?r=4");
  assert.equal((parseInput(displayUrl("http://example.com/a"), "google") as any).url, "http://example.com/a");
  assert.equal(displayUrl("https://www.example.com/x"), "example.com/x");
});

test("challenge retry URL: Google /sorry goes back to the original search, other pages retry as-is", async () => {
  const { challengeRetryUrl } = await import("../../web/src/lib/search.ts");
  const orig = "https://www.google.com/search?q=ze&sca_esv=1";
  assert.equal(challengeRetryUrl(`https://www.google.com/sorry/index?continue=${encodeURIComponent(orig)}&q=abc`), orig);
  assert.equal(challengeRetryUrl("https://www.google.com/sorry/index?continue=javascript:alert(1)"), "https://www.google.com/sorry/index?continue=javascript:alert(1)");
  assert.equal(challengeRetryUrl("https://example.com/login"), "https://example.com/login");
  assert.equal(challengeRetryUrl("not a url"), null);
});
