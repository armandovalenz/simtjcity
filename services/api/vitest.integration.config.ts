import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
// Environment-dependent suite: needs DynamoDB Local and MinIO
// (test/local/compose.yaml). Endpoints come from AWS_ENDPOINT_URL_DYNAMODB and
// AWS_ENDPOINT_URL_S3; the defaults below are the compose ports on 127.0.0.1.
// The credentials are emulator-only dummies. Unreachable emulators fail the run
// in global setup with a clear message; nothing is skipped.
// Defaults apply to this process (global setup) and, inherited, to the workers.
process.env['AWS_ENDPOINT_URL_DYNAMODB'] ??= 'http://127.0.0.1:18000';
process.env['AWS_ENDPOINT_URL_S3'] ??= 'http://127.0.0.1:19000';
process.env['AWS_ACCESS_KEY_ID'] ??= 'simtjlocal';
process.env['AWS_SECRET_ACCESS_KEY'] ??= 'simtjlocalsecret';
process.env['AWS_REGION'] ??= 'us-east-1';

export default defineConfig({
  test: {
    include: ['test/**/*.integration.test.ts'],
    globalSetup: [fileURLToPath(new URL('./test/local/global-setup.ts', import.meta.url))],
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    environment: 'node',
    watch: false,
    passWithNoTests: false,
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});
