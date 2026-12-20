import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { TR } from "../../web/src/lib/i18n.tr.ts";
import { errorPage, pageLang } from "../../server/src/proxy/errorPage.ts";

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
  });
}

/** Every literal passed to tr("…") in the web app. */
function literalKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const f of files("web/src")) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/\btr\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.set(JSON.parse(`"${m[1]}"`), f);
  }
  return keys;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("i18n: every literal tr() string has a Turkish translation", () => {
  const keys = literalKeys();
  assert.ok(keys.size > 200, `expected many translated strings, found ${keys.size}`);
  const missing = [...keys].filter(([k]) => !(k in TR)).map(([k, f]) => `${f}: ${k}`);
  assert.deepEqual(missing, []);
});

test("i18n: translations keep the same {placeholders}", () => {
  const bad = Object.entries(TR).filter(([en, tr]) => placeholders(en).join() !== placeholders(tr).join()).map(([en]) => en);
  assert.deepEqual(bad, []);
});

test("i18n: labels translated through variables have entries", () => {
  // Strings held in constants and passed to tr() at render time.
  for (const k of ["Fast", "Compatibility", "Remote", "Auto", "General", "Privacy", "Appearance", "Downloads", "Camera", "Microphone", "Location", "Notifications"]) {
    assert.ok(k in TR, k);
  }
});

test("i18n: server error page follows the nx_lang cookie, then Accept-Language", () => {
  assert.equal(pageLang({ cookie: "a=1; nx_lang=en" , "accept-language": "tr-TR" }), "en");
  assert.equal(pageLang({ cookie: "nx_lang=tr" }), "tr");
  assert.equal(pageLang({ "accept-language": "tr-TR,tr;q=0.9" }), "tr");
  assert.equal(pageLang({ "accept-language": "de-DE" }), "en");
  const tr = errorPage("dns", "getaddrinfo ENOTFOUND", "https://nope.invalid/", "tr");
  assert.match(tr, /Site bulunamadı/);
  assert.match(tr, /Tekrar dene/);
  assert.match(tr, /lang="tr"/);
  assert.match(errorPage("dns", "x", null, "en"), /Try again/);
});
