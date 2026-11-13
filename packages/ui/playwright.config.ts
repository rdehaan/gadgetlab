import { defineConfig, devices } from '@playwright/test';

// The tests run against the production build (`vite build` first), served
// twice: at the root by `vite preview`, and under a subdirectory by a plain
// static server, to check that nothing assumes the site root (spec §10).
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'pnpm exec vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173/',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'node e2e/serve-subdir.mjs 4174 /sub/gadgetlab/',
      url: 'http://localhost:4174/sub/gadgetlab/',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
