import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['lib/**/*.test.ts', 'test/**/*.test.ts'],
    setupFiles: [fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url))],
    globalSetup: [fileURLToPath(new URL('./test/global-tmpdir.ts', import.meta.url))],
    environment: 'node',
    watch: false,
    // CDK whole-app synth tests (observability alarm plane, synth-scan,
    // role-policies) build and synthesize every stack of the Infra_App for both
    // Environments; under parallel load these legitimately exceed vitest's 5s
    // default per-test timeout. 30s gives the heavy synth tests headroom while
    // still failing fast on a genuinely stuck synth.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
