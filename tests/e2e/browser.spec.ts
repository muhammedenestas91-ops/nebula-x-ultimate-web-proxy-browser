import { expect, test } from "@playwright/test";
import { FIX, frame, frameSrc, go, openApp } from "./helpers.ts";

test.describe("Fast proxy browsing", () => {
  test("loads a page with CSS, images, fetch, XHR, WebSocket and JS cookies", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/`, "omnibox-hero");
    const f = frame(page);
    await expect(f.locator("#h")).toHaveText("Hello Fixture");
    await expect(f.locator("#h")).toHaveCSS("color", "rgb(1, 2, 3)"); // external CSS through the proxy
    await expect(f.locator("#fetch")).toHaveText("fetch:true");
    await expect(f.locator("#xhr")).toHaveText("xhr:true");
    await expect(f.locator("#ws")).toHaveText("ws:echo:ping");
    await expect(f.locator("#jscookie")).toHaveText("jscookie:true");
    expect(await f.locator("#img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await expect(page.getByTestId("tab").first()).toContainText("Fixture Home");
    expect(await frameSrc(page)).toContain("/fp/");
  });

  test("links, form POST, back / forward / reload", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/`, "omnibox-hero");
    const f = frame(page);
    await f.locator("#rel").click();
    await expect(f.locator("#p2")).toHaveText("second page");
    await expect(page.getByTestId("omnibox")).toHaveValue(/127\.0\.0\.1:4655\/page2\.html/);
    await page.getByTestId("back").click();
    await expect(f.locator("#h")).toHaveText("Hello Fixture");
    await page.getByTestId("forward").click();
    await expect(f.locator("#p2")).toBeVisible();
    await page.getByTestId("back").click();
    await f.locator("#sub").click();
    await expect(f.locator("#posted")).toHaveText("POST:q=nebula");
    await page.getByTestId("reload").click();
    await expect(f.locator("#posted")).toBeVisible();
  });

  test("search goes to the selected provider (no automated queries)", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("engine-duckduckgo").click();
    await expect(page.getByTestId("engine-duckduckgo")).toHaveAttribute("aria-checked", "true");
    await go(page, "nebula hypercore test", "omnibox-hero");
    await expect.poll(() => frameSrc(page)).toMatch(/\/fp\/[^/]+\/https\/duckduckgo\.com\/\?q=nebula%20hypercore%20test/);
    // keyword override
    await go(page, "@b another query");
    await expect.poll(() => frameSrc(page)).toMatch(/https\/www\.bing\.com\/search\?q=another%20query/);
  });

  test("tabs: open, switch, close, reopen closed", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    await expect(frame(page).locator("#p2")).toBeVisible();
    await page.getByTestId("new-tab").click();
    await expect(page.getByTestId("tab")).toHaveCount(2);
    await go(page, `${FIX}/`, "omnibox-hero");
    await expect(frame(page).locator("#h")).toBeVisible();
    await page.getByTestId("tab").first().click();
    await expect(frame(page).locator("#p2")).toBeVisible();
    await page.getByTestId("tab").nth(1).getByTestId("tab-close").click();
    await expect(page.getByTestId("tab")).toHaveCount(1);
    await page.keyboard.press("Control+Shift+T");
    await expect(page.getByTestId("tab")).toHaveCount(2);
    await expect(frame(page).locator("#h")).toHaveText("Hello Fixture");
    // Ctrl+1 jumps to the first tab, Ctrl+9 to the last one.
    await page.keyboard.press("Control+1");
    await expect(frame(page).locator("#p2")).toBeVisible();
    await page.keyboard.press("Control+9");
    await expect(frame(page).locator("#h")).toBeVisible();
  });

  test("what's new: shown once per release, opens Settings > About", async ({ page }) => {
    await page.addInitScript(() => {
      if (sessionStorage.getItem("nx.e2e.wn")) return;
      sessionStorage.setItem("nx.e2e.wn", "1");
      localStorage.setItem("nx.settings", JSON.stringify({ language: "en" }));
    });
    await page.goto("/");
    await expect(page.getByTestId("whatsnew")).toBeVisible();
    await page.getByTestId("whatsnew").getByRole("button").first().click();
    await expect(page.getByTestId("about-whatsnew").locator("li")).toHaveCount(8);
    await expect(page.getByTestId("about-version")).toContainText("2.0.0");
    await expect(page.getByTestId("whatsnew")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("newtab")).toBeVisible();
    await expect(page.getByTestId("whatsnew")).toHaveCount(0);
  });

  test("target=_blank links open a real NEBULA tab", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/`, "omnibox-hero");
    await frame(page).locator("#blank").click();
    await expect(page.getByTestId("tab")).toHaveCount(2);
    await expect(frame(page).locator("#p2")).toBeVisible();
  });

  test("cookies persist across an app reload (server-side session)", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/set-cookie`, "omnibox-hero");
    await expect(frame(page).locator("body")).toContainText("a=1");
    await page.reload();
    await go(page, `${FIX}/show-cookie`);
    await expect(frame(page).locator("body")).toContainText("a=1");
    await expect(frame(page).locator("body")).toContainText("strict=3");
  });

  test("incognito tabs have an isolated cookie jar and no history", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/set-cookie`, "omnibox-hero");
    await expect(frame(page).locator("body")).toContainText("a=1");
    await page.keyboard.press("Control+Shift+N");
    await expect(page.getByTestId("newtab")).toContainText(/not anonymity|not anonymous/i);
    await go(page, `${FIX}/show-cookie?incog=1`, "omnibox-hero");
    await expect(frame(page).locator("body")).toHaveText("cookies:");
    await page.getByTestId("sidebar-history").click();
    await expect(page.getByTestId("history-item").filter({ hasText: "incog=1" })).toHaveCount(0);
    await expect(page.getByTestId("history-item").first()).toBeVisible();
  });

  test("bookmarks and history managers", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    await expect(page.getByTestId("tab").first()).toContainText("Page Two");
    await page.getByTestId("bookmark").click();
    await page.getByTestId("sidebar-bookmarks").click();
    await expect(page.getByTestId("bookmark-item")).toContainText("Page Two");
    await page.getByTestId("sidebar-history").click();
    await expect(page.getByTestId("history-item").first()).toContainText("Page Two");
    // open from history in place
    await go(page, `${FIX}/`);
    await expect(frame(page).locator("#h")).toBeVisible();
    await page.getByTestId("history-item").filter({ hasText: "Page Two" }).locator("button").first().click();
    await expect(frame(page).locator("#p2")).toBeVisible();
  });

  test("find in page", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/`, "omnibox-hero");
    await expect(frame(page).locator("#h")).toBeVisible();
    await page.getByTestId("main-menu").click();
    await page.getByText("Find in page").click();
    await page.getByLabel("Find in page").fill("Fixture");
    await expect(page.getByTestId("find-count")).toHaveText("1/1");
  });

  test("downloads stream through the proxy with progress and completion", async ({ page }) => {
    await openApp(page);
    const dl = page.waitForEvent("download");
    await go(page, `${FIX}/download?size=3000000`, "omnibox-hero");
    const d = await dl;
    expect(d.suggestedFilename()).toBe("nebula-test.bin");
    await page.getByTestId("sidebar-downloads").click();
    await expect(page.getByTestId("download-item")).toContainText("nebula-test.bin");
    await expect(page.getByTestId("download-state")).toContainText("Completed");
    await expect(page.getByTestId("download-state")).toContainText("2.9 MB");
  });

  test("CAPTCHA / 429 pages are shown as-is with an explanation, not bypassed", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/sorry-redirect`, "omnibox-hero");
    await expect(frame(page).locator("#captcha-form")).toBeVisible(); // real page stays visible
    await expect(page.getByTestId("banner-challenge")).toContainText(/does not solve, hide or bypass|rate limit/);
  });

  test("AUTO reopens a verification page in Compatibility mode so the user can complete it", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/challenge`, "omnibox-hero");
    const f = page.frameLocator('[data-mode="compat"]');
    await expect(f.locator("#captcha-form")).toBeAttached({ timeout: 30_000 }); // the real check, unchanged
    await expect(page.getByTestId("banner-challenge")).toContainText("Complete it yourself in the page");
  });

  test("a page that escapes to NEBULA X's own address never shows a second browser UI inside the tab", async ({ page }) => {
    await openApp(page);
    await page.getByLabel("Mode").selectOption("fast");
    await go(page, `${FIX}/escape`, "omnibox-hero");
    await expect(frame(page).locator("#landing")).toHaveText("landed");
    await expect(page.getByTestId("omnibox")).toHaveValue(/127\.0\.0\.1:4655\/landing\?via=escape/);
    await go(page, `${FIX}/escape-root`);
    await expect(frame(page).locator("#h")).toHaveText("Hello Fixture");
    await expect(frame(page).locator("#root")).toHaveCount(0); // no nested NEBULA X app
  });

  test("a tab whose context the server forgot (restart) reopens once with a fresh one", async ({ page }) => {
    await openApp(page);
    let rewrites = 0;
    // The first page load uses a capability the server does not know, exactly as after a restart.
    await page.route(/\/fp\/[^/]+\/http\/127\.0\.0\.1:4655\/page2\.html/, (route) => {
      if (rewrites++ > 0) return route.continue();
      return route.continue({ url: route.request().url().replace(/\/fp\/[^/]+\//, "/fp/expired0000000000000000/") });
    });
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    await expect(frame(page).locator("#p2")).toHaveText("second page");
    expect(rewrites).toBe(2);
  });

  test("?open= (Share → NEBULA X on Android) opens the address in a tab once", async ({ page }) => {
    await openApp(page);
    await page.goto(`/?open=${encodeURIComponent(`${FIX}/page2.html`)}`);
    await expect(frame(page).locator("#p2")).toHaveText("second page");
    expect(new URL(page.url()).search).toBe("");
  });

  test("Install button explains how to install when the browser offers no prompt", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("install-app").click();
    const dialog = page.getByRole("dialog", { name: "Install NEBULA X" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("li")).toHaveCount(2);
    await dialog.getByRole("button", { name: "OK" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("built-in ad blocker blocks ad requests, hides ad slots, counts them and can be turned off", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/ads.html`, "omnibox-hero");
    const f = frame(page);
    await expect(f.locator("#content")).toHaveAttribute("data-adran", "false");
    await expect(f.locator("#ad1")).toBeHidden();
    await expect(f.locator("#ad2")).toBeHidden();
    await expect(f.locator("#content")).toBeVisible();
    expect(await f.locator("#trk").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1); // blank, not the tracker
    await expect(page.getByTestId("adblock-badge")).toHaveAccessibleName(/[2-9] ads and trackers blocked/, { timeout: 8000 });
    await page.getByTestId("adblock-badge").click();
    const sec = page.getByTestId("adblock-section");
    await expect(sec).toContainText("AdGuard");
    await sec.getByRole("switch", { name: "Block ads and trackers" }).click();
    await expect(frame(page).locator("#content")).toHaveAttribute("data-adran", "true");
    await expect(frame(page).locator("#ad1")).toBeVisible();
    await expect.poll(() => frame(page).locator("#trk").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(7);
  });

  test("reading mode shows the article on its own page; dark colours apply per site", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/article.html`, "omnibox-hero");
    await expect(frame(page).locator("article h1")).toBeVisible();
    await page.getByTestId("reader").click();
    const reader = frame(page).locator("#__nx_reader");
    await expect(reader.locator("h1")).toHaveText("The Harbour at Dawn");
    await expect(reader.locator(".c p")).toHaveCount(5);
    await expect(reader).not.toContainText("Footer links");
    await reader.getByRole("button", { name: /Larger text|Yazıyı büyüt/ }).click();
    await expect(reader).toHaveCSS("font-size", "21px");
    await reader.getByRole("button", { name: /Colours|Renkler/ }).click();
    await expect(reader).toHaveAttribute("data-t", "light");
    await page.getByTestId("reader").click();
    await expect(reader).toHaveCount(0);
    await page.getByTestId("main-menu").click();
    await page.getByText("Dark colours on this site").click();
    await expect(frame(page).locator("#__nx_dark")).toHaveCount(1);
    await page.getByTestId("reload").click();
    await expect(frame(page).locator("#__nx_dark")).toHaveCount(1);
  });

  test("a tab playing sound shows a speaker that mutes it", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/audio.html`, "omnibox-hero");
    await frame(page).locator("#play").click();
    const btn = page.getByTestId("tab-audio");
    await expect(btn).toHaveAccessibleName("Mute tab");
    await btn.click();
    await expect(btn).toHaveAccessibleName("Unmute tab");
    await expect.poll(() => frame(page).locator("#a").evaluate((a: HTMLAudioElement) => a.muted)).toBe(true);
    await btn.click();
    await expect.poll(() => frame(page).locator("#a").evaluate((a: HTMLAudioElement) => a.muted)).toBe(false);
  });

  test("Open on phone shows a QR code for the page's NEBULA X link", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    await page.getByTestId("main-menu").click();
    await page.getByText("Open on phone (QR)").click();
    const d = page.getByTestId("qr-dialog");
    await expect(d.locator("svg[role=img] path")).toHaveAttribute("d", /M\d/);
    await expect(d).toContainText(`${FIX}/page2.html`);
  });

  test("element picker hides what was clicked, also after a reload; My rules shows the rule", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    const target = frame(page).locator("#p2");
    await expect(target).toBeVisible();
    await page.getByTestId("main-menu").click();
    await page.getByText("Hide an element on this page…").click();
    await target.click();
    await expect(target).toBeHidden();
    await page.getByTestId("reload").click();
    await expect(frame(page).locator("#p2")).toBeAttached();
    await expect(frame(page).locator("#p2")).toBeHidden();
    expect(await frame(page).locator("style[data-nx]").last().textContent()).toContain("#p2");
    await page.getByTestId("sidebar-privacy").click();
    await page.getByTestId("adblock-rules").locator("summary").click();
    await expect(page.getByTestId("adblock-rules").locator("textarea")).toHaveValue("127.0.0.1###p2");
  });

  test("zoom is remembered per site, also in a new tab", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    await expect(frame(page).locator("#p2")).toBeVisible();
    await page.getByTestId("main-menu").click();
    await page.getByText("Zoom in").click();
    await expect.poll(() => frame(page).locator("html").evaluate((h) => h.style.zoom)).toBe("1.1");
    await page.keyboard.press("Control+t");
    await go(page, `${FIX}/article.html`, "omnibox-hero");
    await expect(frame(page).locator("article h1")).toBeVisible();
    await expect.poll(() => frame(page).locator("html").evaluate((h) => h.style.zoom)).toBe("1.1");
  });

  test("bookmarks bar shows bookmarks and opens them; Ctrl+Shift+B hides it", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    await expect(frame(page).locator("#p2")).toBeVisible();
    await page.getByTestId("bookmark").click();
    const bar = page.getByTestId("bookmarks-bar");
    await expect(bar).toContainText("Page Two");
    await go(page, `${FIX}/article.html`, "omnibox");
    await expect(frame(page).locator("article h1")).toBeVisible();
    await bar.getByText("Page Two").click();
    await expect(frame(page).locator("#p2")).toBeVisible();
    await page.keyboard.press("Control+Shift+B");
    await expect(bar).toHaveCount(0);
  });

  test("videos get a picture-in-picture button, also under a site's overlay", async ({ page }) => {
    await openApp(page);
    await go(page, `${FIX}/video.html`, "omnibox-hero");
    await frame(page).locator("#overlay").hover();
    await frame(page).locator("#overlay").hover({ position: { x: 200, y: 100 } });
    await expect(frame(page).locator("#__nx_pip")).toBeVisible();
    await expect(frame(page).locator("#__nx_pip")).toHaveAttribute("aria-label", /Picture-in-picture|Resim içinde resim/);
  });

  test("games: open from the sidebar, play tic-tac-toe and Reflex Arena, close", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("sidebar-games").click();
    await page.getByTestId("game-xox").click();
    const host = page.getByTestId("game-host");
    await expect(host).toBeVisible();
    const cells = page.getByTestId("xox-cell");
    for (const i of [0, 3, 1, 4, 2]) await cells.nth(i).click();
    await expect(page.getByTestId("xox-status")).toHaveText("X wins!");
    await page.getByTestId("game-close").click();
    await expect(host).toHaveCount(0);

    await page.getByTestId("game-reflex").click();
    await page.getByTestId("reflex-2").click();
    await page.getByTestId("reflex-zone-0").dispatchEvent("pointerdown"); // during the wait: too early
    await expect(page.getByTestId("reflex-zone-0")).toContainText("Too early! −1");
    await expect(page.getByTestId("reflex-zone-0")).toContainText("TAP!", { timeout: 8000 });
    await page.keyboard.press("p"); // player 2's key
    await expect(page.getByTestId("reflex-zone-1")).toContainText("+1");
    await page.keyboard.press("Escape");
    await expect(host).toHaveCount(0);

    await page.getByTestId("game-starwing").click();
    await expect(page.getByTestId("starwing-canvas")).toBeVisible();
    await page.keyboard.press("Space");
    await expect(page.getByText("Tap, click or press Space to fly")).toHaveCount(0);
    await page.getByTestId("game-close").click();
  });

  test("blocked / failed targets show a classified error", async ({ page }) => {
    await openApp(page);
    await go(page, "http://127.0.0.1:1/", "omnibox-hero"); // port not allowed
    await expect(page.getByTestId("banner-error")).toBeVisible();
  });

  test("settings: theme and animation level apply", async ({ page }) => {
    await openApp(page);
    await page.getByTestId("sidebar-settings").click();
    await page.getByRole("tab", { name: "Appearance" }).click();
    await page.getByTestId("settings-appearance").getByRole("button", { name: "AMOLED Black" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "amoled");
    await page.getByLabel("Animation quality").selectOption("off");
    await expect(page.locator("html")).toHaveAttribute("data-fx", "off");
  });
});

test.describe("Other engines", () => {
  test("Remote Browser mode renders the page with server-side Chromium", async ({ page }) => {
    await openApp(page);
    const engines = await page.evaluate(() => fetch("/api/engines").then((r) => r.json()));
    test.skip(!engines.some((e: any) => e.id === "chromium" && e.available), "Chromium not installed on the server");
    await page.getByLabel("Mode").selectOption("remote");
    await go(page, `${FIX}/page2.html`, "omnibox-hero");
    await expect(page.locator('[data-mode="remote"] canvas')).toBeVisible();
    await expect(page.getByTestId("tab").first()).toContainText("Page Two", { timeout: 20_000 });
    // the canvas actually receives frames (not blank)
    await expect.poll(() => page.locator('[data-mode="remote"] canvas').evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(100);
    await page.getByTestId("sidebar-performance").click();
    await expect(page.getByText("Remote RTT")).toBeVisible();
  });

  test("Compatibility mode (Scramjet + Wisp) loads the page", async ({ page }) => {
    await openApp(page);
    await page.getByLabel("Mode").selectOption("compat");
    await go(page, `${FIX}/`, "omnibox-hero");
    const f = page.frameLocator('[data-mode="compat"]');
    await expect(f.locator("#h")).toHaveText("Hello Fixture", { timeout: 30_000 });
    await expect(f.locator("#fetch")).toHaveText("fetch:true");
  });

  test("Compatibility mode refuses tunnels to hosts on the blocker's lists", async ({ page }) => {
    await openApp(page);
    await page.getByLabel("Mode").selectOption("compat");
    await go(page, `${FIX}/compat-ad.html`, "omnibox-hero");
    const f = page.frameLocator('[data-mode="compat"]');
    await expect(f.locator("#h")).toHaveText("Compat ads", { timeout: 30_000 });
    await expect.poll(() => f.locator("#ok").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth), { timeout: 15_000 }).toBe(1);
    await expect.poll(() => f.locator("#ad").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth), { timeout: 15_000 }).toBe(0);
  });
});

test.describe("Change style", () => {
  test("the elegant night-sea style is the default; Change switches to futuristic and back; search works", async ({ page }) => {
    await page.goto("/"); // first visit, nothing chosen yet
    await expect(page.locator("html")).toHaveAttribute("data-style", "elegant");
    await expect(page.getByTestId("water")).toBeVisible();
    await page.getByTestId("change-style").click();
    await expect(page.locator("html")).toHaveAttribute("data-style", "futuristic");
    await expect(page.getByTestId("newtab")).toHaveAttribute("data-style", "futuristic");
    // the choice is remembered
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-style", "futuristic");
    await page.getByTestId("change-style").click();
    await expect(page.locator("html")).toHaveAttribute("data-style", "elegant");
    await go(page, `${FIX}/`, "omnibox-hero");
    await expect(frame(page).locator("#h")).toHaveText("Hello Fixture");
  });
});

test.describe("Language", () => {
  test("Turkish is the default and English can be chosen in Settings", async ({ page }) => {
    await page.goto("/"); // no language preset: a first visit
    await expect(page.getByTestId("newtab")).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "tr");
    await expect(page.getByTestId("tab").first()).toContainText("Yeni Sekme");
    await page.getByTestId("sidebar-settings").click();
    await page.getByLabel("Dil").selectOption("en");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByTestId("tab").first()).toContainText("New Tab");
    await expect(page.getByLabel("Language")).toHaveValue("en");
    // The server renders its own error page in the chosen language too.
    await page.getByLabel("Language").selectOption("tr");
    await go(page, "http://nope.invalid/", "omnibox");
    await expect(frame(page).getByRole("button", { name: "Tekrar dene" })).toBeVisible();
  });
});
