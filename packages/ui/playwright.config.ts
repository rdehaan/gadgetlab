import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

// The tests run against the production build (`vite build` first), served
// three times: at the root by `vite preview`; under a subdirectory by a plain
// static server, to check that nothing assumes the site root (spec §10); and
// as the release archive, zipped, unzipped and served with
// `python3 -m http.server`, as the README tells people to (the `archive`
// project, which runs the gallery tests only).
const ARCHIVE_DIR = join(tmpdir(), 'gadgetlab-archive-test');
const VERSION = /VERSION = '([^']+)'/.exec(
  readFileSync(new URL('../core/src/version.ts', import.meta.url), 'utf8'),
)![1];
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:4173/' },
    },
    {
      name: 'archive',
      testMatch: /gallery\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:4175/' },
    },
  ],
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
    {
      command:
        `node ../../scripts/release-archive.mjs --out ${ARCHIVE_DIR} --extract ${ARCHIVE_DIR} && ` +
        `python3 -m http.server 4175 --directory ${ARCHIVE_DIR}/gadgetlab-${VERSION} 2>/dev/null`,
      url: 'http://localhost:4175/',
      reuseExistingServer: false,
    },
  ],
});
