// Feature: 2d-editor, task 1.2: the purity lint rejects impure imports and globals (9.3).
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const packageDir = fileURLToPath(new URL('..', import.meta.url));

async function ruleIds(file: string): Promise<string[]> {
  // `ignore: false` lints the fixtures that the normal run ignores.
  const eslint = new ESLint({ cwd: packageDir, ignore: false });
  const [result] = await eslint.lintFiles([file]);
  return (result?.messages ?? []).map((message) => message.ruleId ?? 'parse-error');
}

describe('Feature: 2d-editor purity lint', () => {
  it('flags an import of node:fs (Validates: Requirements 9.3)', async () => {
    expect(await ruleIds('eslint-fixtures/imports-node-fs.ts')).toEqual(['no-restricted-imports']);
  });

  it('flags a call of fetch (Validates: Requirements 9.3)', async () => {
    expect(await ruleIds('eslint-fixtures/uses-fetch.ts')).toEqual(['no-restricted-globals']);
  });

  it('accepts pure code (Validates: Requirements 9.3)', async () => {
    expect(await ruleIds('eslint-fixtures/clean.ts')).toEqual([]);
  });
});
