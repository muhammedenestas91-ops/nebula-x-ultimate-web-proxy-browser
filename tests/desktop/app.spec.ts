import { test, expect, _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

/**
 * The NEBULA X desktop browser: pages open directly (no proxy) in their own Chromium views under the interface.
 * A local fixture site stands in for the web: "localhost" is the page's site, "127.0.0.1" a third party.
 */
const APP = path.resolve("desktop");
const ELECTRON = path.join(APP, "node_modules/electron/dist", process.platform === "win32" ? "electron.exe" : "electron");
/** NEBULA_DESKTOP_EXE: test a packaged build instead (e.g. desktop/release/linux-unpacked/nebula-x-browser). */
const PACKAGED = process.env.NEBULA_DESKTOP_EXE;

let server: http.Server;
let port = 0;
const seen: { url: string; cookie?: string; gpc?: string; ua?: string }[] = [];

const html = (body: string) => `<!doctype html><meta charset=utf-8>${body}`;
function routes(p: string): { type: string; body: string | Buffer; headers?: Record<string, string> } | null {
  const third = `http://127.0.0.1:${port}`;
  switch (p) {
    case "/page.html": return { type: "text/html", body: html(`<title>Fixture page</title><h1>Hello NEBULA</h1><div class="ad-banner" id="ad">AD</div><p id="out">waiting</p>
      <a id="blank" href="/second.html" target="_blank">open</a> <button id="pop" onclick="window.open('/second.html','p','width=400,height=300')">pop</button>
      <script>window.adLoaded=false</script><script src="${third}/ad.js"></script><img src="${third}/pixel.gif" id="px">
      <script>document.getElementById('out').textContent='ad:'+window.adLoaded</script>`), headers: { "set-cookie": "first=1; Path=/" } };
    case "/second.html": return { type: "text/html", body: html(`<title>Second page</title><p>second</p><script>document.title='Second page'+(window.opener?' (opener)':'')</script>`) };
    case "/autopop.html": return { type: "text/html", body: html(`<title>Autopop</title><script>setTimeout(()=>window.open('/second.html'),300)</script>`) };
    case "/geo.html": return { type: "text/html", body: html(`<title>Geo</title><p id="geo">asking</p><script>navigator.geolocation.getCurrentPosition(()=>geo.textContent='allowed',(e)=>geo.textContent='denied:'+e.code)</script>`) };
    case "/file.bin": return { type: "application/octet-stream", body: Buffer.alloc(200_000, 7), headers: { "content-disposition": 'attachment; filename="report.bin"' } };
    case "/ad.js": return { type: "text/javascript", body: "window.adLoaded=true" };
    case "/pixel.gif": return { type: "image/gif", body: Buffer.from("R0lGODlhAQABAAAAACw=", "base64"), headers: { "set-cookie": "tracker=1; Path=/; SameSite=None" } };
    case "/tracker2.gif": return { type: "image/gif", body: Buffer.from("R0lGODlhAQABAAAAACw=", "base64") };
    case "/player.html": return { type: "text/html", body: html(`<title>Player</title><p id="ads">?</p>
      <script>var ytInitialPlayerResponse = { videoDetails: { id: "v" }, adPlacements: [1] };
      document.getElementById('ads').textContent = 'ads:' + (ytInitialPlayerResponse.adPlacements ? 'yes' : 'no') + ':' + JSON.stringify(JSON.parse('{"playerAds":[1],"k":1}'))</script>`) };
    case "/embed.html": return { type: "text/html", body: html(`<title>Embed</title><img src="${third}/tracker2.gif">`) };
    default: return null;
  }
}

test.beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    seen.push({ url: `${req.headers.host}${u.pathname}`, cookie: req.headers.cookie, gpc: req.headers["sec-gpc"] as string | undefined, ua: req.headers["user-agent"] });
    const r = routes(u.pathname);
    if (!r) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": r.type, ...(r.headers ?? {}) });
    res.end(r.body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  port = (server.address() as AddressInfo).port;
});
test.afterAll(() => { server.close(); });

let app: ElectronApplication;
let ui: Page;
let downloads: string;

test.beforeEach(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nx-desktop-"));
  downloads = path.join(tmp, "downloads");
  fs.mkdirSync(downloads);
  fs.writeFileSync(path.join(tmp, "list.txt"), "! test list\n||127.0.0.1^$script,third-party\nlocalhost##.ad-banner\nlocalhost#%#//scriptlet('set-constant', 'ytInitialPlayerResponse.adPlacements', 'undefined')\nlocalhost#%#//scriptlet('json-prune', 'playerAds')\nlocalhost#%#window.rawCode = 1\n");
  app = await electron.launch({
    executablePath: PACKAGED ?? ELECTRON,
    args: [...(PACKAGED ? [] : [APP]), "--no-sandbox", "--no-proxy-server", `--host-resolver-rules=MAP plain-http.test 127.0.0.1:${port}`],
    env: { ...process.env, NEBULA_USER_DATA: path.join(tmp, "profile"), NEBULA_DOWNLOADS: downloads, NEBULA_ADBLOCK_LISTS: `file://${path.join(tmp, "list.txt").replace(/\\/g, "/")}` },
  });
  ui = await app.firstWindow();
  await ui.waitForSelector("header input", { timeout: 30_000 });
  seen.length = 0;
});
test.afterEach(async () => { await app.close(); });

async function go(url: string) {
  const box = ui.locator("header input").first();
  await box.click();
  await box.fill(url);
  await box.press("Enter");
}
async function pageAt(fragment: string): Promise<Page> {
  await expect.poll(() => app.windows().some((w) => w.url().includes(fragment)), { timeout: 10_000 }).toBe(true);
  return app.windows().find((w) => w.url().includes(fragment))!;
}
const tabTitles = () => ui.locator("[role=tab]").allTextContents();

test("pages open directly; ads are blocked and hidden; GPC is sent; standard user agent", async () => {
  await go(`http://localhost:${port}/page.html`);
  const page = await pageAt("/page.html");
  await expect(page.locator("#out")).toHaveText("ad:false");
  expect(await page.evaluate(() => getComputedStyle(document.getElementById("ad")!).display)).toBe("none");
  expect(await page.evaluate(() => (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl)).toBe(true);
  // The page itself came straight from the site (no proxy in between), with the privacy signal and a plain Chromium UA.
  const doc = seen.find((s) => s.url.endsWith("/page.html"))!;
  expect(doc.gpc).toBe("1");
  expect(doc.ua).toMatch(/Chrome\/\d+/);
  expect(doc.ua).not.toMatch(/Electron|NEBULA/i);
  expect(seen.some((s) => s.url.endsWith("/ad.js"))).toBe(false);
  // The page is real Chromium content, not a frame of the interface.
  expect(await ui.locator("iframe").count()).toBe(0);
  await expect(ui.locator("[role=tab]").first()).toContainText("Fixture page");
});

test("scriptlets from the lists run in the page before its scripts (video ads removed from the player's data)", async () => {
  await go(`http://localhost:${port}/player.html`);
  const page = await pageAt("/player.html");
  await expect(page.locator("#ads")).toHaveText('ads:no:{"k":1}');
  // A list's raw JavaScript is never run.
  expect(await page.evaluate(() => (window as unknown as { rawCode?: number }).rawCode)).toBeUndefined();
  // Turned off for the site: the page keeps its own data.
  await go(`http://127.0.0.1:${port}/player.html`);
  const other = await pageAt(`127.0.0.1:${port}/player.html`);
  await expect(other.locator("#ads")).toHaveText('ads:yes:{"playerAds":[1],"k":1}');
});

test("third-party cookies are neither stored nor sent", async () => {
  await go(`http://localhost:${port}/page.html`);
  await pageAt("/page.html");
  await expect.poll(() => seen.some((s) => s.url.endsWith("/pixel.gif"))).toBe(true);
  await go(`http://localhost:${port}/embed.html`);
  await expect.poll(() => seen.some((s) => s.url.endsWith("/tracker2.gif"))).toBe(true);
  expect(seen.find((s) => s.url.endsWith("/tracker2.gif"))!.cookie ?? "").not.toContain("tracker=1");
  // First-party cookies work as usual.
  await go(`http://localhost:${port}/second.html`);
  await expect.poll(() => seen.find((s) => s.url.endsWith("/second.html"))?.cookie ?? "").toContain("first=1");
});

test("links open new tabs; pop-up windows keep their opener; pop-ups without a click are blocked", async () => {
  await go(`http://localhost:${port}/page.html`);
  const page = await pageAt("/page.html");
  await page.click("#blank");
  await expect.poll(tabTitles).toEqual([expect.stringContaining("Fixture page"), expect.stringContaining("Second page")]);
  await ui.locator("[role=tab]").first().click();
  await page.click("#pop");
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle()))).toEqual([expect.stringContaining("Second page (opener)")]);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.close()));
  await go(`http://localhost:${port}/autopop.html`);
  await expect(ui.getByTestId("toast").filter({ hasText: /açılır pencere engellendi|Pop-up blocked/ })).toBeVisible();
  expect((await tabTitles()).length).toBe(2);
});

test("HTTPS first: a site without HTTPS opens over HTTP once, with a notice", async () => {
  await go(`http://plain-http.test/second.html`);
  const page = await pageAt("plain-http.test/second.html");
  expect(page.url()).toBe("http://plain-http.test/second.html");
  await expect(ui.getByTestId("toast").filter({ hasText: /HTTPS/ })).toBeVisible();
});

test("downloads are saved to the downloads folder and listed", async () => {
  await go(`http://localhost:${port}/page.html`);
  await pageAt("/page.html");
  await go(`http://localhost:${port}/file.bin`);
  await expect.poll(() => fs.existsSync(path.join(downloads, "report.bin")) && fs.statSync(path.join(downloads, "report.bin")).size, { timeout: 15_000 }).toBe(200_000);
  await ui.keyboard.press("Control+j");
  await expect(ui.getByText("report.bin").first()).toBeVisible();
});

test("permission requests are asked in the interface", async () => {
  await go(`http://localhost:${port}/geo.html`);
  const page = await pageAt("/geo.html");
  const prompt = ui.getByTestId("permission-prompt");
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: /Engelle|Block/ }).click();
  await expect(page.locator("#geo")).toHaveText("denied:1");
});

test("failed pages show an error page; find in page counts matches", async () => {
  await go(`http://localhost:1/nothing`);
  await expect(ui.getByTestId("banner-error")).toBeVisible();
  await go(`http://localhost:${port}/page.html`);
  await pageAt("/page.html");
  await ui.keyboard.press("Control+f");
  await ui.keyboard.type("NEBULA");
  await expect(ui.getByTestId("find-bar")).toContainText("1/1");
});

test("incognito tabs use a separate in-memory profile, wiped when the last one closes", async () => {
  await ui.keyboard.press("Control+Shift+n");
  await go(`http://localhost:${port}/page.html`);
  await pageAt("/page.html");
  const cookies = () => app.evaluate(async ({ session }) => ({
    normal: (await session.fromPartition("persist:nx").cookies.get({})).length,
    incognito: (await session.fromPartition("nx-incognito").cookies.get({})).length,
  }));
  await expect.poll(async () => (await cookies()).incognito).toBeGreaterThan(0);
  expect((await cookies()).normal).toBe(0);
  await ui.keyboard.press("Control+w");
  await expect.poll(async () => (await cookies()).incognito).toBe(0);
});
