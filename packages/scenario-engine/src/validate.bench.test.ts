// Feature: 2d-editor, task 6.2: measured latency of validatePatchSet on a 200-operation patch
// set over the Zona Río reference network. Prints the median and p95; it does not assert the
// 300 ms hypothesis (Requirement 14.4), so the figure is recorded, never enforced.
import { CURRENT_SCHEMA_VERSION } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { buildNetworkContext } from './network-context.js';
import { indexOf } from './testing/network.js';
import { loadZonaRioArtifacts } from './testing/zona-rio.js';
import { validatePatchSet } from './validate/index.js';

const OPERATION_COUNT = 200;
const RUNS = 20;

const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? Number.NaN;

describe('Feature: 2d-editor validatePatchSet benchmark (Zona Río, 200 operations)', () => {
  it('measures and prints the median and p95 of 20 runs', () => {
    const { roads } = loadZonaRioArtifacts();
    const built = buildNetworkContext(indexOf(roads), roads);
    if (!built.ok) throw new Error('Zona Río context did not build');
    const ctx = built.context;
    const edges = [...ctx.edges.values()]
      .filter((e) => e.canonicalEdgeId === e.edgeId && e.twinEdgeId !== null)
      .sort((a, b) => (a.edgeId < b.edgeId ? -1 : 1))
      .slice(0, OPERATION_COUNT);
    expect(edges).toHaveLength(OPERATION_COUNT);
    const patchSet = {
      schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
      baseNetworkRevisionId: ctx.networkRevisionId,
      operations: edges.map((e, i) => ({
        opId: `op-${String(i + 1)}`,
        type: 'SET_EDGE_DIRECTION',
        edgeId: e.edgeId,
        direction: 'ONE_WAY_FORWARD',
      })),
    };
    validatePatchSet(patchSet, ctx); // warm-up, discarded
    const durations: number[] = [];
    let last = validatePatchSet(patchSet, ctx);
    for (let run = 0; run < RUNS; run += 1) {
      const start = performance.now();
      last = validatePatchSet(patchSet, ctx);
      durations.push(performance.now() - start);
    }
    const sorted = [...durations].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const median = ((sorted[mid - 1] ?? Number.NaN) + (sorted[mid] ?? Number.NaN)) / 2;
    const p95 = percentile(sorted, 0.95);
    const fmt = (n: number | undefined): string => (n ?? Number.NaN).toFixed(2);
    console.info(
      [
        `validatePatchSet bench: ${String(OPERATION_COUNT)} ops, ${String(RUNS)} runs`,
        `valid=${String(last.valid)}, issues=${String(last.issues.length)}`,
        `median=${fmt(median)} ms, p95=${fmt(p95)} ms, max=${fmt(sorted[sorted.length - 1])} ms`,
      ].join(', '),
    );
    expect(durations).toHaveLength(RUNS);
  });
});
