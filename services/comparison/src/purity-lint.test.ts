// Purity lint fixture test (task 1.2): the fixtures in `eslint-fixtures/` are linted with
// the package config as if they sat in a pure folder, and must fail with the asserted rule.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';
import { PURE_FOLDERS, purityConfig } from '../eslint.purity.js';

const root = fileURLToPath(new URL('..', import.meta.url));

async function ruleIdsFor(fixture: string, folder: string): Promise<string[]> {
  const code = readFileSync(`${root}eslint-fixtures/${fixture}`, 'utf8');
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } },
      purityConfig,
    ],
  });
  const [result] = await eslint.lintText(code, { filePath: `${root}src/${folder}/fixture.ts` });
  return (result?.messages ?? []).map((m) => m.ruleId ?? 'parse-error');
}

describe('purity lint', () => {
  it('covers exactly the pure folders of the design', () => {
    expect([...PURE_FOLDERS].sort()).toEqual(
      ['access', 'eligibility', 'engine', 'identity', 'listing', 'request'].sort(),
    );
  });
  it.each(PURE_FOLDERS)('rejects an AWS SDK import in %s/', async (folder) => {
    expect(await ruleIdsFor('imports-sdk.ts', folder)).toContain('no-restricted-imports');
  });
  it.each(PURE_FOLDERS)('rejects a Date read in %s/', async (folder) => {
    const ids = await ruleIdsFor('uses-date.ts', folder);
    expect(ids.filter((id) => id === 'no-restricted-syntax').length).toBeGreaterThanOrEqual(2);
  });
  it.each(PURE_FOLDERS)('rejects an app/ import in %s/', async (folder) => {
    expect(await ruleIdsFor('imports-app.ts', folder)).toContain('no-restricted-imports');
  });
  it('accepts the clean fixture with zero messages', async () => {
    expect(await ruleIdsFor('clean.ts', 'engine')).toEqual([]);
  });
  it('does not restrict code outside the pure folders', async () => {
    expect(await ruleIdsFor('uses-date.ts', 'app')).toEqual([]);
  });
});
