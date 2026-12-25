import { test, expect, devices, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

/**
 * The NEBULA X Android browser's interface (android/browser/src/main/assets/ui, made by `npm run android:assets`),
 * on a phone-sized Chromium, talking to a stand-in for the app's Java side through the same bridge as on Android
 * (`NxAndroid.postMessage` → `window.__nxNativeRecv`). It checks the protocol MainActivity.java implements: the app
 * is asked for its info, gets the page area ("layout"), creates and loads tabs, and the interface follows page
 * events (state, pop-ups, permissions, downloads, the back button).
 */
const UI = path.resolve("android/browser/src/main/assets/ui");
const ORIGIN = "https://appassets.androidplatform.net";
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json" };

test.use({ ...devices["Pixel 7"] });
test.skip(!fs.existsSync(path.join(UI, "index.html")), "run `npm run android:assets` first");

interface Cmd { id: number; cmd: string; args: Record<string, unknown> | null }

/** The app's side: answers like MainActivity.command() and records every command. */
function fakeApp() {
  const w = window as unknown as { __cmds: Cmd[]; __nxNativeRecv?: (m: unknown) => void; NxAndroid: unknown; __emit: (e: unknown) => void };
  w.__cmds = [];
  const answer = (c: Cmd): unknown => {
    switch (c.cmd) {
      case "app.info": return { platform: "android", version: "2.1.0", engine: "Android System WebView 140", os: "Android 15 (API 35)", defaultBrowser: false, downloadsDir: "Download", incognito: true };
      case "adblock.info": return { status: { available: true, loading: false, updatedAt: Date.now(), lists: 3, networkRules: 233988, cosmeticRules: 15654, error: null }, stats: { total: 0, byHost: {} } };
      case "adblock.set": return { ok: true, status: { available: true, loading: false, updatedAt: Date.now(), lists: 3, networkRules: 233988, cosmeticRules: 15654, error: null } };
      case "app.metrics": return { at: Date.now(), processes: [{ type: "Browser", cpuPercent: 3, memoryBytes: 120e6 }], memoryBytes: 120e6, cpuPercent: 3, tabs: 1, liveTabs: 1 };
      case "privacy.cookies": return { total: 2, domains: [{ domain: "example.com", count: 2 }] };
      case "tab.capture": return null;
      default: return null;
    }
  };
  w.NxAndroid = {
    postMessage(json: string) {
      const c = JSON.parse(json) as Cmd;
      w.__cmds.push(c);
      setTimeout(() => w.__nxNativeRecv?.({ id: c.id, result: answer(c) }), 0);
    },
  };
  w.__emit = (event) => w.__nxNativeRecv?.({ event });
}

async function open(page: Page) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const p = new URL(route.request().url()).pathname;
    const file = path.join(UI, p === "/" ? "index.html" : p);
    if (!file.startsWith(UI) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return route.fulfill({ status: 404, body: "" });
    await route.fulfill({ status: 200, contentType: MIME[path.extname(file)] ?? "application/octet-stream", body: fs.readFileSync(file) });
  });
  // Nothing outside the app's own origin is fetched by the interface.
  await page.route((u) => !u.href.startsWith(ORIGIN), (route) => route.abort());
  await page.addInitScript(fakeApp);
  await page.goto(`${ORIGIN}/index.html`);
  await expect.poll(() => cmds(page).then((c) => c.some((x) => x.cmd === "app.info"))).toBe(true);
  await expect(page.locator("html.nx-native.nx-android")).toHaveCount(1);
}

const cmds = (page: Page) => page.evaluate(() => (window as unknown as { __cmds: Cmd[] }).__cmds);
const last = async (page: Page, name: string) => (await cmds(page)).filter((c) => c.cmd === name).at(-1)?.args ?? null;
const emit = (page: Page, e: Record<string, unknown>) => page.evaluate((ev) => (window as unknown as { __emit: (e: unknown) => void }).__emit(ev), e);

async function go(page: Page, url: string) {
  const box = page.locator("input[type=text], input[type=search], input:not([type])").filter({ visible: true }).first();
  await box.click();
  await box.fill(url);
  await box.press("Enter");
}

test("loads a typed address directly in the app's page view, placed where the page area is", async ({ page }) => {
  await open(page);
  await go(page, "example.com");
  await expect.poll(async () => (await cmds(page)).some((c) => (c.cmd === "tab.create" && String(c.args?.url ?? "").startsWith("https://example.com")) || (c.cmd === "tab.load" && String(c.args?.url ?? "").startsWith("https://example.com")))).toBe(true);
  const created = await last(page, "tab.create");
  const id = String(created?.id);
  await emit(page, { type: "tab.state", id, url: "https://example.com/", title: "Example Domain", loading: false, canBack: false, canFwd: false });
  // The page area: a real rectangle inside the phone screen, for this tab, with nothing over it.
  await expect.poll(async () => { const l = await last(page, "layout"); return l?.tabId === id && (l.hole as { w: number } | null)?.w; }).toBeGreaterThan(300);
  const l = await last(page, "layout") as { hole: { x: number; y: number; w: number; h: number }; overlays: unknown[]; dpr: number; width: number; height: number };
  expect(l.hole.h).toBeGreaterThan(400);
  expect(l.hole.x + l.hole.w).toBeLessThanOrEqual(l.width);
  expect(l.hole.y + l.hole.h).toBeLessThanOrEqual(l.height);
  expect(l.overlays).toEqual([]);
  expect(l.dpr).toBeGreaterThan(1);
  // No proxy: the page is not in an iframe of the interface.
  expect(await page.locator("iframe").count()).toBe(0);
  await expect(page.getByTestId("mobile-shield")).toBeVisible();
});

test("page events: back button, pop-up adoption, permission prompt, download, page closing itself", async ({ page }) => {
  await open(page);
  await go(page, "https://example.com/");
  await expect.poll(() => last(page, "tab.create")).not.toBeNull();
  const id = String((await last(page, "tab.create"))?.id);
  await emit(page, { type: "tab.state", id, url: "https://example.com/a", title: "A", loading: false, canBack: true, canFwd: false });

  // Phone back button: goes back in the page.
  await emit(page, { type: "back" });
  await expect.poll(async () => (await last(page, "tab.back"))?.id).toBe(id);

  // A link with target=_blank: the app made the page, the interface gives it a tab.
  await emit(page, { type: "tab.open", url: "https://example.com/new", openerId: id, background: false, incognito: false, adopt: "akey1" });
  await expect.poll(async () => (await cmds(page)).find((c) => c.cmd === "tab.create" && c.args?.adopt === "akey1")?.args?.id).toBeTruthy();
  const child = String((await cmds(page)).find((c) => c.cmd === "tab.create" && c.args?.adopt === "akey1")?.args?.id);
  await expect.poll(async () => (await last(page, "layout"))?.tabId).toBe(child);

  // The page closes its own window: the tab goes, the opener comes back.
  await emit(page, { type: "tab.close", id: child });
  await expect.poll(async () => (await last(page, "tab.close"))?.id).toBe(child);
  await expect.poll(async () => (await last(page, "layout"))?.tabId).toBe(id);

  // A site asks for the camera: the interface asks the user, on top of the page.
  await emit(page, { type: "perm.request", tabId: id, reqId: "p1", perm: "camera" });
  const prompt = page.getByTestId("permission-prompt");
  await expect(prompt).toBeVisible();
  await expect.poll(async () => ((await last(page, "layout"))?.overlays as unknown[] | undefined)?.length ?? 0).toBeGreaterThan(0);
  await prompt.getByRole("button").filter({ hasText: /Engelle|Block/ }).first().click();
  await expect.poll(async () => (await cmds(page)).find((c) => c.cmd === "perm.answer")?.args).toEqual({ reqId: "p1", allow: false });

  // A download the app runs: it shows up in the list, with the file name.
  await emit(page, { type: "download", item: { id: "d42", url: "https://example.com/report.pdf", filename: "report.pdf", size: 1000, received: 1000, speedBps: 0, etaSec: null, state: "done", incognito: false } });
  await expect(page.getByText(/report\.pdf/).first()).toBeAttached();

  // Blocked ads are counted on the shield.
  await emit(page, { type: "tab.blocked", id, count: 7 });
  await expect(page.getByTestId("mobile-blocked")).toHaveText("7");
});

test("settings the app applies are sent to it", async ({ page }) => {
  await open(page);
  await expect.poll(() => last(page, "privacy.settings")).toMatchObject({ httpsUpgrade: true, block3pCookies: true, gpc: true, clearOnExit: false });
  await expect.poll(() => last(page, "adblock.set")).toMatchObject({ enabled: true });
});
