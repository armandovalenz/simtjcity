// Spín proposal slice (ai-planning-agent task 21). Local fixtures only: no Docker, no AWS, no Bedrock.
// Project `local`: the web test build in Chromium against the substituted backend in
// helper-proposals/backend.ts. Project `live`: the environment-dependent test, skipped unless the
// cloud-mode approval variables and the SIMTJ_E2E_HELPER_LIVE_* variables are set (see README).
// Single worker, no retries: a retry would hide flakiness.
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'helper-proposals',
  testMatch: ['*.spec.ts'],
  outputDir: '.output/playwright-helper-proposals',
  retries: 0,
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  timeout: 120_000,
  reporter: [['list']],
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-US',
    ignoreHTTPSErrors: true,
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    { name: 'local', testMatch: ['helper-proposals.spec.ts'] },
    { name: 'live', testMatch: ['helper-proposals.live.spec.ts'] },
  ],
});
