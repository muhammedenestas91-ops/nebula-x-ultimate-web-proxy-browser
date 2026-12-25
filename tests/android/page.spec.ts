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
