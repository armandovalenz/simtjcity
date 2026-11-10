// @vitest-environment node
// Static checks (design "Static checks", tasks 1.4): model purity (3.7) and storage bans (11.4).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
const THIS_FILE = 'static-checks.test.ts';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const isTestOrFixture = (rel: string): boolean =>
  /\.test\.tsx?$/.test(rel) || rel.split('/').includes('testing') || rel === THIS_FILE;

const sources = walk(ROOT)
  .map((full) => ({ rel: relative(ROOT, full).split('\\').join('/'), full }))
  .filter(({ rel }) => /\.(ts|tsx)$/.test(rel) && !isTestOrFixture(rel));

const IMPORT_RE =
  /(?:import|export)\s[^'"]*?from\s+['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const ALLOWED_MODEL_PACKAGES = new Set(['@simtj/contracts', '@simtj/realtime/topics', 'zod']);

describe('features/realtime static checks', () => {
  it('model/ files import only contracts, the topics subpath, zod, shared run-state types or siblings (3.7)', () => {
    const violations: string[] = [];
    for (const { rel, full } of sources.filter(({ rel }) => rel.startsWith('model/'))) {
      const text = readFileSync(full, 'utf8');
      for (const m of text.matchAll(IMPORT_RE)) {
        const spec = m[1] ?? m[2] ?? '';
        const sibling = spec.startsWith('./') && !spec.slice(2).includes('/');
        const sharedTypesOnly = spec === '../../../shared/events/run-state-snapshot';
        if (!ALLOWED_MODEL_PACKAGES.has(spec) && !sibling && !sharedTypesOnly) {
          violations.push(`${rel}: ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('no file references browser storage or cookies (11.4)', () => {
    const banned = /\b(localStorage|sessionStorage|indexedDB)\b|document\.cookie/;
    const violations = sources
      .filter(({ full }) => banned.test(readFileSync(full, 'utf8')))
      .map(({ rel }) => rel);
    expect(violations).toEqual([]);
  });

  it('scans at least the entry module (the scan is not vacuous)', () => {
    expect(sources.map(({ rel }) => rel)).toContain('index.tsx');
  });
});
