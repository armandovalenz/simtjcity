// Static checks (task 11.8): who may write SUCCEEDED, who may enable the fake engine, and the
// Lambda bundles. They read the sources, so a new module that breaks a rule fails here.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('.', import.meta.url));
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
  });
}
const productionFiles = sources(SRC);
const rel = (path: string): string => relative(SRC, path).replaceAll('\\', '/');
const filesMatching = (pattern: RegExp): string[] =>
  productionFiles.filter((f) => pattern.test(readFileSync(f, 'utf8'))).map(rel);

describe('static rules', () => {
  it('only run-finalizer writes SUCCEEDED (5.9, 8.6)', () => {
    // Any `to: 'SUCCEEDED'` (either quote), `toStatus: 'SUCCEEDED'` or a "SUCCEEDED" literal
    // passed as a transition target. The Transition_Function itself only compares against it.
    expect(filesMatching(/\bto\s*:\s*['"`]SUCCEEDED['"`]/)).toEqual(['handlers/run-finalizer.ts']);
    expect(filesMatching(/\bto\s*:\s*[^'"`\s{][^,}]*SUCCEEDED/)).toEqual([]);
  });

  it('no production code except the finalizer and the verifier mentions allowFakeEngine (16.4)', () => {
    expect(filesMatching(/allowFakeEngine/).sort()).toEqual([
      'finalize/verify.ts',
      'handlers/run-finalizer.ts',
    ]);
  });

  it('every production call of runFinalizer passes the literal false (16.4)', () => {
    const calls: { file: string; args: string }[] = [];
    for (const file of productionFiles) {
      const text = readFileSync(file, 'utf8');
      for (const match of text.matchAll(/(?<!function )\brunFinalizer\(([^;]*?)\);/gs)) {
        calls.push({ file: rel(file), args: match[1] ?? '' });
      }
    }
    // The handler is the one production caller; its third argument is the literal `false`.
    expect(calls.map((c) => c.file)).toEqual(['handlers/run-finalizer.ts']);
    expect(calls[0]?.args.trim().endsWith(', false')).toBe(true);
    // And the core takes it as a parameter, never as a default.
    expect(readFileSync(join(SRC, 'handlers/run-finalizer.ts'), 'utf8')).toMatch(
      /allowFakeEngine: boolean,\n\): Promise<FinalizerOutput>/,
    );
  });

  it('verifyRunOutputs is called only by the finalizer', () => {
    expect(
      filesMatching(/\bverifyRunOutputs\(/)
        .filter((f) => f !== 'finalize/verify.ts')
        .sort(),
    ).toEqual(['handlers/run-finalizer.ts']);
  });
});

describe('Lambda bundles (11.8)', () => {
  it('builds one nodejs24 ES module per component ID, each exporting a handler', async () => {
    const script = (await import(pathToFileURL(join(PACKAGE, 'scripts/bundle.mjs')).href)) as {
      bundleHandlers(out: URL): Promise<string[]>;
      componentIds: string[];
    };
    const out = mkdtempSync(join(tmpdir(), 'simtj-bundles-'));
    try {
      const ids = await script.bundleHandlers(pathToFileURL(`${out}/`));
      expect(ids).toEqual([
        'run-create',
        'run-read',
        'run-cancel',
        'run-validator',
        'run-finalizer',
        'run-failure-handler',
        'run-reconciler',
      ]);
      for (const id of ids) {
        const mod = (await import(pathToFileURL(join(out, id, 'index.mjs')).href)) as {
          handler?: unknown;
        };
        expect(typeof mod.handler, id).toBe('function');
      }
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  // Measured: esbuild bundling of every component takes a few seconds alone but
  // 41-47 s under full-monorepo parallel load; 150 s is ~3x the loaded worst case.
  }, 150_000);
});
