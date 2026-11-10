// @vitest-environment node
// The bundle checker on small temporary dist trees (task 17.3).
// Requirements: 4.1, 8.2, 8.3, 13.4, 16.2, 16.3
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execPath } from 'node:process';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { checkBundle, checkFeatureChunks, FEATURE_NAMES } from './check-bundle.mjs';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-bundle.mjs');
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Manifest = Record<string, { file: string; isDynamicEntry?: boolean }>;

function goodManifest(): Manifest {
  const manifest: Manifest = { 'index.html': { file: 'assets/index-a1.js' } };
  for (const name of FEATURE_NAMES) {
    manifest[`src/features/${name}/index.tsx`] = {
      file: `assets/${name}-x1.js`,
      isDynamicEntry: true,
    };
  }
  return manifest;
}

function makeDist(options: { manifest?: Manifest; files?: Record<string, string> } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'simtj-dist-'));
  roots.push(dir);
  mkdirSync(join(dir, '.vite'), { recursive: true });
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(
    join(dir, '.vite', 'manifest.json'),
    JSON.stringify(options.manifest ?? goodManifest()),
  );
  writeFileSync(join(dir, 'assets', 'index-a1.js'), 'var a=1;export{a};');
  for (const [path, content] of Object.entries(options.files ?? {})) {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
}

function run(dir: string, ...flags: string[]): number | null {
  return spawnSync(execPath, [script, '--dir', dir, ...flags], { encoding: 'utf8' }).status;
}

describe('check-bundle', () => {
  it('exits 0 on a clean tree', () => {
    expect(run(makeDist())).toBe(0);
  });

  it('exits 1 on a __simtjSessionHook string', () => {
    const dir = makeDist({ files: { 'assets/hook.js': 'window.__simtjSessionHook=1;' } });
    expect(run(dir)).toBe(1);
  });

  it('exits 1 on a dist/config.json', () => {
    expect(run(makeDist({ files: { 'config.json': '{}' } }))).toBe(1);
  });

  it('exits 1 on a caches.open call', () => {
    expect(run(makeDist({ files: { 'assets/c.js': 'caches.open("x")' } }))).toBe(1);
  });

  it('exits 1 on a manifest with merged feature chunks', () => {
    const manifest = goodManifest();
    manifest['src/features/playback/index.tsx'] = {
      file: 'assets/editor-x1.js',
      isDynamicEntry: true,
    };
    expect(run(makeDist({ manifest }))).toBe(1);
  });

  it('exits 1 when a feature entry is missing from the manifest', () => {
    const manifest = goodManifest();
    delete manifest['src/features/comparison/index.tsx'];
    expect(checkFeatureChunks(manifest)).toEqual([
      'FEATURE_NOT_IN_MANIFEST: src/features/comparison/index.tsx',
    ]);
    expect(run(makeDist({ manifest }))).toBe(1);
  });

  it('tolerates a missing entry only when its source file does not exist', () => {
    const manifest = goodManifest();
    delete manifest['src/features/comparison/index.tsx'];
    expect(checkFeatureChunks(manifest, (name) => name !== 'comparison')).toEqual([]);
    expect(checkFeatureChunks(manifest, () => true)).toEqual([
      'FEATURE_NOT_IN_MANIFEST: src/features/comparison/index.tsx',
    ]);
  });
  it('the default (no --allow-missing-features) stays strict about a missing entry', () => {
    const manifest = goodManifest();
    delete manifest['src/features/editor/index.tsx'];
    expect(run(makeDist({ manifest }))).toBe(1);
  });
  it('--test-build allows the session hook and the test flags but not other findings', () => {
    const hook = makeDist({
      files: { 'assets/hook.js': 'window.__simtjSessionHook=1;SIMTJ_TEST_BUILD' },
    });
    expect(run(hook, '--test-build')).toBe(0);
    expect(run(hook)).toBe(1);
    const cache = makeDist({ files: { 'assets/c.js': 'caches.open("x")' } });
    expect(run(cache, '--test-build')).toBe(1);
  });

  it('reports a missing build directory', () => {
    expect(checkBundle({ dir: join(tmpdir(), 'simtj-does-not-exist') })[0]).toMatch(
      /^BUILD_DIR_MISSING/,
    );
  });
});
