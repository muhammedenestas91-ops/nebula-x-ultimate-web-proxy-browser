import { defineConfig } from "@playwright/test";

/**
 * Desktop app tests: start the built Electron app (desktop/app, `npm run desktop:build`) against a local fixture site.
 * On a Linux machine without a display run them under a virtual one: `xvfb-run -a npm run test:desktop`.
 */
export default defineConfig({
  testDir: "tests/desktop",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { trace: "off" },
});
