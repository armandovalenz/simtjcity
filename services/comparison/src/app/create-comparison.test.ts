import { comparisonResultKey } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import type { RunSnapshot } from '../engine/snapshots.js';
import type { Defects } from '../testing/artifacts.js';
import { fixedSnapshot } from '../testing/fixed-snapshots.js';
import { SUBS, World } from '../testing/world.js';
import { createComparison, type CreateDeps, type CreateInput } from './create-comparison.js';
import { pointerKey } from './pointer.js';
import type { MetaStore } from './ports.js';

const PROJECT = 'prj-00000000000000000000000001';
const CORRELATION = '00000000-0000-4000-8000-0000000000c1';

function baselineSnap(): RunSnapshot {
  return fixedSnapshot({ n: 1 });
}
function candidateSnap(
  n = 2,
  extra: Partial<Parameters<typeof fixedSnapshot>[0]> = {},
): RunSnapshot {
  return fixedSnapshot({
    n,
    scenarioVersionId: 'v000002',
    metrics: { meanTravelTimeSeconds: 8 },
    ...extra,
  });
}

function makeWorld(snaps: RunSnapshot[] = [baselineSnap(), candidateSnap()]): World {
  const w = new World();
  w.seedProject(PROJECT);
  for (const s of snaps) w.seedSnapshot(s);
  return w;
}

function deps(w: World, meta: MetaStore = w.meta): CreateDeps {
  return { meta, blobs: w.blobs, clock: w.clock };
}

function input(o: Partial<CreateInput['request']> = {}, sub: string = SUBS.admin): CreateInput {
  return {
    caller: { sub, role: 'simtj-admin' },
    correlationId: CORRELATION,
    request: {
      projectId: PROJECT,
      baselineRunId: baselineSnap().run.runId,
      comparisonRunIds: [candidateSnap().run.runId],
      ...o,
    },
  };
}

const resultKey = (id: string): string =>
  comparisonResultKey({ projectId: PROJECT, comparisonId: id });

describe('Feature: scenario-comparison', () => {
  describe('createComparison', () => {
    it('happy path: 201, five deltas per candidate, stored object and pointer', async () => {
      const w = makeWorld();
      const out = await createComparison(deps(w), input());
      expect(out.status).toBe(201);
      if (!('body' in out)) throw new Error('expected a body');
      const r = out.body;
      expect(r.comparable).toBe(true);
      expect(r.comparisonKind).toBe('STREET_CHANGE');
      expect(r.deltas).toHaveLength(5);
      expect(r.labels).toEqual(['SIMULATED', 'SYNTHETIC_DEMAND']);
      expect(r.correlationId).toBe(CORRELATION);
      expect(w.blobs.has(resultKey(r.comparisonId))).toBe(true);
      const pointer = await w.meta.get('projects', pointerKey(r.comparisonId));
      expect(pointer?.['createdBy']).toBe(SUBS.admin);
      expect(pointer?.['ProjectItemsPK']).toBe(`PROJECTITEMS#${PROJECT}`);
      expect(pointer?.['GSI1PK']).toBe(`PROJECT#${PROJECT}#COMPARISONS`);
      // The travel-time delta is computed from the manifests: 8 − 10.
      const d = r.deltas.find((x) => x.metric === 'meanTravelTimeSeconds');
      expect(d?.delta).toBe(-2);
      expect(d?.outcome).toBe('IMPROVED');
    });

    it('a duplicate request from another user returns 200 with the original createdBy (6.15)', async () => {
      const w = makeWorld();
      const first = await createComparison(deps(w), input());
      const second = await createComparison(deps(w), input({}, SUBS.scenarioAdmin));
      expect(second.status).toBe(200);
      if (!('body' in first) || !('body' in second)) throw new Error('expected bodies');
      expect(second.body).toEqual(first.body);
      const p = await w.meta.get('projects', pointerKey(first.body.comparisonId));
      expect(p?.['createdBy']).toBe(SUBS.admin);
      expect(w.blobs.putLog).toHaveLength(1);
    });

    it.each([412, 409] as const)(
      'an S3 %s adopts the existing object and completes the pointer (6.6)',
      async (status) => {
        const a = makeWorld();
        const first = await createComparison(deps(a), input());
        if (!('body' in first)) throw new Error('expected a body');
        const key = resultKey(first.body.comparisonId);
        const stored = await a.blobs.get(key);
        if (stored === null) throw new Error('missing object');
        const b = makeWorld();
        b.blobs.seed(key, stored);
        b.blobs.injectConflict(status);
        const out = await createComparison(deps(b), input({}, SUBS.scenarioAdmin));
        expect(out.status).toBe(201);
        if (!('body' in out)) throw new Error('expected a body');
        expect(out.body).toEqual(first.body);
        expect(await b.blobs.get(key)).toEqual(stored);
      },
    );

    it('a lost pointer race returns the winner result with 200', async () => {
      const w = makeWorld();
      let fired = false;
      const racing: MetaStore = {
        get: (t, k, o) => w.meta.get(t, k, o),
        queryGsi1: (t, q) => w.meta.queryGsi1(t, q),
        putPointerIfProjectActive: async (item, projectId) => {
          if (!fired) {
            fired = true;
            await createComparison(deps(w), input({}, SUBS.scenarioAdmin));
          }
          return w.meta.putPointerIfProjectActive(item, projectId);
        },
      };
      const out = await createComparison(deps(w, racing), input());
      expect(out.status).toBe(200);
      if (!('body' in out)) throw new Error('expected a body');
      const p = await w.meta.get('projects', pointerKey(out.body.comparisonId));
      expect(p?.['createdBy']).toBe(SUBS.scenarioAdmin);
    });

    it('a project ConditionCheck failure deletes only an object this request wrote (SC-12)', async () => {
      const w = makeWorld();
      const gone: MetaStore = {
        get: (t, k, o) => w.meta.get(t, k, o),
        queryGsi1: (t, q) => w.meta.queryGsi1(t, q),
        putPointerIfProjectActive: (item, projectId) => {
          w.meta.setDeleting(projectId);
          return w.meta.putPointerIfProjectActive(item, projectId);
        },
      };
      const out = await createComparison(deps(w, gone), input());
      expect(out.status).toBe(404);
      if (!('envelope' in out)) throw new Error('expected an envelope');
      expect(out.envelope.message).toBe('Not found.');
      expect(w.blobs.deleteLog).toHaveLength(1);
      expect(w.blobs.snapshot()).not.toContain('comparison');
    });

    it('a pre-existing object is not deleted when the project is gone', async () => {
      const a = makeWorld();
      const first = await createComparison(deps(a), input());
      if (!('body' in first)) throw new Error('expected a body');
      const key = resultKey(first.body.comparisonId);
      const stored = await a.blobs.get(key);
      if (stored === null) throw new Error('missing object');
      const b = makeWorld();
      b.blobs.seed(key, stored);
      const gone: MetaStore = {
        get: (t, k, o) => b.meta.get(t, k, o),
        queryGsi1: (t, q) => b.meta.queryGsi1(t, q),
        putPointerIfProjectActive: (item, projectId) => {
          b.meta.setDeleting(projectId);
          return b.meta.putPointerIfProjectActive(item, projectId);
        },
      };
      const out = await createComparison(deps(b, gone), input());
      expect(out.status).toBe(404);
      expect(b.blobs.deleteLog).toHaveLength(0);
      expect(b.blobs.has(key)).toBe(true);
    });

    it('a failed cleanup delete is logged as STORE_UNAVAILABLE and still gives 404', async () => {
      const w = makeWorld();
      w.blobs.failNext('deleteWritten');
      const gone: MetaStore = {
        get: (t, k, o) => w.meta.get(t, k, o),
        queryGsi1: (t, q) => w.meta.queryGsi1(t, q),
        putPointerIfProjectActive: (item, projectId) => {
          w.meta.setDeleting(projectId);
          return w.meta.putPointerIfProjectActive(item, projectId);
        },
      };
      const out = await createComparison(deps(w, gone), input());
      expect(out.status).toBe(404);
      expect(out.log.failureCategory).toBe('STORE_UNAVAILABLE');
    });

    const defectCases: [string, Defects][] = [
      ['MANIFEST_MISSING', { manifestMissing: true }],
      ['MANIFEST_CHECKSUM', { manifestChecksumBad: true }],
      ['MANIFEST_CONTRACT', { manifestGarbage: true }],
      ['MANIFEST_RUN_FIELDS', { manifestSeedMismatch: true }],
      ['METRICS_KEY', { metricsKeyDuplicated: true }],
      ['METRICS_MISSING', { metricsMissing: true }],
      ['METRICS_CHECKSUM', { metricsChecksumBad: true }],
      ['METRICS_CONTRACT', { metricsExtraKey: true }],
      ['METRICS_RUN_ID', { metricsRunIdOther: 'run-0000000000000000000000ffff' }],
    ];
    it.each(defectCases)(
      '%s: 500, nothing written, log names the run and the check but no metric value',
      async (check, defect) => {
        const w = new World();
        w.seedProject(PROJECT);
        w.seedSnapshot(baselineSnap());
        w.seedSnapshot(candidateSnap(), defect);
        const before = w.blobs.snapshot();
        const out = await createComparison(deps(w), input());
        expect(out.status).toBe(500);
        if (!('envelope' in out)) throw new Error('expected an envelope');
        expect(out.envelope.code).toBe('INTERNAL_ERROR');
        expect(out.log.failureCategory).toBe('RUN_ARTIFACT_INVALID');
        expect(out.log.failedCheck).toBe(check);
        expect(out.log.failedRunId).toBe(candidateSnap().run.runId);
        expect(JSON.stringify(out.log)).not.toMatch(/meanTravelTimeSeconds|"8"/);
        expect(w.blobs.snapshot()).toBe(before);
        expect(w.blobs.putLog).toHaveLength(0);
      },
    );

    it('a scenario version that does not match the run is a VERSION failure', async () => {
      const w = new World();
      w.seedProject(PROJECT);
      w.seedSnapshot(baselineSnap());
      w.seedSnapshot(candidateSnap());
      // Replace the candidate version by one with another network revision id on a wrong key.
      const c = candidateSnap();
      w.meta.seed('projects', {
        ...c.version,
        versionId: 'v000009',
        PK: `SCENARIO#${c.version.scenarioId}`,
        SK: `VERSION#${c.version.versionId}`,
      });
      const out = await createComparison(deps(w), input());
      expect(out.status).toBe(500);
      expect(out.log.failedCheck).toBe('VERSION');
    });

    it('a huge percentage is declared OUT_OF_RANGE, not an error (CR-04)', async () => {
      const w = makeWorld([
        fixedSnapshot({ n: 1, metrics: { meanTravelTimeSeconds: 1e-12 } }),
        candidateSnap(2, { metrics: { meanTravelTimeSeconds: 1e9 } }),
      ]);
      const out = await createComparison(deps(w), input());
      expect(out.status).toBe(201);
      if (!('body' in out)) throw new Error('expected a body');
      const d = out.body.deltas.find((x) => x.metric === 'meanTravelTimeSeconds');
      expect(d?.deltaPercent).toBeNull();
      expect(d?.deltaPercentReason).toBe('OUT_OF_RANGE');
    });

    it('a zero baseline gives a null percentage with ZERO_BASELINE, never 0 or Infinity', async () => {
      const w = makeWorld([
        fixedSnapshot({ n: 1, metrics: { meanStopCount: 0 } }),
        candidateSnap(2, { metrics: { meanStopCount: 3 } }),
      ]);
      const out = await createComparison(deps(w), input());
      if (!('body' in out)) throw new Error('expected a body');
      const d = out.body.deltas.find((x) => x.metric === 'meanStopCount');
      expect(d?.deltaPercent).toBeNull();
      expect(d?.deltaPercentReason).toBe('ZERO_BASELINE');
      expect(JSON.stringify(out.body)).not.toMatch(/Infinity|NaN/);
    });

    it('incomparable runs are disclosed, not compared, and are stored when not required', async () => {
      const w = makeWorld([baselineSnap(), candidateSnap(2, { seed: 7 })]);
      const out = await createComparison(deps(w), input());
      expect(out.status).toBe(201);
      if (!('body' in out)) throw new Error('expected a body');
      expect(out.body.comparable).toBe(false);
      expect(out.body.deltas).toEqual([]);
      expect(out.body.mismatches.map((m) => m.field)).toEqual(['seed']);
    });

    it('requireComparable on an incomparable pair is 409 at the candidate path and writes nothing (3.9)', async () => {
      const w = makeWorld([baselineSnap(), candidateSnap(2, { seed: 7 })]);
      const metaBefore = w.meta.snapshot();
      const out = await createComparison(deps(w), input({ requireComparable: true }));
      expect(out.status).toBe(409);
      if (!('envelope' in out)) throw new Error('expected an envelope');
      expect(out.envelope.code).toBe('INCOMPARABLE_RUNS');
      expect(out.envelope.fieldErrors).toEqual([
        {
          path: '/comparisonRunIds/0',
          code: 'COMPARABILITY_MISMATCH',
          message: 'seed differs from the baseline.',
        },
      ]);
      expect(w.blobs.putLog).toHaveLength(0);
      expect(w.meta.snapshot()).toBe(metaBefore);
    });

    it('SC-4: requireComparable on a stored incomparable result is 409 on replay', async () => {
      const w = makeWorld([baselineSnap(), candidateSnap(2, { seed: 7 })]);
      expect((await createComparison(deps(w), input())).status).toBe(201);
      const replay = await createComparison(deps(w), input({ requireComparable: true }));
      expect(replay.status).toBe(409);
    });

    it('a run that is not SUCCEEDED is RUN_NOT_SUCCEEDED with its status, and nothing is read', async () => {
      const w = makeWorld([baselineSnap()]);
      const c = candidateSnap();
      const dropped = new Set(['resultManifestS3Key', 'runFingerprint', 'resultManifestChecksum']);
      const rest = Object.fromEntries(Object.entries(c.run).filter(([k]) => !dropped.has(k)));
      w.meta.seed('simulations', {
        ...rest,
        status: 'QUEUED',
        PK: `RUN#${c.run.runId}`,
        SK: 'META',
      });
      const out = await createComparison(deps(w), input());
      expect(out.status).toBe(400);
      if (!('envelope' in out)) throw new Error('expected an envelope');
      expect(out.envelope.fieldErrors).toEqual([
        {
          path: '/comparisonRunIds/0',
          code: 'RUN_NOT_SUCCEEDED',
          message: 'Run status is QUEUED.',
        },
      ]);
      expect(w.blobs.getLog).toHaveLength(0);
    });

    it('a missing run is 404 "Not found." with no field error', async () => {
      const w = makeWorld([baselineSnap()]);
      const out = await createComparison(deps(w), input());
      expect(out.status).toBe(404);
      if (!('envelope' in out)) throw new Error('expected an envelope');
      expect(out.envelope.message).toBe('Not found.');
      expect(out.envelope.fieldErrors).toBeUndefined();
    });

    it('a run in another visible project is RUN_PROJECT_MISMATCH at its request path', async () => {
      const other = 'prj-00000000000000000000000002';
      const w = makeWorld([baselineSnap()]);
      w.seedProject(other);
      const foreign = candidateSnap();
      w.seedSnapshot({ ...foreign, run: { ...foreign.run, projectId: other } });
      const out = await createComparison(deps(w), input());
      expect(out.status).toBe(400);
      if (!('envelope' in out)) throw new Error('expected an envelope');
      expect(out.envelope.fieldErrors?.[0]).toMatchObject({
        path: '/comparisonRunIds/0',
        code: 'RUN_PROJECT_MISMATCH',
      });
    });

    it('a run in a project the caller cannot see is 404, not a mismatch', async () => {
      const other = 'prj-00000000000000000000000002';
      const w = makeWorld([baselineSnap()]);
      w.seedProject(other);
      const foreign = candidateSnap();
      w.seedSnapshot({ ...foreign, run: { ...foreign.run, projectId: other } });
      const out = await createComparison(deps(w), {
        ...input(),
        caller: { sub: SUBS.runner, role: 'simtj-scenario-runner' },
      });
      expect(out.status).toBe(404);
    });

    it('a store fault is 503 and retryable; a retry completes without a second object (6.7)', async () => {
      const w = makeWorld();
      w.meta.failNext('putPointerIfProjectActive');
      const first = await createComparison(deps(w), input());
      expect(first.status).toBe(503);
      if (!('envelope' in first)) throw new Error('expected an envelope');
      expect(first.envelope.retryable).toBe(true);
      expect(w.blobs.putLog).toHaveLength(1);
      const retry = await createComparison(deps(w), input());
      expect(retry.status).toBe(201);
      expect(w.blobs.putLog).toHaveLength(2);
      if (!('body' in retry)) throw new Error('expected a body');
      const stored = await w.blobs.get(resultKey(retry.body.comparisonId));
      expect(stored).not.toBeNull();
    });
  });
});
