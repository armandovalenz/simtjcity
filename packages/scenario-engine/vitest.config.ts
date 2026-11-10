import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    environment: 'node',
    watch: false,
    // Measured: purity-lint cold start is ~1.4 s alone but exceeded the 5 s
    // default (file took 6.5 s) when root `pnpm test` runs workspaces in
    // parallel. 30 s gives ~4x headroom over the loaded measurement; no
    // assertion is weakened.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
