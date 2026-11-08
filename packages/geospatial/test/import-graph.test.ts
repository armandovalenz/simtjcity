import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
const ALLOWED = new Set([
  '@simtj/contracts',
  'proj4',
  'geographiclib-geodesic',
  'fast-xml-parser',
  'zod',
]);
const FORBIDDEN_GLOBALS = [/\bprocess\b/, /\bwindow\b/, /\bdocument\b/, /\bfetch\b/];
const IMPORT_RE =
  /(?:^|[\s;])(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|[\s;])import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Tests, the node-only fixtures subpath, build-time tools and the testing subpath are outside the browser bundle. */
function isExcluded(file: string): boolean {
  const rel = relative(SRC, file).split('\\').join('/');
  return (
    rel.endsWith('.test.ts') ||
    rel === 'fixtures.ts' ||
    rel.startsWith('testing/') ||
    rel.startsWith('tools/')
  );
}

function listTs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? listTs(p) : p.endsWith('.ts') ? [p] : [];
  });
}

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

function specifiers(source: string): string[] {
  const out: string[] = [];
  for (const m of stripComments(source).matchAll(IMPORT_RE)) {
    const s = m[1] ?? m[2] ?? m[3] ?? m[4];
    if (s) out.push(s);
  }
  return out;
}

function packageName(spec: string): string {
  const parts = spec.split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? spec);
}

function findViolationsInSource(rel: string, source: string): string[] {
  const out: string[] = [];
  const code = stripComments(source);
  for (const re of FORBIDDEN_GLOBALS) {
    if (re.test(code)) out.push(`${rel}: forbidden global ${re.source}`);
  }
  for (const spec of specifiers(source)) {
    if (!spec.startsWith('.') && (spec.startsWith('node:') || !ALLOWED.has(packageName(spec)))) {
      out.push(`${rel}: forbidden import '${spec}'`);
    }
  }
  return out;
}

/** Walks the relative-import graph from the entries and collects violations. */
function walk(entries: string[]): string[] {
  const seen = new Set<string>();
  const violations: string[] = [];
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    violations.push(...findViolationsInSource(relative(SRC, file), source));
    for (const spec of specifiers(source)) {
      if (!spec.startsWith('.')) continue;
      const target = resolve(dirname(file), spec.replace(/\.js$/, '.ts'));
      if (!isExcluded(target)) queue.push(target);
    }
  }
  return violations;
}

describe('browser-safe import graph', () => {
  it('src/** imports only allowed packages and uses no node or browser globals', () => {
    const files = listTs(SRC).filter((f) => !isExcluded(f));
    expect(files.length).toBeGreaterThan(0);
    expect(walk(files)).toEqual([]);
  });

  it('detects forbidden imports and globals (detector self-check)', () => {
    const bad = [
      `import fs from 'node:fs';`,
      `const m = await import('@aws-sdk/client-s3');`,
      `import x from 'lodash';`,
      `const a = process.env.X;`,
      `await fetch('u');`,
    ].join('\n');
    const found = findViolationsInSource('bad.ts', bad);
    expect(found).toEqual(
      expect.arrayContaining([
        "bad.ts: forbidden import 'node:fs'",
        "bad.ts: forbidden import '@aws-sdk/client-s3'",
        "bad.ts: forbidden import 'lodash'",
        'bad.ts: forbidden global \\bprocess\\b',
        'bad.ts: forbidden global \\bfetch\\b',
      ]),
    );
    const ok = `import { z } from 'zod';\nimport type { A } from '@simtj/contracts';\nexport * from './a.js';`;
    expect(findViolationsInSource('ok.ts', ok)).toEqual([]);
    expect(packageName('@simtj/contracts/sub')).toBe('@simtj/contracts');
  });
});
