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
    //
    // Wave 4: `pnpm test` runs every workspace at once, and the nag test (3 s alone,
    // 64 s for the file under that load) timed out at 30 s once. 120 s still fails a
    // stuck synth, and the cost is only paid on a loaded machine.
    testTimeout: 120000,
    hookTimeout: 120000,
  },
});
