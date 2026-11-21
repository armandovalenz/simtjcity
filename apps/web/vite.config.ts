import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const testBuild = process.env['SIMTJ_TEST_BUILD'] === '1';
const localConfigPath = fileURLToPath(new URL('./config.local.json', import.meta.url));

/**
 * Dev-only: serves /config.json from the git-ignored config.local.json.
 * Nothing is placed in public/, so no config ever reaches dist/ (WS-12, 13.4).
 * A missing file answers 404, never index.html.
 */
function devRuntimeConfig(): Plugin {
  return {
    name: 'simtj-dev-runtime-config',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/config.json', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        if (!existsSync(localConfigPath)) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader('Content-Type', 'application/json');
        res.end(readFileSync(localConfigPath));
      });
    },
  };
}

export default defineConfig({
  resolve: {
    alias: [
      {
        find: 'node:crypto',
        replacement: fileURLToPath(new URL('./browser-shims/node-crypto.ts', import.meta.url)),
      },
    ],
  },
  plugins: [react(), tailwindcss(), devRuntimeConfig()],
  define: {
    __SIMTJ_TEST_BUILD__: JSON.stringify(testBuild),
    __SIMTJ_E2E_CLIENT_ID__: JSON.stringify(process.env['SIMTJ_E2E_CLIENT_ID'] ?? ''),
  },
  build: {
    sourcemap: false,
    assetsDir: 'assets',
    manifest: true,
    target: 'es2022',
    outDir: testBuild ? 'dist-test' : 'dist',
  },
});
