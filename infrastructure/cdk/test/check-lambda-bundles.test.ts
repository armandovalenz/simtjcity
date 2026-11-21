// `test/check-lambda-bundles.test.ts` — the deploy-time bundle load check catches a bundle
// that builds but crashes on import (the `Dynamic require of "node:https"` class).
// Runs `scripts/check-lambda-bundles.mjs --inventory` against fixture bundles written to a
// temp dir: one good, one with a dynamic require, one without the handler export, and one
// that needs an environment variable from the inventory.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCRIPT = join(REPO, 'scripts', 'check-lambda-bundles.mjs');

interface Fixture {
  readonly id: string;
  readonly file: string;
  readonly source: string;
  readonly handler?: string;
  readonly env?: Record<string, string>;
}

function run(fixtures: readonly Fixture[]): {
  status: number | null;
  stdout: string;
  stderr: string;
} {
  const dir = mkdtempSync(join(tmpdir(), 'check-bundles-'));
  const inventory = fixtures.map((f) => {
    const codeDir = join(dir, f.id);
    mkdirSync(codeDir, { recursive: true });
    writeFileSync(join(codeDir, f.file), f.source);
    return { id: f.id, codeDir, handler: f.handler ?? 'index.handler', env: f.env ?? {} };
  });
  const inventoryPath = join(dir, 'inventory.json');
  writeFileSync(inventoryPath, JSON.stringify(inventory));
  const r = spawnSync(process.execPath, [SCRIPT, '--inventory', inventoryPath], {
    encoding: 'utf8',
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

// An ESM bundle with a CommonJS-style require and no createRequire banner, as esbuild emits.
const DYNAMIC_REQUIRE = `const require = (n) => { throw new Error('Dynamic require of "' + n + '" is not supported'); };
const https = require('node:https');
export const handler = async () => https;
`;
const GOOD = `import https from 'node:https';
export const handler = async () => typeof https;
`;

describe('check-lambda-bundles', () => {
  it('passes a bundle that imports and exports the handler', () => {
    const r = run([{ id: 'good', file: 'index.mjs', source: GOOD }]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('PASS good');
  });

  it('fails a bundle with a dynamic require and names it, while passing the good one', () => {
    const r = run([
      { id: 'good', file: 'index.mjs', source: GOOD },
      { id: 'dyn-require', file: 'index.mjs', source: DYNAMIC_REQUIRE },
    ]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('PASS good');
    expect(r.stdout).toContain(
      'FAIL dyn-require: Dynamic require of "node:https" is not supported',
    );
    expect(r.stderr).toContain('1 of 2 bundle(s) failed');
  });

  it('fails a bundle that lacks the handler export', () => {
    const r = run([{ id: 'no-export', file: 'index.mjs', source: 'export const other = 1;\n' }]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('FAIL no-export: missing handler export "handler"');
  });

  it('honours a non-default handler file and passes inventory env to the import', () => {
    const source = `if (process.env.TABLE !== 'tbl') throw new Error('TABLE not set');
export const run = async () => 1;
`;
    const r = run([
      { id: 'cmp', file: 'handler.mjs', handler: 'handler.run', source, env: { TABLE: 'tbl' } },
    ]);
    expect(r.status).toBe(0);
  });

  it('fails a missing entry module and an empty inventory', () => {
    const r = run([{ id: 'wrong-file', file: 'other.mjs', source: GOOD }]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('no entry module "index');
    expect(run([]).status).toBe(2);
  });
});
