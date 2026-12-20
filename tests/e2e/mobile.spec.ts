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
