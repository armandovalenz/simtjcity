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
  },
});
