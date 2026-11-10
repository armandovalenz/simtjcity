// Bundle check (Requirements 4.1, 8.2, 8.3, 13.4, 13.5, 16.2, 16.3). Runs after `vite build`.
//   node scripts/check-bundle.mjs                       scans dist/ with every rule
//   node scripts/check-bundle.mjs --test-build          scans dist-test/ without SESSION_HOOK and TEST_BUILD_FLAG
//   node scripts/check-bundle.mjs --dir <path>          scans another directory (used by the tests)
// Exit code 1 on any finding, on dist/config.json, or when a Feature_Module is not its own chunk.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ALL_RULES,
  TEST_BUILD_ONLY_RULES,
  applyAllowlist,
  isConfigFile,
  scanText,
} from './scan-rules.mjs';

export const FEATURE_NAMES = ['editor', 'playback', 'realtime', 'comparison'];
const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.json',
  '.svg',
  '.txt',
  '.map',
  '.webmanifest',
]);
const scriptDir = dirname(fileURLToPath(import.meta.url));

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) yield* walk(full);
    else yield full;
  }
}

function extensionOf(path) {
  const dot = path.lastIndexOf('.');
  return dot < 0 ? '' : path.slice(dot).toLowerCase();
}

/** Each `src/features/<name>/index.tsx` must be a dynamic entry with its own chunk file (4.1). */
export function checkFeatureChunks(manifest, sourceExists = () => true) {
  const errors = [];
  const files = new Map();
  for (const name of FEATURE_NAMES) {
    const key = `src/features/${name}/index.tsx`;
    const entry = manifest[key];
    // A Feature_Module whose entry file has not merged is served by the registry's
    // "not available" state, so there is no chunk to check (only with --allow-missing-features).
    if (entry === undefined && !sourceExists(name)) continue;
    if (entry === undefined) {
      errors.push(`FEATURE_NOT_IN_MANIFEST: ${key}`);
    } else if (entry.isDynamicEntry !== true) {
      errors.push(`FEATURE_NOT_DYNAMIC_ENTRY: ${key}`);
    } else if (typeof entry.file === 'string') {
      const other = files.get(entry.file);
      if (other !== undefined)
        errors.push(`FEATURE_CHUNKS_MERGED: ${key} shares ${entry.file} with ${other}`);
      files.set(entry.file, key);
    }
  }
  return errors;
}

/**
 * @param {{ dir: string, testBuild?: boolean, allowlist?: readonly object[],
 *   sourceExists?: (name: string) => boolean }} options
 * @returns {string[]} one line per problem; empty means the tree is clean
 */
export function checkBundle({ dir, testBuild = false, allowlist = [], sourceExists }) {
  const errors = [];
  if (!existsSync(dir)) return [`BUILD_DIR_MISSING: ${dir}`];
  const rules = ALL_RULES.filter((r) => !(testBuild && TEST_BUILD_ONLY_RULES.includes(r)));
  for (const full of walk(dir)) {
    const rel = relative(dir, full).replaceAll('\\', '/');
    if (isConfigFile(rel)) errors.push(`CONFIG_FILE: ${rel}`);
    if (!TEXT_EXTENSIONS.has(extensionOf(full))) continue;
    const findings = applyAllowlist(scanText(rel, readFileSync(full, 'utf8'), rules), allowlist);
    for (const f of findings) errors.push(`${f.rule}: ${f.file} at offset ${String(f.offset)}`);
  }
  const manifestPath = join(dir, '.vite', 'manifest.json');
  if (!existsSync(manifestPath)) {
    errors.push('MANIFEST_MISSING: .vite/manifest.json');
  } else {
    try {
      errors.push(
        ...checkFeatureChunks(JSON.parse(readFileSync(manifestPath, 'utf8')), sourceExists),
      );
    } catch {
      errors.push('MANIFEST_INVALID: .vite/manifest.json');
    }
  }
  return errors;
}

function main(argv) {
  const testBuild = argv.includes('--test-build');
  const dirFlag = argv.indexOf('--dir');
  const dir =
    dirFlag >= 0 && argv[dirFlag + 1] !== undefined
      ? argv[dirFlag + 1]
      : join(scriptDir, '..', testBuild ? 'dist-test' : 'dist');
  const allowlistPath = join(scriptDir, 'bundle-allowlist.json');
  const allowlist = existsSync(allowlistPath)
    ? (JSON.parse(readFileSync(allowlistPath, 'utf8')).entries ?? [])
    : [];
  const sourceExists = argv.includes('--allow-missing-features')
    ? (name) => existsSync(join(scriptDir, '..', 'src', 'features', name, 'index.tsx'))
    : undefined;
  const errors = checkBundle({ dir, testBuild, allowlist, sourceExists });
  for (const line of errors) console.error(`check-bundle: ${line}`);
  if (errors.length > 0) {
    console.error(`check-bundle: ${String(errors.length)} problem(s) in ${dir}`);
    process.exit(1);
  }
  console.log(`check-bundle: ${dir} is clean`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
