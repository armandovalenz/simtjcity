import { demandRevisionManifestArbitrary } from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RunSnapshot } from '../engine/snapshots.js';
import { buildDemandSnapshot } from '../testing/arbitraries.js';
import { SUBS, World } from '../testing/world.js';
import {
  NO_WORLD_DIFF,
  worldCaseArbitrary,
  worldFlagsArbitrary,
} from '../testing/world-arbitraries.js';
import { createComparison } from './create-comparison.js';

const PROJECT = 'prj-00000000000000000000000001';
const CHECKSUM = `sha256:${'a'.repeat(64)}`;

// Independent oracle for the D-14 rule: which of the six Demand_Comparability_Fields differ.
const FIELDS = [
  'networkRevisionId',
  'interventionsChecksum',
  'demandRevisionId',
  'seed',
  'durationSeconds',
  'sumoVersion',
] as const;
function value(s: RunSnapshot, f: (typeof FIELDS)[number]): string | number {
  if (f === 'sumoVersion') return s.manifest.sumoVersion;
  if (f === 'interventionsChecksum') return s.version.interventionsChecksum;
  return s.run[f];
}
function diffs(b: RunSnapshot, c: RunSnapshot): (typeof FIELDS)[number][] {
  return FIELDS.filter((f) => value(b, f) !== value(c, f));
}

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 13: The demand gate accepts only pure demand differences
  it('Property 13: The demand gate accepts only pure demand differences (Validates: Requirements 16.6, 16.7, 16.8)', async () => {
    await fc.assert(
      fc.asyncProperty(
        worldCaseArbitrary(
          fc.oneof(
            { weight: 6, arbitrary: fc.constant({ ...NO_WORLD_DIFF, demandRevisionId: true }) },
            { weight: 1, arbitrary: fc.constant(NO_WORLD_DIFF) },
            { weight: 3, arbitrary: worldFlagsArbitrary },
          ),
        ),
        fc.array(demandRevisionManifestArbitrary, { minLength: 4, maxLength: 4 }),
        fc.boolean(),
        async ({ snaps }, manifests, requireComparable) => {
          const w = new World();
          w.seedProject(PROJECT);
          for (const s of snaps) w.seedSnapshot(s);
          const seen = new Set<string>();
          snaps.forEach((s, k) => {
            const id = s.run.demandRevisionId;
            if (seen.has(id)) return;
            seen.add(id);
            w.seedDemand(
              PROJECT,
              buildDemandSnapshot(manifests[k], CHECKSUM, PROJECT, id, s.run.networkRevisionId),
            );
          });
          const [baseline, ...candidates] = snaps;
          if (baseline === undefined) throw new Error('no baseline');
          const metaBefore = w.meta.snapshot();
          const blobBefore = w.blobs.snapshot();
          const out = await createComparison(
            { meta: w.meta, blobs: w.blobs, clock: w.clock },
            {
              caller: { sub: SUBS.admin, role: 'simtj-admin' },
              correlationId: '00000000-0000-4000-8000-0000000000c1',
              request: {
                projectId: PROJECT,
                baselineRunId: baseline.run.runId,
                comparisonRunIds: candidates.map((c) => c.run.runId),
                comparisonKind: 'DEMAND',
                requireComparable,
              },
            },
          );
          const classes = candidates.map((c) => {
            const d = diffs(baseline, c);
            // interventionsChecksum is checked but is not a Comparability_Field.
            const comparability = d.filter((f) => f !== 'interventionsChecksum');
            if (comparability.length === 0) return 'SAME';
            return d.length === 1 && d[0] === 'demandRevisionId' ? 'DEMAND' : 'INCOMPARABLE';
          });
          if (classes.includes('INCOMPARABLE')) {
            expect(out.status).toBe(409);
            if (!('envelope' in out)) throw new Error('expected an envelope');
            const expected = candidates.flatMap((c, k) =>
              classes[k] === 'INCOMPARABLE'
                ? diffs(baseline, c)
                    .filter((f) => f !== 'demandRevisionId')
                    .map((f) => ({
                      path: `/comparisonRunIds/${String(k)}`,
                      message: `${f} differs from the baseline.`,
                    }))
                : [],
            );
            // Each INCOMPARABLE candidate names exactly its differing non-demand fields.
            const got = (out.envelope.fieldErrors ?? []).map((e) => ({
              path: e.path,
              message: e.message,
            }));
            expect(got.sort(cmp)).toEqual(expected.sort(cmp));
          } else if (classes.includes('SAME')) {
            expect(out.status).toBe(400);
            if (!('envelope' in out)) throw new Error('expected an envelope');
            expect((out.envelope.fieldErrors ?? []).map((e) => [e.path, e.code]).sort()).toEqual(
              candidates
                .flatMap((_, k) =>
                  classes[k] === 'SAME'
                    ? [[`/comparisonRunIds/${String(k)}`, 'DEMAND_REVISION_NOT_DIFFERENT']]
                    : [],
                )
                .sort(),
            );
          } else {
            expect(out.status).toBe(201);
            if (!('body' in out)) throw new Error('expected a body');
            expect(out.body.comparable).toBe(true);
            expect(out.body.comparisonKind).toBe('DEMAND');
            expect(out.body.mismatches).toEqual([]);
            expect(out.body.deltas).toHaveLength(5 * candidates.length);
            return;
          }
          // Both rejections write nothing, whatever requireComparable says.
          expect(w.meta.snapshot()).toBe(metaBefore);
          expect(w.blobs.snapshot()).toBe(blobBefore);
          expect(w.blobs.putLog).toHaveLength(0);
        },
      ),
    );
  });
});

function cmp(a: { path: string; message: string }, b: { path: string; message: string }): number {
  return `${a.path}|${a.message}` < `${b.path}|${b.message}` ? -1 : 1;
}
