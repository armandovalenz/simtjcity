// Ambient pedestrians with and without sidewalks (sidewalk-geometry E-1). Local fixtures only: no
// Docker, no AWS. The web test build is served over TLS and every API and artifact call is answered in
// the spec itself (labeled SUBSTITUTED there). Single worker, no retries: a retry would hide flakiness.
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'playback',
  testMatch: ['*.spec.ts'],
  outputDir: '.output/playwright-playback-sidewalks',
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
    launchOptions: {
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
    viewport: { width: 1440, height: 900 },
  },
});
