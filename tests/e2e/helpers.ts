import { expect, type Page } from "@playwright/test";

export const FIX = "http://127.0.0.1:4655";

/** Opens the app. Tests assert the English strings, so English is chosen unless `lang` says otherwise (the app defaults to Turkish). */
export async function openApp(page: Page, lang: "tr" | "en" = "en") {
  await page.addInitScript((l) => {
    if (sessionStorage.getItem("nx.e2e.lang")) return; // only on first load, so reload tests keep their state
    sessionStorage.setItem("nx.e2e.lang", l);
    let cur: Record<string, unknown> = {};
    try { cur = JSON.parse(localStorage.getItem("nx.settings") ?? "{}"); } catch { /* start fresh */ }
    // The one-time "what's new" note has its own test; other tests start with it already seen.
    localStorage.setItem("nx.settings", JSON.stringify({ whatsNewSeen: "2.0.0", ...cur, language: l }));
  }, lang);
  await page.goto("/");
  await expect(page.getByTestId("newtab")).toBeVisible();
}

/** Type into the address bar of the active tab and press Enter. */
export async function go(page: Page, input: string, testId = "omnibox") {
  const box = page.getByTestId(testId);
  await box.click();
  await box.fill(input);
  await box.press("Enter");
}

/** The visible tab's content frame. */
export const frame = (page: Page) => page.frameLocator('[aria-hidden="false"] iframe');

/** Proxy-decoded URL currently shown by the visible fast-mode frame. */
export async function frameSrc(page: Page): Promise<string> {
  return page.locator('[aria-hidden="false"] iframe').evaluate((f: HTMLIFrameElement) => {
    try { return f.contentWindow!.location.href; } catch { return f.src; }
  });
}
