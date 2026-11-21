import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';
import { LocalConfigSchema } from './src/local/model.js';

const local = LocalConfigSchema.parse(
  JSON.parse(readFileSync(fileURLToPath(new URL('./config/local.json', import.meta.url)), 'utf8')),
);
const cloud = process.env['SIMTJ_E2E_MODE'] === 'cloud';
const webOrigin = `https://127.0.0.1:${String(local.ports['web'])}`;

export default defineConfig({
  testDir: '.',
  testMatch: ['**/*.spec.ts'],
  testIgnore: ['src/**', 'node_modules/**', '.output/**'],
  outputDir: '.output/playwright',
  retries: 1, // 12.5
  workers: 1,
  fullyParallel: false, // E2E-14
  forbidOnly: true,
  reporter: [['list'], ['./src/evidence/reporter.ts']],
  globalSetup: './global-setup.ts',
  globalTeardown: './global-teardown.ts',
  use: {
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'en-US',
    ignoreHTTPSErrors: !cloud,
    baseURL: webOrigin,
  },
  projects: [
    { name: 'checks', testMatch: ['auth/*.spec.ts', 'lint/*.spec.ts'], teardown: 'cleanup' },
    {
      name: 'slice',
      testMatch: ['slice/mvp-exit.spec.ts'],
      dependencies: ['checks'],
      timeout: (cloud ? 9000 : local.projectTimeoutsSeconds.slice) * 1000,
    },
    {
      name: 'paths',
      testMatch: ['negative/*.spec.ts', 'rbac/*.spec.ts', 'truthfulness/*.spec.ts'],
      dependencies: ['slice'],
      timeout: local.projectTimeoutsSeconds.paths * 1000,
    },
    { name: 'a11y', testMatch: ['a11y/*.spec.ts'], dependencies: ['checks'] },
    { name: 'editor-kbd', testMatch: ['editor/*.spec.ts'], dependencies: ['checks'] },
    { name: 'fallback', testMatch: ['fallback/precomputed-replay.spec.ts'], dependencies: ['slice'] },
    { name: 'admin-delete', testMatch: ['cleanup/ui-delete.spec.ts'], dependencies: ['paths'] },
    { name: 'cleanup', testMatch: ['cleanup/cleanup.spec.ts'], timeout: local.cleanupDeletionBoundSeconds * 1000 },
  ],
});
