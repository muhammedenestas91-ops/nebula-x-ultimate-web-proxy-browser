import { defineConfig, devices } from "@playwright/test";

/**
 * Same suite with proxied pages on a separate content origin served through the relay (edge/edge.mjs).
 *
 * E2E: runs the *production build* (dist/) against the local fixture site.
 * NEBULA_ALLOW_PRIVATE_TARGETS is enabled here only because the fixture runs on
 * 127.0.0.1; production keeps private-network blocking on.
 */
const FIXTURE_PORT = 4655;
const APP_PORT = 8199;
const DATA = ".e2e-data";

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${APP_PORT}`, trace: "off", acceptDownloads: true },
  projects: [
    { name: "desktop", use: { viewport: { width: 1366, height: 860 } }, testIgnore: /mobile\.spec/ },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec/ },
  ],
  webServer: [
    {
      command: `node --import tsx tests/fixtures/site.ts`,
      env: { FIXTURE_PORT: String(FIXTURE_PORT) },
      url: `http://127.0.0.1:${FIXTURE_PORT}/api/data`,
      reuseExistingServer: false,
    },
    {
      command: `rm -rf ${DATA} && node --disable-warning=ExperimentalWarning dist/server/index.js`,
      env: {
        PORT: String(APP_PORT), HOST: "127.0.0.1", NEBULA_DATA_DIR: DATA, NEBULA_ALLOW_PRIVATE_TARGETS: "1",
        NEBULA_ALLOWED_PORTS: `80,443,${FIXTURE_PORT}`, LOG_LEVEL: "warn", NEBULA_HEALTHCHECK_URL: "", NEBULA_ADBLOCK_LISTS: `file://${process.cwd()}/tests/fixtures/filters.txt`, NEBULA_CONTENT_ORIGIN: "http://localhost:8200", NEBULA_EDGE_KEY: "k".repeat(40),
      },
      url: `http://127.0.0.1:${APP_PORT}/api/health`,
      reuseExistingServer: false,
    },
    {
      command: `node edge/edge.mjs`,
      env: { PORT: "8200", HOST: "127.0.0.1", NEBULA_UPSTREAM: "http://127.0.0.1:8199", NEBULA_EDGE_KEY: "k".repeat(40) },
      url: `http://127.0.0.1:8200/__edge/health`,
      reuseExistingServer: false,
    },
  ],
});
