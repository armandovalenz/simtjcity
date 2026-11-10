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

async function lintCode(code: string, virtualPath: string): Promise<Linter.LintMessage[]> {
  const linter = await createLinter();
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
  it.each(FAILING)(
    '%s (linted as %s) reports the expected rule',
    async (fixture, virtualPath, ruleId) => {
      const messages = await lintFixture(fixture, virtualPath);
      expect(messages.map((m) => m.ruleId)).toContain(ruleId);
    },
  );

  it('lints a clean fixture with zero messages', async () => {
    expect(await lintFixture('clean.tsx', 'src/shared/Clean.tsx')).toEqual([]);
  });

  it('allows console in the client logger', async () => {
    const messages = await lintFixture('console-log.ts', 'src/shared/logging/client-logger.ts');
    expect(messages.map((m) => m.ruleId)).not.toContain('no-console');
  });
});

// `react/jsx-no-literals` runs with `ignoreProps: true`, so it never looks at attributes. These
// cases prove that the `no-restricted-syntax` selectors cover each restricted attribute in every
// literal form, that jsx-no-literals itself stays silent about them, and that structural props
// stay allowed.
const RESTRICTED_ATTRIBUTES = ['aria-label', 'aria-description', 'title', 'alt', 'placeholder'];
const LITERAL_FORMS: ReadonlyArray<readonly [string, string]> = [
  ['a string', '"Close"'],
  ['a string expression', "{'Close'}"],
  ['a template literal', '{`Close`}'],
];

describe('i18n literal rules cover restricted attributes without jsx-no-literals', () => {
  const cases = RESTRICTED_ATTRIBUTES.flatMap((attribute) =>
    LITERAL_FORMS.map(([form, value]) => [attribute, form, value] as const),
  );

  it.each(cases)(
    '%s as %s is reported by no-restricted-syntax only',
    async (attribute, _form, value) => {
      const code = `export const X = () => <div ${attribute}=${value} />;\n`;
      const ids = (await lintCode(code, 'src/app/X.tsx')).map((m) => m.ruleId);
      expect(ids).toContain('no-restricted-syntax');
      expect(ids).not.toContain('react/jsx-no-literals');
    },
  );

  it('allows structural props such as className and role', async () => {
    const code = 'export const X = () => <div className="panel" role="alert" data-testid="x" />;\n';
    expect(await lintCode(code, 'src/app/X.tsx')).toEqual([]);
  });

  it.each([
    ['a text node', 'export const X = () => <p>Hello</p>;\n'],
    ['a string child expression', "export const X = () => <p>{'Hello'}</p>;\n"],
  ])('reports %s with react/jsx-no-literals', async (_name, code) => {
    const ids = (await lintCode(code, 'src/shared/X.tsx')).map((m) => m.ruleId);
    expect(ids).toContain('react/jsx-no-literals');
  });

  it.each([
    [
      'a template with a catalog string and a number',
      "export const f = (n: number) => `${t('a')} ${n}`;\n",
    ],
    ['n + t()', "export const f = (n: number) => n + t('a');\n"],
  ])('reports %s', async (_name, code) => {
    const ids = (
      await lintCode(`declare function t(k: string): string;\n${code}`, 'src/shared/f.ts')
    ).map((m) => m.ruleId);
    expect(ids).toContain('no-restricted-syntax');
  });
});
