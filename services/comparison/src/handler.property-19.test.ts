import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createHandler } from './handler.js';
import { CONTEXT, eventFor, SUBS, World } from './testing/world.js';
import {
  NO_WORLD_DIFF,
  normalizeFlags,
  worldCaseArbitrary,
  worldFlagsArbitrary,
} from './testing/world-arbitraries.js';

const PROJECT = 'prj-00000000000000000000000001';
const COMPARABILITY = [
  'networkRevisionId',
  'demandRevisionId',
  'seed',
  'durationSeconds',
  'sumoVersion',
] as const;

// Only incomparable inputs: at least one candidate differs in a Comparability_Field.
const incomparableCase = worldCaseArbitrary(worldFlagsArbitrary).filter((c) =>
  c.flags.some((f) => COMPARABILITY.some((k) => normalizeFlags(f)[k])),
);

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 19: requireComparable decides between a stored disclosure and a rejection
  it('Property 19: requireComparable decides between a stored disclosure and a rejection (Validates: Requirements 3.9, 3.10)', async () => {
    await fc.assert(
      fc.asyncProperty(
        incomparableCase,
        fc.boolean(),
        fc.constantFrom<boolean | undefined>(undefined, false),
        async ({ flags, snaps }, reverse, lenient) => {
          const [baseline, ...rawCandidates] = snaps;
          if (baseline === undefined) throw new Error('no baseline');
          const candidates = reverse ? [...rawCandidates].reverse() : rawCandidates;
          const w = new World();
          w.seedProject(PROJECT);
          for (const s of snaps) w.seedSnapshot(s);
          const h = createHandler(w.ports());
          const send = (requireComparable: boolean | undefined) =>
            h(
              eventFor('POST /comparisons', {
                sub: SUBS.admin,
                groups: ['simtj-admin'],
                body: {
                  projectId: PROJECT,
                  baselineRunId: baseline.run.runId,
                  comparisonRunIds: candidates.map((c) => c.run.runId),
                  ...(requireComparable === undefined ? {} : { requireComparable }),
                },
              }),
              CONTEXT,
            );
          // Expected field errors: one per mismatch, at the candidate's request path.
          const expected: { path: string; message: string }[] = [];
          candidates.forEach((c, k) => {
            const f = normalizeFlags(flags[rawCandidates.indexOf(c)] ?? NO_WORLD_DIFF);
            for (const field of COMPARABILITY) {
              if (f[field]) {
                expected.push({
                  path: `/comparisonRunIds/${String(k)}`,
                  message: `${field} differs from the baseline.`,
                });
              }
            }
          });
          const metaBefore = w.meta.snapshot();
          const blobsBefore = w.blobs.snapshot();
          const rejected = await send(true);
          expect(rejected.statusCode).toBe(409);
          const env = JSON.parse(rejected.body) as {
            code: string;
            fieldErrors: { path: string; code: string; message: string }[];
          };
          expect(env.code).toBe('INCOMPARABLE_RUNS');
          expect(env.fieldErrors.every((e) => e.code === 'COMPARABILITY_MISMATCH')).toBe(true);
          const norm = (xs: { path: string; message: string }[]): string[] =>
            xs.map((x) => `${x.path}|${x.message}`).sort();
          expect(norm(env.fieldErrors)).toEqual(norm(expected));
          expect(w.meta.snapshot()).toBe(metaBefore);
          expect(w.blobs.snapshot()).toBe(blobsBefore);

          // Absent or false: stored and returned as a disclosure with no deltas.
          const stored = await send(lenient);
          expect(stored.statusCode).toBe(201);
          const body = JSON.parse(stored.body) as {
            comparable: boolean;
            deltas: unknown[];
            mismatches: unknown[];
          };
          expect(body.comparable).toBe(false);
          expect(body.deltas).toEqual([]);
          expect(body.mismatches).toHaveLength(expected.length);

          // SC-4: a later requireComparable request is still rejected and writes nothing.
          const metaStored = w.meta.snapshot();
          const blobsStored = w.blobs.snapshot();
          const again = await send(true);
          expect(again.statusCode).toBe(409);
          expect(w.meta.snapshot()).toBe(metaStored);
          expect(w.blobs.snapshot()).toBe(blobsStored);
        },
      ),
    );
  });

  it('example: a comparable pair with requireComparable true is created, not rejected', async () => {
    const w = new World();
    w.seedProject(PROJECT);
    const { buildWorldSnapshots, NO_WORLD_DIFF } = await import('./testing/world-arbitraries.js');
    const draw = {
      meanTravelTimeSeconds: 1,
      meanWaitingTimeSeconds: 1,
      totalDelaySeconds: 1,
      throughputVehicles: 1,
      meanStopCount: 1,
    };
    const snaps = buildWorldSnapshots([NO_WORLD_DIFF], [draw, draw]);
    for (const s of snaps) w.seedSnapshot(s);
    const res = await createHandler(w.ports())(
      eventFor('POST /comparisons', {
        sub: SUBS.admin,
        groups: ['simtj-admin'],
        body: {
          projectId: PROJECT,
          baselineRunId: snaps[0]?.run.runId,
          comparisonRunIds: [snaps[1]?.run.runId],
          requireComparable: true,
        },
      }),
      CONTEXT,
    );
    expect(res.statusCode).toBe(201);
  });
});
