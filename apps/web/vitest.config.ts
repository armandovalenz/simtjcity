import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  define: {
    __SIMTJ_TEST_BUILD__: true,
    __SIMTJ_E2E_CLIENT_ID__: JSON.stringify(''),
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/dist-test/**', '**/*.browser.test.{ts,tsx}'],
    setupFiles: [
      fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url)),
      fileURLToPath(new URL('./vitest.setup.web.ts', import.meta.url)),
    ],
    environment: 'jsdom',
    watch: false,
    // Test-health: root `pnpm test` runs every workspace in parallel. Measured under
    // that load: first ESLint start in lint-fixtures, jsdom property suites 1.3-12 s under load; vitest's 5 s default
    // flaked. 30 s is ~3x+ the loaded worst case for tests without an explicit
    // timeout and still fails a stuck test. No assertion or run count changed.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
