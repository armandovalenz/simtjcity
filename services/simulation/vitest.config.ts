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
  },
});
