// @vitest-environment node
// Task 19.10: static checks over the feature source (Requirements 13.1, 15.1, 15.2, 17.25, 18.23).
// Each rule names what it forbids; a violation lists the file and line.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const FEATURE = new URL('.', import.meta.url).pathname;
const ENGINE = new URL('../../../../../packages/scenario-engine/src/', import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.|\.bench\./.test(name) ? [path] : [];
  });
}

/** Source with comments removed, so a rule never matches its own explanation. */
function code(path: string): string {
  return readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

function violations(
  paths: readonly string[],
  pattern: RegExp,
  allow: (rel: string) => boolean = () => false,
): string[] {
  const out: string[] = [];
  for (const path of paths) {
    const rel = relative(FEATURE, path);
    if (allow(rel)) continue;
    code(path)
      .split('\n')
      .forEach((line, i) => {
        if (pattern.test(line)) out.push(`${rel}:${String(i + 1)}: ${line.trim()}`);
      });
  }
  return out;
}

// `testing/` holds test-only harnesses (labeled fakes); production source is everything else.
const SRC = files(FEATURE).filter(
  (p) => !relative(FEATURE, p).startsWith('testing/') && !p.includes('/map/testing/'),
);
const ENGINE_SRC = files(ENGINE);

describe('Feature: 2d-editor static checks (task 19.10)', () => {
  it('scans the feature and the engine', () => {
    expect(SRC.length).toBeGreaterThan(40);
    expect(ENGINE_SRC.length).toBeGreaterThan(5);
  });

  it('calls fetch( only in session/effect-runner.ts (13.1)', () => {
    expect(violations(SRC, /\bfetch\(/, (rel) => rel === 'session/effect-runner.ts')).toEqual([]);
  });

  it('reads no role from route params, storage or a response body (15.1)', () => {
    expect(
      violations(
        SRC,
        /get\(\s*['"]role['"]\s*\)|Storage\.[a-zA-Z]+\([^)]*role|cognito:groups|\.data\)?\.role\b/i,
      ),
    ).toEqual([]);
  });

  it('declares no grant table and copies no PERMISSION_MATRIX (15.2)', () => {
    expect(
      violations(
        SRC,
        /PERMISSION_MATRIX|['"]simtj-(admin|scenario-admin|scenario-runner|player)['"]\s*:/,
      ),
    ).toEqual([]);
  });

  it('declares no operation target key or merge rule and concatenates no preview operations (17.25)', () => {
    const decl =
      /function\s+(operationTargetKey|mergeCandidateOperations)\b|(const|let|var)\s+(operationTargetKey|mergeCandidateOperations)\s*=/;
    expect(violations([...SRC, ...ENGINE_SRC], decl)).toEqual([]);
    const concat = /operations:\s*\[\s*\.\.\.|operations\.concat\(/;
    expect(
      violations(
        SRC.filter((p) => p.includes('/proposals/')),
        concat,
      ),
    ).toEqual([]);
  });

  it('uses the Box_Validator from @simtj/geospatial and declares none of its own (18.23)', () => {
    expect(
      violations(SRC, /function\s+(validateStudyAreaBox|isAxisAlignedBox|geodesicAreaKm2)\b/),
    ).toEqual([]);
    const users = SRC.filter((p) => code(p).includes('validateStudyAreaBox('));
    expect(users.length).toBeGreaterThan(0);
    for (const p of users)
      expect(code(p), relative(FEATURE, p)).toMatch(
        /import\s*\{[^}]*validateStudyAreaBox[^}]*\}\s*from\s*'@simtj\/geospatial'/,
      );
  });

  it('imports no maplibre-gl module directly (the map arrives through useMap)', () => {
    expect(
      violations(SRC, /from\s+['"]maplibre-gl['"]|import\(\s*['"]maplibre-gl['"]\s*\)/),
    ).toEqual([]);
  });

  it('imports no sibling feature', () => {
    expect(
      violations(
        SRC,
        /from\s+['"](\.\.\/)+(playback|realtime|comparison)\b|features\/(playback|realtime|comparison)/,
      ),
    ).toEqual([]);
  });

  it('a rule catches its own violation', () => {
    expect(/\bfetch\(/.test('await fetch(url)')).toBe(true);
    expect(/PERMISSION_MATRIX/.test("import { PERMISSION_MATRIX } from '@simtj/contracts'")).toBe(
      true,
    );
    expect(
      /function\s+(operationTargetKey|mergeCandidateOperations)\b/.test(
        'function operationTargetKey(op) {',
      ),
    ).toBe(true);
    expect(/from\s+['"]maplibre-gl['"]/.test("import maplibregl from 'maplibre-gl';")).toBe(true);
  });
});
