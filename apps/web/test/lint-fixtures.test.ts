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
  [
    'pedestrian-imports-traffic.ts',
    'src/features/playback/layers/pedestrian-layer.ts',
    'no-restricted-imports',
  ],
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
  it('lints a pedestrian module that imports a neutral module with zero messages', async () => {
    const path = 'src/features/playback/pedestrians/use-pedestrian-session.ts';
    expect(await lintFixture('pedestrian-clean.ts', path)).toEqual([]);
  });
});

describe('pedestrian isolation (task 31.6)', () => {
  const PEDESTRIAN_PATHS = [
    'src/features/playback/layers/pedestrian-layer.ts',
    'src/features/playback/layers/pedestrian-mesh-factory.ts',
    'src/features/playback/pedestrians/use-pedestrian-session.ts',
    'src/features/playback/pedestrians/deep/nested.ts',
  ];
  const FORBIDDEN = [
    '../layers/vehicle-layer',
    '../layers/telemetry-layer',
    '../layers/congestion-layer',
    './vehicle-layer',
    '../session/edge-metrics',
    '../session/live-feed-binding',
    '../chunks',
    '../chunks/decoder',
  ];
  const cases = PEDESTRIAN_PATHS.flatMap((path) => FORBIDDEN.map((src) => [path, src] as const));
  it.each(cases)('%s may not import %s', async (path, src) => {
    const messages = await lintCode(`import * as x from '${src}';\nexport const y = x;\n`, path);
    expect(messages.map((m) => m.ruleId)).toContain('no-restricted-imports');
  });
  it('still rejects a sibling feature import from a pedestrian module', async () => {
    const code = "import { v } from '../../editor/v';\nexport const y = v;\n";
    const messages = await lintCode(code, 'src/features/playback/pedestrians/x.ts');
    expect(messages.map((m) => m.ruleId)).toContain('no-restricted-imports');
  });
  it('lets other playback modules import the traffic modules', async () => {
    const code = "import * as x from './vehicle-layer';\nexport const y = x;\n";
    const messages = await lintCode(code, 'src/features/playback/layers/layers-index.ts');
    expect(messages.map((m) => m.ruleId)).not.toContain('no-restricted-imports');
  });
});
