import { defineConfig } from '@playwright/test';

const chromeChannel = process.env.PLAYWRIGHT_CHROME_CHANNEL ?? 'chrome';

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    channel: chromeChannel,
    launchOptions: {
      headless: true,
    },
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'pnpm exec tsx tests/e2e/e2e-server.ts',
      url: 'http://127.0.0.1:4317/api/v1/health',
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: 'pnpm --filter @aristotle/web-ui dev',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
