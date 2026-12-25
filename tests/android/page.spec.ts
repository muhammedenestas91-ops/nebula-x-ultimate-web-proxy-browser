import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/**
 * The script the Android browser runs at document start in every page (android/browser/js/page.js, bundled into
 * assets/page.js), in a real Chromium page, with a stand-in for the tab's NxPage bridge (MainActivity.PageBridge).
 */
const SCRIPT = path.resolve("android/browser/src/main/assets/page.js");
test.skip(!fs.existsSync(SCRIPT), "run `npm run android:assets` first");

const SITE = "https://news.example.test";

async function open(page: Page, init: Record<string, unknown>, body: string) {
  await page.route(`${SITE}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: `<!doctype html><meta charset=utf-8><title>News</title>${body}` }));
  await page.addInitScript((initJson) => {
    const w = window as unknown as { __posts: unknown[]; __initCalls: unknown[]; NxPage: unknown };
    w.__posts = [];
    w.__initCalls = [];
    w.NxPage = {
      init(href: string, top: boolean) { w.__initCalls.push({ href, top }); return initJson; },
      post(json: string) { w.__posts.push(JSON.parse(json)); },
      blob() { /* not used here */ },
    };
  }, JSON.stringify(init));
  await page.addInitScript({ path: SCRIPT });
  await page.goto(`${SITE}/article`);
}

const posts = (page: Page) => page.evaluate(() => (window as unknown as { __posts: { type: string; [k: string]: unknown }[] }).__posts);

test("element hiding before the page draws, GPC, and the page's icon", async ({ page }) => {
  await open(page, { css: ".ad-slot{display:none!important}\n#sponsor{display:none!important}", gpc: true, lang: "tr" },
    `<link rel="icon" href="/static/fav.png"><div class="ad-slot" id="a">AD</div><div id="sponsor">S</div><p id="txt">text</p>`);
  await expect(page.locator("#a")).toBeHidden();
  await expect(page.locator("#sponsor")).toBeHidden();
  await expect(page.locator("#txt")).toBeVisible();
  expect(await page.evaluate(() => (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl)).toBe(true);
  await expect.poll(async () => (await posts(page)).find((p) => p.type === "icon")?.url).toBe(`${SITE}/static/fav.png`);
  const calls = await page.evaluate(() => (window as unknown as { __initCalls: { href: string; top: boolean }[] }).__initCalls);
  expect(calls[0]).toEqual({ href: `${SITE}/article`, top: true });
});

test("nothing is changed when the app sends no styles and GPC is off", async ({ page }) => {
  await open(page, { gpc: false, lang: "en" }, `<div class="ad-slot" id="a">AD</div>`);
  await expect(page.locator("#a")).toBeVisible();
  expect(await page.evaluate(() => "globalPrivacyControl" in navigator)).toBe(false);
  // No icon link: the site's /favicon.ico.
  await expect.poll(async () => (await posts(page)).find((p) => p.type === "icon")?.url).toBe(`${SITE}/favicon.ico`);
});

test("page tools the app runs: dark colours, element picker, reading mode, and the page cannot replace them", async ({ page }) => {
  const article = "<article><h1>Başlık</h1>" + "<p>Bu uzun bir paragraf metnidir ve okuma modunun bulması için yeterince uzundur. </p>".repeat(30) + "</article>";
  await open(page, { lang: "tr" }, `<div id="banner" style="height:60px">Banner</div>${article}`);
  // A page script cannot overwrite the command entry point.
  await page.evaluate(() => { try { (window as unknown as { __nxTool: unknown }).__nxTool = () => {}; } catch { /* read-only */ } });
  await page.evaluate(() => (window as unknown as { __nxTool: (m: unknown) => void }).__nxTool({ cmd: "dark", on: true }));
  await expect(page.locator("#__nx_dark")).toHaveCount(1);
  await page.evaluate(() => (window as unknown as { __nxTool: (m: unknown) => void }).__nxTool({ cmd: "dark", on: false }));
  await expect(page.locator("#__nx_dark")).toHaveCount(0);

  await page.evaluate(() => (window as unknown as { __nxTool: (m: unknown) => void }).__nxTool({ cmd: "pick", lang: "tr" }));
  await page.locator("#banner").click();
  await expect.poll(async () => (await posts(page)).find((p) => p.type === "picked")?.selector).toBeTruthy();

  await page.evaluate(() => (window as unknown as { __nxTool: (m: unknown) => void }).__nxTool({ cmd: "reader", lang: "tr" }));
  await expect.poll(async () => (await posts(page)).find((p) => p.type === "reader")).toMatchObject({ on: true });
});

test("scriptlets from the filter lists remove video ads from the player's data before the page's scripts run", async ({ page }) => {
  // The rules AdGuard's lists give m.youtube.com (as FilterEngine.siteScriptlets returns them), on a stand-in page.
  const scriptlets = [
    ["set-constant", "ytInitialPlayerResponse.adPlacements", "undefined"],
    ["set-constant", "ytInitialPlayerResponse.playerAds", "undefined"],
    ["json-prune", "playerResponse.adPlacements playerResponse.playerAds playerResponse.adSlots adPlacements playerAds adSlots"],
    ["json-prune-fetch-response", "adPlacements playerAds adSlots", "", "/playlist\\?list=|player\\?|watch\\?[tv]=/"],
    ["json-prune-xhr-response", "adPlacements playerAds adSlots", "", "/player\\?/"],
    ["json-prune", "entries.[-].command.reelWatchEndpoint.adClientParams.isAd"],
    ["prevent-window-open", "popunder"],
    ["abort-on-property-read", "adsbygoogle"],
    ["set-cookie", "consent", "accepted"],
    ["not-a-scriptlet", "x"],
  ];
  await open(page, { scriptlets, lang: "tr" }, `<script>
    // The page's own inline data, as YouTube sends it.
    var ytInitialPlayerResponse = { videoDetails: { videoId: "v0" }, adPlacements: [{ ad: 0 }], playerAds: [{ ad: 0 }] };
    window.__inline = { hasAds: !!ytInitialPlayerResponse.adPlacements, hasPlayerAds: !!ytInitialPlayerResponse.playerAds, video: ytInitialPlayerResponse.videoDetails.videoId };
  </script><p id="txt">video</p>`);
  // Registered after the page's own route, so these answer first.
  await page.route(/\/youtubei\/v1\/player\?/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ videoDetails: { videoId: "v1" }, adPlacements: [{ ad: 1 }], playerAds: [{ ad: 2 }], streamingData: { formats: [1] } }) }));
  await page.route(/\/other\.json$/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ adPlacements: [1] }) }));
  const r = await page.evaluate(async () => {
    const w = window as unknown as Record<string, unknown>;
    const out: Record<string, unknown> = { inline: w.__inline };
    const parsed = JSON.parse('{"playerResponse":{"adPlacements":[1],"videoDetails":{"title":"t"}},"adSlots":[2],"keep":true}');
    out.parsed = parsed;
    const shorts = JSON.parse('{"entries":[{"command":{"reelWatchEndpoint":{"adClientParams":{"isAd":true}}}},{"command":{"reelWatchEndpoint":{"videoId":"s1"}}}]}');
    out.shorts = shorts.entries.length;
    const res = await fetch("/youtubei/v1/player?key=k&prettyPrint=false", { method: "POST", body: "{}" });
    out.fetchText = JSON.parse(await res.clone().text());
    out.fetchStatus = res.status;
    out.other = await (await fetch("/other.json")).json(); // also pruned by json-prune (Response.json)
    out.xhr = await new Promise((resolve) => {
      const x = new XMLHttpRequest();
      x.open("GET", "/youtubei/v1/player?id=2");
      x.onload = () => resolve(JSON.parse(x.responseText));
      x.send();
    });
    out.popup = window.open("https://ads.example.test/popunder?x=1");
    out.popupIsWindow = out.popup === null || typeof (out.popup as Window).close === "function";
    delete out.popup;
    try { void (w as { adsbygoogle?: unknown }).adsbygoogle; out.adsRead = "read"; } catch { out.adsRead = "aborted"; }
    out.cookie = document.cookie;
    return out;
  });
  expect(r.inline).toEqual({ hasAds: false, hasPlayerAds: false, video: "v0" });
  expect(r.parsed).toEqual({ playerResponse: { videoDetails: { title: "t" } }, keep: true });
  expect(r.shorts).toBe(1);
  expect(r.fetchStatus).toBe(200);
  expect(r.fetchText).toEqual({ videoDetails: { videoId: "v1" }, streamingData: { formats: [1] } });
  expect(r.other).toEqual({});
  expect(r.xhr).toEqual({ videoDetails: { videoId: "v1" }, streamingData: { formats: [1] } });
  expect(r.popupIsWindow).toBe(true);
  expect(r.adsRead).toBe("aborted");
  expect(r.cookie).toContain("consent=accepted");
  await expect(page.locator("#txt")).toBeVisible();
  // Every frame asks for its scriptlets (not only the top page).
  expect(await page.evaluate(() => (window as unknown as { __initCalls: unknown[] }).__initCalls.length)).toBe(1);
});

test("a page without scriptlets keeps its own data, fetch and JSON untouched", async ({ page }) => {
  await open(page, { lang: "tr" }, `<script>var ytInitialPlayerResponse = { adPlacements: [1] }; window.__a = ytInitialPlayerResponse.adPlacements.length;</script>`);
  expect(await page.evaluate(() => (window as unknown as { __a: number }).__a)).toBe(1);
  expect(await page.evaluate(() => JSON.parse('{"adPlacements":[1]}').adPlacements.length)).toBe(1);
  expect(await page.evaluate(() => String(window.fetch).includes("native code"))).toBe(true);
});
