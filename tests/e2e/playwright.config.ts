import { defineConfig } from '@playwright/test';

const ciEnabled = (process.env['CI'] ?? '') !== '';

export default defineConfig({
  testDir: '.', // resolves to tests/e2e (10.1)
  forbidOnly: ciEnabled, // 10.3
  retries: 0,
  reporter: 'list',
  projects: [], // integrated-e2e adds browser projects
});
