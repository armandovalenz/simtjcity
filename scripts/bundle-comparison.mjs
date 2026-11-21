#!/usr/bin/env node
// Bundles the `comparison` Lambda for the Api_Stack (IR-014).
//
// `services/comparison` builds with plain `tsc`, which leaves `@simtj/contracts` and
// `zod` as bare imports that a Lambda zip does not contain. The Api_Stack takes its code
// from `services/comparison/dist/comparison` with handler `handler.handler`, so this
// script bundles `src/handler.ts` into `dist/comparison/handler.mjs`.
//
// esbuild is resolved from `services/api`, which already depends on it, so no root
// dependency is added. Run `pnpm install` first. Exit 0 on success, 1 on failure.
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entry = resolve(root, 'services/comparison/src/handler.ts');
const outDir = resolve(root, 'services/comparison/dist/comparison');

if (!existsSync(entry)) {
  console.error('bundle-comparison: services/comparison/src/handler.ts not found');
  process.exit(1);
}

const requireFromApi = createRequire(resolve(root, 'services/api/package.json'));
let esbuild;
try {
  esbuild = requireFromApi('esbuild');
} catch {
  console.error('bundle-comparison: esbuild not installed (run pnpm install)');
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
await esbuild.build({
  entryPoints: [entry],
  outfile: resolve(outDir, 'handler.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  // CJS deps (e.g. @smithy/node-http-handler) call require('node:https'); ESM has none.
  banner: {
    js: "import { createRequire as __simtjCreateRequire } from 'node:module'; const require = __simtjCreateRequire(import.meta.url);",
  },
  sourcemap: true,
  logLevel: 'warning',
});
console.log('bundle-comparison: wrote services/comparison/dist/comparison/handler.mjs');
