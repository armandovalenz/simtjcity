// Isolation tests (task 13.1): the shell lint rules reject sibling-feature imports (1.6, 15.4), and
// no non-test source holds SUMO projection code (3.1) or its own realtime transport (15.4).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ESLint, type Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = join(here, '..', '..', '..');

async function lint(fixture: string, virtualPath: string): Promise<Linter.LintMessage[]> {
  const url = pathToFileURL(join(webRoot, 'eslint.config.js')).href;
  const { webRuleBlocks } = (await import(url)) as { webRuleBlocks: Linter.Config[] };
  const linter = new ESLint({
    cwd: webRoot,
    overrideConfigFile: true,
    overrideConfig: [
      { files: ['**/*.{ts,tsx}'], languageOptions: { parser: tseslint.parser } },
      ...webRuleBlocks,
    ],
  });
  const code = readFileSync(join(here, 'eslint-fixtures', fixture), 'utf8');
  const [result] = await linter.lintText(code, { filePath: join(webRoot, virtualPath) });
  return result?.messages ?? [];
}

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== 'eslint-fixtures' && name !== 'node_modules') out.push(...sourceFiles(path));
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|browser\.test)\.(ts|tsx)$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

const FILES = sourceFiles(here);

describe('playback isolation', () => {
  it('rejects an import from features/editor (1.6)', async () => {
    const messages = await lint('imports-editor.ts.txt', 'src/features/playback/x.ts');
    expect(messages.map((m) => m.ruleId)).toContain('no-restricted-imports');
  });

  it('rejects an import from features/realtime (15.4)', async () => {
    const messages = await lint('imports-realtime.ts.txt', 'src/features/playback/x.ts');
    expect(messages.map((m) => m.ruleId)).toContain('no-restricted-imports');
  });

  it('scans a non-empty set of source files', () => {
    expect(FILES.length).toBeGreaterThan(0);
  });

  it('holds no SUMO projection code (3.1)', () => {
    const hits = FILES.filter((f) =>
      /sumolib|convertXY|netOffset|proj4/.test(readFileSync(f, 'utf8')),
    );
    expect(hits.map((f) => relative(here, f))).toEqual([]);
  });

  it('opens no realtime transport of its own (15.4)', () => {
    const pattern =
      /\bmqtt\b|aws-iot-device-sdk|new WebSocket|\bEventSource\b|createRealtimeController/;
    const hits = FILES.filter((f) => pattern.test(readFileSync(f, 'utf8')));
    expect(hits.map((f) => relative(here, f))).toEqual([]);
  });
});
