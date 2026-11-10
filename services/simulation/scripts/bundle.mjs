// Bundles one Lambda handler per component ID (design "Package layout"):
// src/handlers/<componentId>.ts becomes dist/<componentId>/index.mjs for nodejs24.x on arm64.
// A missing handler file fails the build.
import { existsSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';

const HANDLERS_DIR = new URL('../src/handlers/', import.meta.url);
const DEFAULT_OUT_DIR = new URL('../dist/', import.meta.url);

export const componentIds = JSON.parse(
  readFileSync(new URL('./function-map.json', import.meta.url), 'utf8'),
);

/** Builds every handler into `outDir` (a URL ending in `/`). */
export async function bundleHandlers(outDir = DEFAULT_OUT_DIR) {
  for (const id of componentIds) {
    const entry = new URL(`${id}.ts`, HANDLERS_DIR);
    if (!existsSync(entry)) throw new Error(`Function map row has no handler file: ${id}`);
    await build({
      entryPoints: [entry.pathname],
      outfile: new URL(`${id}/index.mjs`, outDir).pathname,
      bundle: true,
      platform: 'node',
      target: 'node24',
      format: 'esm',
      sourcemap: true,
      // A bundled copy of the AWS SDK keeps its version pinned. CommonJS dependencies inside an
      // ES module bundle need `require`.
      banner: {
        js: "import { createRequire as __simtjCreateRequire } from 'node:module'; const require = __simtjCreateRequire(import.meta.url);",
      },
      logLevel: 'warning',
    });
  }
  return componentIds;
}

if (import.meta.url === new URL(process.argv[1] ?? '', 'file://').href) {
  const built = await bundleHandlers();
  console.log(`bundled ${String(built.length)} handler(s)`);
}
