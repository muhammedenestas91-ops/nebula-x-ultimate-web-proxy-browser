import { expect, type Page } from "@playwright/test";

export const FIX = "http://127.0.0.1:4655";

export async function openApp(page: Page) {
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
