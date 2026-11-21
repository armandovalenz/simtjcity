// Default-demand path: new study area -> default demand READY -> "Preparación del área" panel.
// Single worker, serial, no retries: a retry would hide a flaky chain, which is a finding.
// The Local_Stack is started by the worker-scoped fixture in default-demand/fixtures.ts.
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'default-demand',
  testMatch: ['*.spec.ts'],
  outputDir: '.output/playwright-default-demand',
  retries: 0,
  workers: 1,
  fullyParallel: false,
  forbidOnly: true,
  timeout: 15 * 60 * 1000,
  reporter: [['list']],
  globalTeardown: './default-demand/teardown.ts',
  use: {
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'es-MX',
    ignoreHTTPSErrors: true,
    launchOptions: {
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
    viewport: { width: 1440, height: 900 },
  },
});
