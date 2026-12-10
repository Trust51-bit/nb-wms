import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const PORT = 8431;
const BASE_URL = `http://127.0.0.1:${PORT}`;
// A fresh demo database per run, so every run starts from the same seeded data.
const demoDir = mkdtempSync(join(tmpdir(), 'nbwms-e2e-'));

export default defineConfig({
  testDir: 'apps/web/e2e',
  // The tests share one server and one database, and some of them write: run them in order.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: BASE_URL,
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `node apps/server/bin/nbwms.mjs demo --no-browser --porta ${PORT}`,
    url: `${BASE_URL}/`,
    env: { NBWMS_DEMO_DIR: demoDir },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
