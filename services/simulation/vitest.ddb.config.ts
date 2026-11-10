import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
// Environment-dependent suite: needs DynamoDB Local (test/local/compose.yaml) at
// DYNAMODB_LOCAL_ENDPOINT. An unset or unreachable endpoint fails the run in global
// setup with "DynamoDB Local endpoint missing"; nothing is skipped.
export default defineConfig({
  test: {
    include: ['src/**/*.ddb.test.ts', 'test/**/*.ddb.test.ts'],
    exclude: ['**/node_modules/**'],
    globalSetup: [fileURLToPath(new URL('./test/local/global-setup.ts', import.meta.url))],
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    environment: 'node',
    watch: false,
    passWithNoTests: false,
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
