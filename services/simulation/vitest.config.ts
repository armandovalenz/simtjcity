import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // `*.local.test.ts` run real SUMO through the Python runner: `pnpm test:g3`.
    exclude: ['**/*.ddb.test.ts', '**/*.local.test.ts', '**/node_modules/**'],
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    environment: 'node',
    watch: false,
    // Test-health: root `pnpm test` runs every workspace in parallel. Measured under
    // that load: lifecycle-idempotency Property 31 timed out at 5 s (3.2 s in a passing loaded run); vitest's 5 s default
    // flaked. 30 s is ~3x+ the loaded worst case for tests without an explicit
    // timeout and still fails a stuck test. No assertion or run count changed.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
