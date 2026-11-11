import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    environment: 'node',
    watch: false,
    // Test-health: root `pnpm test` runs every workspace in parallel. Measured under
    // that load: bound-fixtures generation 12.6 s and invalid-fixture suite 2.4 s under load (alone <1 s); vitest's 5 s default
    // flaked. 30 s is ~3x+ the loaded worst case for tests without an explicit
    // timeout and still fails a stuck test. No assertion or run count changed.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
