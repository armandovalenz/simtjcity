import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: [
      {
        find: 'node:crypto',
        replacement: fileURLToPath(new URL('./browser-shims/node-crypto.ts', import.meta.url)),
      },
    ],
  },
  plugins: [react(), tailwindcss()],
  define: {
    __SIMTJ_TEST_BUILD__: true,
    __SIMTJ_E2E_CLIENT_ID__: JSON.stringify(''),
  },
  test: {
    include: ['src/**/*.browser.test.{ts,tsx}', 'test/**/*.browser.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/dist-test/**'],
    setupFiles: [
      fileURLToPath(new URL('./vitest.setup.browser.ts', import.meta.url)),
      fileURLToPath(new URL('../../vitest.setup.ts', import.meta.url)),
      fileURLToPath(new URL('./vitest.setup.web.ts', import.meta.url)),
    ],
    watch: false,
    browser: {
      enabled: true,
      headless: true,
      // MapLibre v6 needs WebGL2; software rendering keeps it available without a GPU (8.1).
      provider: playwright({
        launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
      }),
      // The layout test measures at 1,280 x 800 CSS pixels (15.19).
      viewport: { width: 1280, height: 800 },
      instances: [{ browser: 'chromium' }],
    },
  },
});
