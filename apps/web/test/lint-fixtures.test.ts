// Runs the web ESLint rules on each fixture in eslint-fixtures/ (task 1.5). Each fixture is linted
// as if it lived at the virtual path in the table, because the rules are selected by path.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

async function createLinter(): Promise<ESLint> {
  const url = pathToFileURL(join(webRoot, 'eslint.config.js')).href;
  const { webRuleBlocks } = (await import(url)) as { webRuleBlocks: Linter.Config[] };
  return new ESLint({
    cwd: webRoot,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ['**/*.{ts,tsx}'], languageOptions: { parser: tseslint.parser } },
      ...webRuleBlocks,
    ],
  });
}

async function lintFixture(fixture: string, virtualPath: string): Promise<Linter.LintMessage[]> {
  const linter = await createLinter();
  const code = readFileSync(join(webRoot, 'eslint-fixtures', fixture), 'utf8');
  const [result] = await linter.lintText(code, { filePath: join(webRoot, virtualPath) });
  return result?.messages ?? [];
}

const FAILING: ReadonlyArray<readonly [string, string, string]> = [
  ['cross-feature-import.ts', 'src/features/editor/cross-feature.ts', 'no-restricted-imports'],
  ['feature-imports-app.ts', 'src/features/playback/uses-app.ts', 'no-restricted-imports'],
  ['app-imports-realtime-model.ts', 'src/app/runs/uses-model.ts', 'no-restricted-imports'],
  ['shared-imports-feature.ts', 'src/shared/uses-feature.ts', 'no-restricted-imports'],
  ['jsx-text-literal.tsx', 'src/shared/Greeting.tsx', 'react/jsx-no-literals'],
  ['aria-label-literal.tsx', 'src/app/IconButton.tsx', 'no-restricted-syntax'],
  ['document-title.ts', 'src/app/title.ts', 'no-restricted-syntax'],
  ['t-plus-number.ts', 'src/shared/label.ts', 'no-restricted-syntax'],
  ['console-log.ts', 'src/shared/other.ts', 'no-console'],
];

describe('web ESLint fixtures', () => {
  it.each(FAILING)('%s (linted as %s) reports the expected rule', async (fixture, virtualPath, ruleId) => {
    const messages = await lintFixture(fixture, virtualPath);
    expect(messages.map((m) => m.ruleId)).toContain(ruleId);
  });

  it('lints a clean fixture with zero messages', async () => {
    expect(await lintFixture('clean.tsx', 'src/shared/Clean.tsx')).toEqual([]);
  });

  it('allows console in the client logger', async () => {
    const messages = await lintFixture('console-log.ts', 'src/shared/logging/client-logger.ts');
    expect(messages.map((m) => m.ruleId)).not.toContain('no-console');
  });
});
