// Source secret scan (Requirement 8.2). Scans apps/web sources for a committed tile key, an AWS
// access key or a client secret. Skips node_modules, build output and `*.fixture.*` files that hold
// synthetic keys. Exit code 1 on any finding.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SECRET_RULES, isFixtureFile, scanText } from './scan-rules.mjs';

const SCANNED_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.cjs',
  '.mts',
  '.json',
  '.html',
  '.css',
  '.md',
  '.yml',
  '.yaml',
]);
const SKIPPED_DIRECTORIES = (name) =>
  name === 'node_modules' || name.startsWith('dist') || name === '.git';

export function* walkSources(root) {
  for (const name of readdirSync(root)) {
    const full = join(root, name);
    if (statSync(full).isDirectory()) {
      if (!SKIPPED_DIRECTORIES(name)) yield* walkSources(full);
    } else {
      const dot = name.lastIndexOf('.');
      if (
        dot >= 0 &&
        SCANNED_EXTENSIONS.has(name.slice(dot).toLowerCase()) &&
        !isFixtureFile(name)
      ) {
        yield full;
      }
    }
  }
}

/** @returns {{ file: string, rule: string, offset: number }[]} */
export function scanSources(root) {
  const findings = [];
  for (const full of walkSources(root)) {
    const rel = relative(root, full).replaceAll('\\', '/');
    findings.push(...scanText(rel, readFileSync(full, 'utf8'), SECRET_RULES));
  }
  return findings;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const findings = scanSources(root);
  for (const f of findings)
    console.error(`scan-secrets: ${f.rule}: ${f.file} at offset ${String(f.offset)}`);
  if (findings.length > 0) process.exit(1);
  console.log('scan-secrets: no committed secrets found');
}
