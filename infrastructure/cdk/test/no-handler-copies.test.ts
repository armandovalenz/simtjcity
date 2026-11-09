// Feature: infrastructure-security, task 21.3 — source scan: no handler copies.
//
// A filesystem scan over `infrastructure/cdk/` asserting that no Lambda /
// function handler source has been copied into the Infra_App. Handlers live in
// `services/*` and `apps/*`; the CDK app references their *build-output*
// directories only (design 19.4). The sole non-TypeScript source asset this
// package may carry is `lib/web/spa-rewrite.js`, the CloudFront viewer-request
// function.
//
// Concretely the scan asserts:
//   - No `.py` file anywhere under `infrastructure/cdk/` (no vendored Python
//     handler; SUMO and the AI runtimes live elsewhere).
//   - No `.js` / `.mjs` / `.cjs` file anywhere under `infrastructure/cdk/`
//     EXCEPT the one allowlisted `lib/web/spa-rewrite.js`.
//   - The CDK app's own `.ts` files (bin/, lib/, test/) are CDK app code, not
//     handlers, and are not flagged.
//
// Scan scope excludes generated and vendored trees — `node_modules/`,
// `cdk.out/`, `dist/`, `.ruff_cache/`, `.pytest_cache/` and dotfolders — which
// are not committed app source. The allowlist is a single explicit entry so a
// newly copied handler, in any supported language, fails the scan.
//
// If this scan finds a genuine stray handler, the test FAILS rather than
// widening the allowlist — a copied handler is a real 19.4 violation to remove.
//
// _Requirements: 19.4_

import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/** Absolute path to the CDK package root (`infrastructure/cdk`). */
const CDK_ROOT = fileURLToPath(new URL('..', import.meta.url));

/**
 * Directories never counted as committed app source: build output, installed
 * dependencies, tool caches and any dotfolder (e.g. `.git`). Anything inside
 * these is not a handler copy for 19.4 purposes.
 */
const EXCLUDED_DIRS = new Set([
  'node_modules',
  'cdk.out',
  'dist',
  'build',
  'coverage',
  '.git',
  '.ruff_cache',
  '.pytest_cache',
  '.hypothesis',
]);

/**
 * The single allowlisted non-TypeScript source asset: the CloudFront
 * viewer-request function. Path is relative to the CDK package root, with
 * forward slashes.
 */
const ALLOWED_NON_TS = new Set(['lib/web/spa-rewrite.js']);

/** Extensions that would indicate a handler/source file copied into the package. */
const HANDLER_EXTENSIONS = ['.py', '.js', '.mjs', '.cjs'] as const;

/**
 * Recursively list every file under `dir` (relative, forward-slashed paths from
 * the CDK root), skipping excluded directories and any dotfolder.
 */
function listAllFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      out.push(...listAllFiles(join(dir, entry.name)));
    } else {
      out.push(relative(CDK_ROOT, join(dir, entry.name)).split('\\').join('/'));
    }
  }
  return out;
}

/** Every committed file under `infrastructure/cdk/`, excluding build/vendored trees. */
const ALL_FILES = listAllFiles(CDK_ROOT);

/** True when `file` ends with one of the handler-source extensions. */
function isHandlerExtension(file: string): boolean {
  return HANDLER_EXTENSIONS.some((ext) => file.endsWith(ext));
}

describe('no-handler-copies source scan (19.4)', () => {
  it('scans a non-empty committed file set', () => {
    expect(ALL_FILES.length).toBeGreaterThan(0);
    // Sanity: the allowlisted CloudFront function is present and reachable.
    expect(ALL_FILES).toContain('lib/web/spa-rewrite.js');
  });

  it('contains no .py handler file anywhere under infrastructure/cdk', () => {
    const pyFiles = ALL_FILES.filter((f) => f.endsWith('.py'));
    expect(pyFiles).toEqual([]);
  });

  it('contains no .js/.mjs/.cjs file except the allowlisted spa-rewrite.js', () => {
    const offenders = ALL_FILES.filter(
      (f) =>
        (f.endsWith('.js') || f.endsWith('.mjs') || f.endsWith('.cjs')) && !ALLOWED_NON_TS.has(f),
    );
    expect(offenders).toEqual([]);
  });

  it('carries exactly one allowlisted non-TypeScript source asset', () => {
    const nonTsSource = ALL_FILES.filter(isHandlerExtension);
    expect(new Set(nonTsSource)).toEqual(ALLOWED_NON_TS);
  });
});
