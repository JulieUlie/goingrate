import { defineConfig, devices } from '@playwright/test';

// Local: starts `wrangler dev` on port 8134. Live: BASE_URL=https://goingrate.julietous.workers.dev npm test
const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8134';
const local = !process.env.BASE_URL;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  retries: local ? 0 : 1,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure' },
  expect: { timeout: local ? 5000 : 10000 },
  projects: [
    { name: 'api', testMatch: /api\.spec\.ts/ },
    { name: 'score', testMatch: /(score|batch)\.spec\.ts/ },
    { name: 'desktop', testMatch: /[\\/](ui|site)\.spec\.ts/, use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 860 } } },
    { name: 'tablet', testMatch: /responsive\.spec\.ts/, use: { ...devices['Desktop Chrome'], viewport: { width: 820, height: 1100 }, hasTouch: true } },
    { name: 'phone', testMatch: /responsive\.spec\.ts/, use: { ...devices['Pixel 7'] } },
    // Screen formats: the most used phones, tablets and desktop screens (tests/formats/formats.ts), in Chromium.
    { name: 'formats', testDir: './tests/formats' },
    // Browser extension (extension/): loads it unpacked into Chromium; synthetic pages and a mocked API, no server needed.
    { name: 'extension', testMatch: /extension\.spec\.ts/ },
  ],
  webServer: local ? {
    // Seed the local KV with the test fixture (two real-shaped listings), then start the Worker.
    command: 'npx wrangler kv key put live --binding LIVE --path tests/fixtures/live.json --local && npx wrangler dev --port 8134 --ip 127.0.0.1',
    url: 'http://127.0.0.1:8134/api/meta',
    reuseExistingServer: true,
    timeout: 120_000,
  } : undefined,
});
