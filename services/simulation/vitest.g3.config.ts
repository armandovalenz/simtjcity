import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
// Gate G3 local test (task 19.7): runs the Python runner in Local_Runner_Mode with the real
// SUMO tools from the pinned wheel (needs `uv`), then verifies its outputs with the
// TypeScript Run_Finalizer logic. Environment-dependent; a missing tool fails, never skips.
export default defineConfig({
  test: {
    include: ['test/g3/**/*.local.test.ts'],
    exclude: ['**/node_modules/**'],
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    environment: 'node',
    watch: false,
    passWithNoTests: false,
    fileParallelism: false,
    testTimeout: 600_000,
    hookTimeout: 600_000,
  },
});
