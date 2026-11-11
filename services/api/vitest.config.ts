import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    exclude: ['**/*.integration.test.ts', '**/node_modules/**'],
    setupFiles: [
      fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url)),
      fileURLToPath(new URL('./test/support/log-scan.setup.ts', import.meta.url)),
    ],
    environment: 'node',
    watch: false,
    // Test-health: root `pnpm test` runs every workspace in parallel. Measured under
    // that load: property suites 2.5-3.9 s under load, flaked at 5 s in full-monorepo runs; vitest's 5 s default
    // flaked. 30 s is ~3x+ the loaded worst case for tests without an explicit
    // timeout and still fails a stuck test. No assertion or run count changed.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
