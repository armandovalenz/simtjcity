import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: { include: ['src/**/*.substitutes.test.ts'], environment: 'node', watch: false, testTimeout: 180000, hookTimeout: 180000, fileParallelism: false },
});
