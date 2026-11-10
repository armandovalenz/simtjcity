// Feature: 2d-editor, task 1.2: the purity lint rejects impure imports and globals (9.3).
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const packageDir = fileURLToPath(new URL('..', import.meta.url));

// One instance for the file: the first lintFiles call pays the config load and
// parser cold start (about 1.3 s alone, over 5 s while root `pnpm test` runs
// every workspace in parallel); the later calls reuse it.
let eslint: ESLint;
async function ruleIds(file: string): Promise<string[]> {
  const [result] = await eslint.lintFiles([file]);
  return (result?.messages ?? []).map((message) => message.ruleId ?? 'parse-error');
}

describe('Feature: 2d-editor purity lint', () => {
  beforeAll(async () => {
    // `ignore: false` lints the fixtures that the normal run ignores.
    eslint = new ESLint({ cwd: packageDir, ignore: false });
    // Warm the config and parser inside the hook, which has its own timeout.
    await eslint.lintFiles(['eslint-fixtures/clean.ts']);
  }, 60_000);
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
