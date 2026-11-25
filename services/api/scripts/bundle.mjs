// Bundles one Lambda handler per row of the design "Function map"
// (scripts/function-map.json): src/handlers/<componentId>.ts becomes
// dist/<componentId>/index.mjs. A missing handler file fails the build.
import { existsSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';
const HANDLERS_DIR = new URL('../src/handlers/', import.meta.url);
const OUT_DIR = new URL('../dist/', import.meta.url);
const componentIds = JSON.parse(
  readFileSync(new URL('./function-map.json', import.meta.url), 'utf8'),
);
for (const id of componentIds) {
  const entry = new URL(`${id}.ts`, HANDLERS_DIR);
  if (!existsSync(entry)) throw new Error(`Function map row has no handler file: ${id}`);
  await build({
    entryPoints: [entry.pathname],
    outfile: new URL(`${id}/index.mjs`, OUT_DIR).pathname,
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    sourcemap: true,
    // CJS dependencies (e.g. @smithy/node-http-handler) call require() on node builtins.
    banner: {
      js: "import { createRequire as __simtjCreateRequire } from 'node:module'; const require = __simtjCreateRequire(import.meta.url);",
    },
    // Lambda's nodejs24.x runtime provides AWS SDK v3, but a bundled copy keeps versions pinned.
    logLevel: 'warning',
  });
}
console.log(`bundled ${String(componentIds.length)} handler(s)`);
