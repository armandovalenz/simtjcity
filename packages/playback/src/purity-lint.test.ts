import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { pedestrianIsolationRules, purityRules } from '../purity-rules.js';

const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));

/** Runs the package purity rules (the same module `eslint.config.js` applies to `src/**`). */
async function lintFixture(name: string): Promise<string[]> {
  const eslint = new ESLint({
    cwd: PACKAGE_DIR,
    overrideConfigFile: true,
    ignore: false,
    overrideConfig: [
      { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } },
      purityRules(['eslint-fixtures/**/*.ts']),
    ],
  });
  const results = await eslint.lintFiles([`eslint-fixtures/${name}`]);
  return results.flatMap((r) => r.messages.map((m) => m.ruleId ?? 'parse-error'));
}

/** Runs the pedestrian isolation rules (the module `eslint.config.js` applies to `src/pedestrians.ts`). */
async function lintPedestrianFixture(name: string, allowed: string[] = []): Promise<string[]> {
  const eslint = new ESLint({
    cwd: PACKAGE_DIR,
    overrideConfigFile: true,
    ignore: false,
    overrideConfig: [
      { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } },
      pedestrianIsolationRules(['eslint-fixtures/**/*.ts'], [], allowed),
    ],
  });
  const results = await eslint.lintFiles([`eslint-fixtures/${name}`]);
  return results.flatMap((r) => r.messages.map((m) => m.ruleId ?? 'parse-error'));
}

describe('Feature: 3d-playback purity lint (Validates: Requirements 12.1, 14.21)', () => {
  it('rejects an import of three', async () => {
    expect(await lintFixture('imports-three.ts')).toEqual(['no-restricted-imports']);
  });
  it('rejects an import of maplibre-gl', async () => {
    expect(await lintFixture('imports-maplibre.ts')).toEqual(['no-restricted-imports']);
  });
  it('rejects the window global', async () => {
    expect(await lintFixture('uses-window.ts')).toEqual(['no-restricted-globals']);
  });
  it('rejects the Date global', async () => {
    expect(await lintFixture('uses-date.ts')).toEqual(['no-restricted-globals']);
  });
  it('accepts a clean file with zero messages', async () => {
    expect(await lintFixture('clean.ts')).toEqual([]);
  });

  it('rejects a pedestrian module importing the interpolator (18.7, 18.8)', async () => {
    expect(await lintPedestrianFixture('pedestrian-imports-interpolator.ts')).toEqual([
      'no-restricted-imports',
    ]);
    expect(
      await lintPedestrianFixture('pedestrian-imports-interpolator.ts', ['interpolator']),
    ).toEqual([]);
  });
  it('accepts a clean pedestrian file with zero messages (18.8)', async () => {
    expect(await lintPedestrianFixture('pedestrian-clean.ts')).toEqual([]);
  });
});
