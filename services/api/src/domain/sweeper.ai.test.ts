// IR-023: the sweeper refuses demand keys and sweeps stranded AI artifacts
// (`ai/{requestId}/result.json`, `ai/evaluations/{reportId}/report.json`) only when unreferenced,
// with the A-47 safeguard (a project being deleted is left to the Project_Delete_Worker).
import {
  aiResultKey,
  demandBuildInputsKey,
  demandManifestKey,
  demandOdInputsKey,
  demandRoutesKey,
  demandTripsKey,
  demandVtypesKey,
  evaluationReportKey,
  projectItemsPartitionValue,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MemoryBlob, MemoryDb, TestClock } from '../adapters/memory/index.js';
import { createCapturingLogger } from '../log/logger.js';
import { projectKey } from '../store/items.js';
import {
  MAX_PROJECT_ITEMS_ENUMERATED,
  classifyObject,
  createReferenceLookup,
  isSweepableKind,
  parseEvaluationReportKey,
  runSweep,
  type ProjectState,
  type ReferenceLookup,
} from './sweeper.js';

const P = 'prj-01aaaa';
const HOUR = 3_600_000;
const REQ = 'req-01aaaa';
const REP = 'rep-01aaaa';
const resultKey = aiResultKey({ projectId: P, requestId: REQ });
const reportKey = evaluationReportKey({ projectId: P, reportId: REP });
const demandKeys = [
  demandManifestKey({ projectId: P, demandRevisionId: 'demand-01aaaa' }),
  demandOdInputsKey({ projectId: P, demandRevisionId: 'demand-01aaaa' }),
  demandVtypesKey({ projectId: P, demandRevisionId: 'demand-01aaaa' }),
  demandTripsKey({ projectId: P, demandRevisionId: 'demand-01aaaa' }),
  demandRoutesKey({ projectId: P, demandRevisionId: 'demand-01aaaa' }),
  demandBuildInputsKey({ projectId: P, demandBuildId: 'dbuild-01aaaa' }),
];

const noAreas = {
  area: () => Promise.resolve(null),
  zoneSetExists: () => Promise.resolve(false),
  versionExists: () => Promise.resolve(false),
};
const refs = (over: Partial<ReferenceLookup>): ReferenceLookup => ({ ...noAreas, ...over });

describe('IR-023 demand keys are refused', () => {
  it('no demand kind is sweepable, at any age, even with nothing referencing it', async () => {
    const lookup = refs({
      projectState: () => Promise.resolve('MISSING'),
      planningRequest: () => Promise.resolve(null),
      evaluationReportReferenced: () => Promise.resolve(false),
    });
    for (const key of demandKeys) {
      expect(await classifyObject({ key, ageHours: 100_000 }, lookup), key).toBe('KEEP_REFERENCED');
    }
    for (const kind of [
      'demandManifest',
      'demandOdInputs',
      'demandVtypes',
      'demandTrips',
      'demandRoutes',
      'demandBuildInputs',
    ] as const) {
      expect(isSweepableKind(kind)).toBe(false);
    }
  });

  it('a sweep over an old demand revision deletes nothing and does not even scan it', async () => {
    const clock = new TestClock();
    const blob = new MemoryBlob({ clock });
    const db = new MemoryDb({ clock });
    for (const key of demandKeys)
      await blob.putImmutable(key, new Uint8Array([1]), 'application/json');
    clock.advanceMs(1000 * HOUR);
    const summary = await runSweep(
      { clock, blob, db, logger: createCapturingLogger() },
      { deadlineEpochMs: clock.now().getTime() + 60_000 },
    );
    expect(summary).toMatchObject({ scanned: 0, deleted: 0 });
    expect([...blob.currentKeys()].sort()).toEqual([...demandKeys].sort());
  });
});

describe('IR-023 planning results', () => {
  const decide = (state: ProjectState, status: string | null, ageHours = 48) =>
    classifyObject(
      { key: resultKey, ageHours },
      refs({
        projectState: () => Promise.resolve(state),
        planningRequest: () => Promise.resolve(status === null ? null : { status }),
      }),
    );

  it('deletes only the artifact of a FAILED request, older than 24 hours', async () => {
    expect(await decide('ACTIVE', 'FAILED')).toBe('DELETE');
    expect(await decide('ACTIVE', 'FAILED', 23.9)).toBe('KEEP_YOUNG');
    for (const status of ['SUCCEEDED', 'RUNNING', 'QUEUED', 'SOMETHING_NEW']) {
      expect(await decide('ACTIVE', status), status).toBe('KEEP_REFERENCED');
    }
  });

  it('A-47: keeps everything under a project that is being deleted', async () => {
    expect(await decide('DELETING', 'FAILED')).toBe('KEEP_REFERENCED');
    expect(await decide('DELETING', null)).toBe('KEEP_REFERENCED');
  });

  it('a missing request is stranded only when the project itself is gone', async () => {
    expect(await decide('ACTIVE', null)).toBe('KEEP_REFERENCED');
    expect(await decide('MISSING', null)).toBe('DELETE');
  });

  it('keeps the artifact when the lookup cannot resolve AI references', async () => {
    expect(await classifyObject({ key: resultKey, ageHours: 48 }, refs({}))).toBe(
      'KEEP_REFERENCED',
    );
  });
});

describe('IR-023 evaluation reports', () => {
  const decide = (state: ProjectState, referenced: boolean | null) =>
    classifyObject(
      { key: reportKey, ageHours: 48 },
      refs({
        projectState: () => Promise.resolve(state),
        evaluationReportReferenced: () => Promise.resolve(referenced),
      }),
    );

  it('deletes an unreferenced report, keeps a referenced one or one it cannot tell', async () => {
    expect(await decide('ACTIVE', false)).toBe('DELETE');
    expect(await decide('ACTIVE', true)).toBe('KEEP_REFERENCED');
    expect(await decide('ACTIVE', null)).toBe('KEEP_REFERENCED');
  });

  it('A-47: keeps a report under a deleting project; a vanished project proves it stranded', async () => {
    expect(await decide('DELETING', false)).toBe('KEEP_REFERENCED');
    expect(await decide('MISSING', true)).toBe('DELETE');
  });

  it('parseEvaluationReportKey accepts only the exact builder output', () => {
    expect(parseEvaluationReportKey(reportKey)).toEqual({ projectId: P, reportId: REP });
    for (const bad of [
      `projects/${P}/ai/evaluations/${REQ}/report.json`,
      `projects/${P}/ai/evaluations/${REP}/report.json.bak`,
      `projects/${P}/ai/evaluations/${REP}/x/report.json`,
      resultKey,
    ]) {
      expect(parseEvaluationReportKey(bad), bad).toBeNull();
    }
  });
});

describe('IR-023 sweep over the stores', () => {
  function world() {
    const clock = new TestClock();
    const blob = new MemoryBlob({ clock });
    const db = new MemoryDb({ clock });
    return { clock, blob, db, logger: createCapturingLogger() };
  }
  const put = (w: ReturnType<typeof world>, key: string) =>
    w.blob.putImmutable(key, new Uint8Array([1]), 'application/json');
  const evalReq = (reportId: string | undefined, requestId: string, project = P) => ({
    PK: `EVALREQ#${requestId}`,
    SK: 'META',
    ProjectItemsPK: projectItemsPartitionValue({ projectId: project }),
    projectId: project,
    requestId,
    status: reportId === undefined ? 'FAILED' : 'SUCCEEDED',
    ...(reportId === undefined ? {} : { reportId }),
  });
  const run = (w: ReturnType<typeof world>) =>
    runSweep(w, { deadlineEpochMs: w.clock.now().getTime() + 60_000 });

  it('deletes stranded results and reports, keeps referenced, young and deleting-project ones', async () => {
    const w = world();
    const strandedResult = aiResultKey({ projectId: P, requestId: 'req-failed1' });
    const keptResult = aiResultKey({ projectId: P, requestId: 'req-done001' });
    const runningResult = aiResultKey({ projectId: P, requestId: 'req-running' });
    const strandedReport = evaluationReportKey({ projectId: P, reportId: 'rep-stranded' });
    const keptReport = evaluationReportKey({ projectId: P, reportId: 'rep-kept001' });
    const Q = 'prj-01bbbb';
    const deletingResult = aiResultKey({ projectId: Q, requestId: 'req-failed2' });
    const deletingReport = evaluationReportKey({ projectId: Q, reportId: 'rep-qqqqqqq' });
    const all = [
      strandedResult,
      keptResult,
      runningResult,
      strandedReport,
      keptReport,
      deletingResult,
      deletingReport,
    ];
    for (const key of all) await put(w, key);
    const planreq = (requestId: string, status: string, projectId = P) => ({
      PK: `PLANREQ#${requestId}`,
      SK: 'META',
      projectId,
      status,
    });
    await w.db.put({ ...projectKey(P), projectId: P });
    await w.db.put({ ...projectKey(Q), projectId: Q, deleting: true });
    await w.db.put(planreq('req-failed1', 'FAILED'));
    await w.db.put(planreq('req-done001', 'SUCCEEDED'));
    await w.db.put(planreq('req-running', 'RUNNING'));
    await w.db.put(planreq('req-failed2', 'FAILED', Q));
    await w.db.put(evalReq('rep-kept001', 'req-evalok01'));
    await w.db.put(evalReq(undefined, 'req-evalbad1'));
    w.clock.advanceMs(25 * HOUR);
    const young = aiResultKey({ projectId: P, requestId: 'req-young001' });
    await put(w, young);
    await w.db.put(planreq('req-young001', 'FAILED'));
    const summary = await run(w);
    expect(summary).toMatchObject({ deleted: 2, unparsed: 0, errors: 0, truncated: false });
    expect([...w.blob.currentKeys()].sort()).toEqual(
      [keptResult, runningResult, keptReport, deletingResult, deletingReport, young].sort(),
    );
  });

  it('keeps every report of a project with more items than the enumeration cap', async () => {
    const w = world();
    await w.db.put({ ...projectKey(P), projectId: P });
    await put(w, reportKey);
    for (let i = 0; i <= MAX_PROJECT_ITEMS_ENUMERATED; i += 1) {
      await w.db.put({
        PK: `JUNK#${String(i)}`,
        SK: 'META',
        ProjectItemsPK: projectItemsPartitionValue({ projectId: P }),
      });
    }
    w.clock.advanceMs(25 * HOUR);
    const decision = await classifyObject(
      { key: reportKey, ageHours: 25 },
      createReferenceLookup(w.db),
    );
    expect(decision).toBe('KEEP_REFERENCED');
    expect((await run(w)).deleted).toBe(0);
  });

  it('never deletes a report named by an Evaluation_Request, whatever that request status is', async () => {
    const w = world();
    await w.db.put({ ...projectKey(P), projectId: P });
    await put(w, reportKey);
    await w.db.put({ ...evalReq(REP, 'req-evalok01'), status: 'RUNNING' });
    w.clock.advanceMs(25 * HOUR);
    expect((await run(w)).deleted).toBe(0);
    expect(w.blob.currentKeys()).toContain(reportKey);
  });
});

describe('IR-023 properties', () => {
  // Validates: Requirements 14.2, 14.3 (extended by IR-023): a DELETE of an AI artifact implies it
  // is old, its project is not being deleted, and nothing references it.
  it('classifyObject deletes an AI artifact only when old, not under a deleting project and unreferenced', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(resultKey, reportKey),
        fc.oneof(fc.constantFrom(0, 23.99, 24, 25), fc.double({ min: 0, max: 500, noNaN: true })),
        fc.constantFrom<ProjectState | undefined>('ACTIVE', 'DELETING', 'MISSING', undefined),
        fc.constantFrom<string | null | undefined>(
          'FAILED',
          'SUCCEEDED',
          'RUNNING',
          'QUEUED',
          'WHATEVER',
          null,
          undefined,
        ),
        fc.constantFrom<boolean | null | undefined>(true, false, null, undefined),
        async (key, ageHours, state, status, referenced) => {
          const lookup = refs({
            ...(state === undefined ? {} : { projectState: () => Promise.resolve(state) }),
            ...(status === undefined
              ? {}
              : {
                  planningRequest: () => Promise.resolve(status === null ? null : { status }),
                }),
            ...(referenced === undefined
              ? {}
              : { evaluationReportReferenced: () => Promise.resolve(referenced) }),
          });
          const decision = await classifyObject({ key, ageHours }, lookup);
          if (decision !== 'DELETE') return;
          expect(ageHours).toBeGreaterThanOrEqual(24);
          expect(state === 'ACTIVE' || state === 'MISSING').toBe(true);
          if (key === resultKey) {
            expect(status === 'FAILED' || (state === 'MISSING' && status === null)).toBe(true);
          } else {
            expect(state === 'MISSING' || referenced === false).toBe(true);
          }
        },
      ),
    );
  });

  it('demand keys are never anything but KEEP_REFERENCED once old enough, for any lookup answer', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...demandKeys),
        fc.double({ min: 24, max: 1e6, noNaN: true }),
        fc.constantFrom<ProjectState>('ACTIVE', 'DELETING', 'MISSING'),
        fc.boolean(),
        async (key, ageHours, state, found) => {
          const lookup = refs({
            area: () => Promise.resolve(null),
            projectState: () => Promise.resolve(state),
            planningRequest: () => Promise.resolve(found ? { status: 'FAILED' } : null),
            evaluationReportReferenced: () => Promise.resolve(false),
          });
          expect(await classifyObject({ key, ageHours }, lookup)).toBe('KEEP_REFERENCED');
        },
      ),
    );
  });
});
