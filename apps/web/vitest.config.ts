import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';

const FEATURES = ['editor', 'playback', 'realtime', 'comparison'];
const STUB_PREFIX = '\0simtj-missing-feature:';

/**
 * Unit tests only: `src/app/features/registry.ts` holds `import('../../features/<name>')`, and a
 * Feature_Module's `index.tsx` may not have merged yet. Until it does, resolve that import to an
 * empty stub (no `createRealtimeController`, so the Realtime_Host check of WS-16 rejects it). Once
 * the real entry exists this plugin does nothing. `vite build` has no such stub and fails, on purpose.
 */
function missingFeatureStub(): Plugin {
  return {
    name: 'simtj-missing-feature-stub',
    enforce: 'pre',
    resolveId(source) {
      const match = /(?:^|\/)features\/([a-z]+)\/?$/.exec(source);
      const name = match?.[1];
      if (name === undefined || !FEATURES.includes(name)) return null;
      const entry = fileURLToPath(new URL(`./src/features/${name}/index.tsx`, import.meta.url));
      return existsSync(entry) ? null : `${STUB_PREFIX}${name}`;
    },
    load(id) {
      return id.startsWith(STUB_PREFIX)
        ? 'export default function MissingFeature() { return null; }'
        : null;
    },
  };
}

export default defineConfig({
  plugins: [missingFeatureStub(), react()],
  define: {
    __SIMTJ_TEST_BUILD__: true,
    __SIMTJ_E2E_CLIENT_ID__: JSON.stringify(''),
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'test/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/dist-test/**', '**/*.browser.test.{ts,tsx}'],
    setupFiles: [
      fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url)),
      fileURLToPath(new URL('./vitest.setup.web.ts', import.meta.url)),
    ],
    environment: 'jsdom',
    watch: false,
  },
});
