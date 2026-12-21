import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e', fullyParallel: true, workers: 3, timeout: 30_000, reporter: 'list', outputDir: 'test-results',
  use: { baseURL: 'http://localhost:3199', locale: 'tr-TR', timezoneId: 'America/New_York', trace: 'off' },
  projects: [{ name: 'masaustu', use: { viewport: { width: 1440, height: 900 } } }, { name: 'mobil', use: { ...devices['Pixel 7'], locale: 'tr-TR' }, grep: /@mobil/ }],
  webServer: { command: 'node --disable-warning=ExperimentalWarning tests/e2e/server.ts', url: 'http://localhost:3199/healthz', reuseExistingServer: false },
});
