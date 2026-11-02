import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GENERATED_GROUPS, diffTrees, listGroupFiles } from './check-generated.js';

const roots: string[] = [];

function tree(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), 'simtj-check-generated-'));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const GEN = 'python/src/simtj_contracts/_generated';
const BASE = {
  'schema/A.schema.json': '{}\n',
  [`${GEN}/models.py`]: 'x = 1\n',
  'fixtures/invalid/a/bound-MAX_X.json': '{}\n',
  'fixtures/invalid/a/hand-written.json': '{}\n',
};

describe('check-generated', () => {
  it('lists only generated files, ignoring __pycache__ and hand-written fixtures', () => {
    const root = tree({ ...BASE, [`${GEN}/__pycache__/models.cpython-312.pyc`]: 'bin' });
    const [models, fixtures] = GENERATED_GROUPS;
    expect(models && listGroupFiles(root, models)).toEqual([
      `${GEN}/models.py`,
      'schema/A.schema.json',
    ]);
    expect(fixtures && listGroupFiles(root, fixtures)).toEqual([
      'fixtures/invalid/a/bound-MAX_X.json',
    ]);
  });

  it('reports no drift for identical trees', () => {
    expect(diffTrees(tree(BASE), tree(BASE))).toEqual([]);
  });

  it('reports changed, missing and extra files', () => {
    const generated = tree({
      ...BASE,
      'schema/A.schema.json': '{"a":1}\n',
      'schema/B.schema.json': '{}\n',
    });
    const committed = tree({ ...BASE, 'schema/C.schema.json': '{}\n' });
    expect(diffTrees(generated, committed)).toEqual([
      'DRIFT changed schema/A.schema.json',
      'DRIFT missing schema/B.schema.json',
      'DRIFT extra schema/C.schema.json',
    ]);
  });

  it('skips later groups when the schema and model group drifted', () => {
    const generated = tree({
      ...BASE,
      [`${GEN}/models.py`]: 'x = 2\n',
      'fixtures/invalid/a/bound-MAX_Y.json': '{}\n',
    });
    expect(diffTrees(generated, tree(BASE))).toEqual([`DRIFT changed ${GEN}/models.py`]);
  });

  it('reports generated fixture drift when the first group is clean', () => {
    const generated = tree({ ...BASE, 'fixtures/invalid/a/bound-MAX_X.json': '[]\n' });
    expect(diffTrees(generated, tree(BASE))).toEqual([
      'DRIFT changed fixtures/invalid/a/bound-MAX_X.json',
    ]);
  });

  it('lists the TS and Python parity artifacts as group 3 (task 16.3)', () => {
    const root = tree({
      ...BASE,
      'fixtures/parity/ts/corpus-A.jsonl.gz': 'ts',
      'fixtures/parity/py/corpus-A.jsonl.gz': 'py',
      'fixtures/parity/py/constants.json': '{}\n',
      'fixtures/parity/ts/notes.txt': 'ignored',
    });
    const [, , tsParity, pyParity] = GENERATED_GROUPS;
    expect(tsParity && listGroupFiles(root, tsParity)).toEqual([
      'fixtures/parity/ts/corpus-A.jsonl.gz',
    ]);
    expect(pyParity && listGroupFiles(root, pyParity)).toEqual([
      'fixtures/parity/py/constants.json',
      'fixtures/parity/py/corpus-A.jsonl.gz',
    ]);
  });

  it('reports parity artifact drift when the earlier groups are clean (group 3)', () => {
    const base = { ...BASE, 'fixtures/parity/ts/corpus-A.jsonl.gz': 'a' };
    const generated = tree({ ...base, 'fixtures/parity/ts/corpus-A.jsonl.gz': 'b' });
    expect(diffTrees(generated, tree(base))).toEqual([
      'DRIFT changed fixtures/parity/ts/corpus-A.jsonl.gz',
    ]);
  });

  it('skips the parity group when the schema and model group drifted', () => {
    const generated = tree({
      ...BASE,
      [`${GEN}/models.py`]: 'x = 2\n',
      'fixtures/parity/py/constants.json': '{"a":1}\n',
    });
    const committed = tree({ ...BASE, 'fixtures/parity/py/constants.json': '{}\n' });
    expect(diffTrees(generated, committed)).toEqual([`DRIFT changed ${GEN}/models.py`]);
  });

  it('compares bound fixture recipes like bound fixture documents (DC-23)', () => {
    const recipe = 'fixtures/invalid/a/bound-MAX_Z.recipe.json';
    const committed = tree({ ...BASE, [recipe]: '{"sha256":"a"}\n' });
    const [, fixtures] = GENERATED_GROUPS;
    expect(fixtures && listGroupFiles(committed, fixtures)).toContain(recipe);
    expect(diffTrees(tree({ ...BASE, [recipe]: '{"sha256":"b"}\n' }), committed)).toEqual([
      `DRIFT changed ${recipe}`,
    ]);
    expect(diffTrees(tree(BASE), committed)).toEqual([`DRIFT extra ${recipe}`]);
  });
});
