import { defineConfig, devices } from '@playwright/test';

// End-to-end tests drive the built site, served with the headers it ships with (apps/web/public/_headers),
// in Chromium, Firefox and WebKit (the engine of Safari). Run them with `pnpm e2e`.
// Browsers are kept inside the project: set PLAYWRIGHT_BROWSERS_PATH=./.local/browsers when installing.
const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
  timeout: 480_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // A click that cannot happen fails in a minute, not when the whole test runs out of time.
    actionTimeout: 60_000,
  },
  webServer: {
    command: `node scripts/prepare-engine.mjs && node_modules/.bin/vite build apps/web && node_modules/.bin/vite preview apps/web --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 300_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
