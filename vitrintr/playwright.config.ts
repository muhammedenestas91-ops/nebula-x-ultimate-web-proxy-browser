import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT || 8091);
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, locale: 'tr-TR', timezoneId: 'Europe/Istanbul', trace: 'off' },
  webServer: {
    // Derlenmiş istemci gerekir: önce npm run build
    command: 'node --import tsx --disable-warning=ExperimentalWarning tests/e2e/server.ts',
    url: `http://localhost:${PORT}/`, reuseExistingServer: false, timeout: 60_000, stdout: 'pipe',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
