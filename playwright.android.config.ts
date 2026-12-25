import { defineConfig } from "@playwright/test";

/**
 * Android browser checks that run without a phone: the interface from the APK's assets against a stand-in for the
 * app's bridge, and the page script in real pages (`npm run android:assets` first).
 */
export default defineConfig({
  testDir: "tests/android",
  testMatch: /.*\.spec\.ts$/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { trace: "off" },
});
