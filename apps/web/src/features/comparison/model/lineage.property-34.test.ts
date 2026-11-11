import { MAX_LINEAGE_DEPTH, type ScenarioVersion } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nearestSharedAncestor, walkLineage, type VersionReader } from './lineage';

const id = (n: number): string => `v${String(n).padStart(6, '0')}`;
const SCENARIO = 'scn-lineage';

interface Tree {
  readonly parents: readonly number[]; // parents[i] is the parent index of version i + 1 (0 = none)
}

// 1 to 80 versions; each later version points at an earlier one; the root is v000001.
const trees: fc.Arbitrary<Tree> = fc
  .integer({ min: 1, max: 80 })
  .chain((n) =>
    fc
      .tuple(
        ...Array.from({ length: n }, (_v, i) =>
          i === 0 ? fc.constant(0) : fc.nat({ max: i - 1 }),
        ),
      )
      .map((p) => ({ parents: p.map((x, i) => (i === 0 ? 0 : x + 1)) })),
  );

function versionOf(tree: Tree, n: number): ScenarioVersion {
  const p = tree.parents[n - 1] ?? 0;
  return {
    versionId: id(n),
    parentVersionId: p === 0 ? null : id(p),
    scenarioId: SCENARIO,
  } as ScenarioVersion;
}

function readerFor(tree: Tree, failing: ReadonlySet<number>, throwing: boolean): VersionReader {
  return (_scenarioId, versionId) => {
    const n = Number(versionId.slice(1));
    if (failing.has(n))
      return throwing ? Promise.reject(new Error('read failed')) : Promise.resolve(null);
    return Promise.resolve(n >= 1 && n <= tree.parents.length ? versionOf(tree, n) : null);
  };
}

/** The chain by definition: walk up, stop at a failed read or after MAX_LINEAGE_DEPTH versions. */
function oracle(
  tree: Tree,
  failing: ReadonlySet<number>,
  start: number,
): { ids: string[]; complete: boolean } {
  const ids: string[] = [];
  let n = start;
  for (;;) {
    if (ids.length >= MAX_LINEAGE_DEPTH) return { ids, complete: false };
    if (failing.has(n)) return { ids, complete: false };
    ids.push(id(n));
    const p = tree.parents[n - 1] ?? 0;
    if (p === 0) return { ids, complete: true };
    n = p;
  }
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 34: Lineage chains are complete or marked incomplete
  it('Property 34: Lineage chains are complete or marked incomplete (Validates: Requirements 10.1, 10.3, 10.4)', async () => {
    await fc.assert(
      fc.asyncProperty(
        trees,
        fc.array(fc.nat(), { minLength: 1, maxLength: 4 }),
        fc.array(fc.nat(), { maxLength: 6 }),
        fc.boolean(),
        async (tree, starts, failures, throwing) => {
          const n = tree.parents.length;
          const failing = new Set(failures.map((f) => (f % n) + 1));
          const read = readerFor(tree, failing, throwing);
          const chains = [];
          for (const s of starts) {
            const start = (s % n) + 1;
            const chain = await walkLineage(read, SCENARIO, id(start), MAX_LINEAGE_DEPTH);
            const expected = oracle(tree, failing, start);
            expect(chain.versions.map((v) => v.versionId)).toEqual(expected.ids);
            expect(chain.complete).toBe(expected.complete);
            expect(chain.start).toBe(id(start));
            chains.push(chain);
          }
          const [base, ...rest] = chains;
          if (base === undefined) return;
          for (const cand of rest) {
            const inBase = new Set(base.versions.map((v) => v.versionId));
            const expected = cand.versions.find((v) => inBase.has(v.versionId))?.versionId ?? null;
            expect(nearestSharedAncestor(base, cand)).toBe(expected);
          }
        },
      ),
    );
  });

  it('example: a chain longer than the depth limit is incomplete and holds the versions read', async () => {
    const tree: Tree = { parents: Array.from({ length: 80 }, (_v, i) => i) };
    const chain = await walkLineage(
      readerFor(tree, new Set(), false),
      SCENARIO,
      id(80),
      MAX_LINEAGE_DEPTH,
    );
    expect(chain.complete).toBe(false);
    expect(chain.versions).toHaveLength(MAX_LINEAGE_DEPTH);
  });
});
