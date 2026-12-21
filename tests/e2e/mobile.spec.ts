import { expect, test } from "@playwright/test";
import { FIX, frame, go, openApp } from "./helpers.ts";

test("mobile layout: bottom address bar, tab grid and section sheet", async ({ page }) => {
  await openApp(page);
  await expect(page.getByTestId("mobile-bar")).toBeVisible();
  await expect(page.getByTestId("omnibox")).toHaveCount(0); // desktop toolbar hidden
  await go(page, `${FIX}/page2.html`, "omnibox-mobile");
  await expect(frame(page).locator("#p2")).toBeVisible();
  await page.getByTestId("mobile-tabs").click();
  await expect(page.getByTestId("mobile-tab-grid")).toContainText("Page Two");
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByTestId("mobile-menu").click();
  await expect(page.getByTestId("mobile-sheet")).toBeVisible();
  await page.getByTestId("mobile-sheet").getByRole("button", { name: "Settings" }).click();
  await expect(page.getByRole("tab", { name: "Appearance" })).toBeVisible();
});

test("mobile tab overview: live previews, swipe to close, no sideways scrolling", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("nx.e2e.hist")) return;
    sessionStorage.setItem("nx.e2e.hist", "1");
    const long = "https://example.com/watch?v=AveryLongAddressWithoutAnySpaces1234567890abcdefghijklmnopqrstuvwxyz0123456789";
    localStorage.setItem("nx.history", JSON.stringify([{ url: long, title: "", favicon: null, visits: 1, lastVisit: Date.now() }]));
  });
  await openApp(page);
  // a long address in "Recently visited" must not make the page scroll sideways
  const sideways = await page.evaluate(() => [...document.querySelectorAll("*")].some((e) => getComputedStyle(e).overflowX !== "visible" && getComputedStyle(e).overflowX !== "hidden" && !e.classList.contains("no-scrollbar") && e.scrollWidth > e.clientWidth + 1));
  expect(sideways).toBe(false);

  await go(page, `${FIX}/page2.html`, "omnibox-mobile");
  await expect(frame(page).locator("#p2")).toBeVisible();
  await page.getByTestId("mobile-tabs").click();
  const cards = page.getByTestId("tab-card");
  await expect(cards).toHaveCount(1);
  // the page itself is shown, scaled into its card
  const preview = page.locator("[data-preview]");
  await expect(preview).toHaveCount(1);
  // the page shrinks into its card: measure once the motion has finished
  await page.waitForFunction(() => document.getAnimations().every((x) => x.playState !== "running"));
  const [card, pv] = [await cards.first().boundingBox(), await preview.first().boundingBox()];
  expect(Math.abs(card!.x - pv!.x)).toBeLessThan(2);
  expect(pv!.width).toBeLessThan(card!.width + 2);

  // open a second tab, then swipe the first card away
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByTestId("mobile-tabs").click();
  await page.getByTestId("mobile-tab-grid").getByRole("button", { name: "New tab" }).click();
  await page.getByTestId("mobile-tabs").click();
  await expect(cards).toHaveCount(2);
  const b = (await cards.first().boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 40);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(b.x + b.width / 2 - i * 25, b.y + 42);
  await page.mouse.up();
  await expect(cards).toHaveCount(1);
});

test("phone back button closes the tab grid and the menu sheet instead of leaving the app", async ({ page }) => {
  await openApp(page);
  await go(page, `${FIX}/page2.html`, "omnibox-mobile");
  await expect(frame(page).locator("#p2")).toBeVisible();
  const appUrl = page.url();
  await page.getByTestId("mobile-tabs").click();
  await expect(page.getByTestId("mobile-tab-grid")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("mobile-tab-grid")).toHaveCount(0);
  await page.getByTestId("mobile-menu").click();
  await expect(page.getByTestId("mobile-sheet")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("mobile-sheet")).toHaveCount(0);
  expect(page.url()).toBe(appUrl);
  await expect(frame(page).locator("#p2")).toBeVisible();
});

test("games open full screen from the menu sheet and the back button closes them", async ({ page }) => {
  await openApp(page);
  const appUrl = page.url();
  await page.getByTestId("mobile-menu").click();
  await page.getByTestId("mobile-sheet").getByRole("button", { name: "Games" }).click();
  await page.getByTestId("game-duel").click();
  await expect(page.getByTestId("game-host")).toBeVisible();
  await expect(page.getByTestId("mobile-sheet")).toHaveCount(0);
  const box = (await page.getByTestId("duel-canvas").boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.goBack();
  await expect(page.getByTestId("game-host")).toHaveCount(0);
  expect(page.url()).toBe(appUrl);
});
