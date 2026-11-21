#!/usr/bin/env node
// Bundles the `iot-authorizer` Lambda for the Realtime_Stack.
//
// `services/realtime` builds with plain `tsc`, which leaves `@simtj/contracts`,
// `aws-jwt-verify` and the AWS SDK as bare imports a Lambda zip does not contain. The
// Realtime_Stack takes its code from `services/realtime/dist/iot-authorizer` with handler
// `index.handler`, so this bundles `src/authorizer/lambda.ts` into
// `dist/iot-authorizer/index.mjs`. esbuild is resolved from `services/api`.
import { existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const entry = resolve(root, 'services/realtime/src/authorizer/lambda.ts');
const outDir = resolve(root, 'services/realtime/dist/iot-authorizer');
if (!existsSync(entry)) {
  console.error('bundle-iot-authorizer: services/realtime/src/authorizer/lambda.ts not found');
  process.exit(1);
}
let esbuild;
try {
  esbuild = createRequire(resolve(root, 'services/api/package.json'))('esbuild');
} catch {
  console.error('bundle-iot-authorizer: esbuild not installed (run pnpm install)');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
await esbuild.build({
  entryPoints: [entry],
  outfile: resolve(outDir, 'index.mjs'),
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
console.log('bundle-iot-authorizer: wrote services/realtime/dist/iot-authorizer/index.mjs');
