import { describe, expect, it } from 'vitest';
import { makeLifeWorld, transitionDeps, type LifeWorld } from '../../test/lifecycle-world.js';
import { ENGINE_BLOCKER, loadRealPatchValidator } from '../../test/support/scenario-engine.js';
import { patchSetBytes, seedZonaRun, type ZonaRun } from '../../test/support/zona-world.js';
import type {
  PatchValidationIssue,
  PatchValidationOutcome,
  PatchValidator,
} from '../ports/patch-validator.js';
import { runFromItem, runKey } from '../store/items.js';
import { rejectionFor, runValidator, type RunValidatorDeps } from './run-validator.js';

const encoder = new TextEncoder();
const EMPTY_PATCH = encoder.encode(
  JSON.stringify({
    schemaVersion: '1.0.0',
    baseNetworkRevisionId: 'net-fixture-zona-rio-v1',
    operations: [],
  }),
);

/** LABELLED STUB: answers with fixed issues. The real engine is exercised further below. */
const stubValidator = (issues: readonly PatchValidationIssue[] = []): PatchValidator => ({
  validate: (): PatchValidationOutcome => ({ kind: 'ISSUES', issues }),
});

const depsOf = (w: LifeWorld, validator: PatchValidator): RunValidatorDeps => ({
  ...transitionDeps(w),
  objects: w.objects,
  validator,
});

const storedRun = async (w: LifeWorld, runId: string) => {
  const item = await w.db.getItem(runKey(runId), { consistent: true });
  return runFromItem(item as never);
};

describe('run-validator (stub engine)', () => {
  it('moves a valid run CREATED → VALIDATING → QUEUED and tells the Choice to continue (9.1, 9.5)', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH);
    const out = await runValidator(depsOf(w, stubValidator()), z.state);
    expect(out).toEqual({ validation: { status: 'QUEUED' } });
    expect((await storedRun(w, z.run.runId)).status).toBe('QUEUED');
    expect(w.events.events.map((e) => e.event.type)).toEqual(['run.stage', 'run.stage']);
  });

  it('fails PATCH_SET_MISMATCH when the stored bytes do not hash to the version checksum (9.2)', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH, { versionChecksum: `sha256:${'0'.repeat(64)}` });
    const out = await runValidator(depsOf(w, stubValidator()), z.state);
    expect(out).toEqual({ validation: { status: 'FAILED' } });
    const run = await storedRun(w, z.run.runId);
    expect(run.failure).toMatchObject({
      category: 'VALIDATION_FAILED',
      code: 'PATCH_SET_MISMATCH',
    });
  });

  it('fails PATCH_SET_MISMATCH when the version operationCount differs from the patch set (9.3)', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH, { operationCount: 3 });
    await runValidator(depsOf(w, stubValidator()), z.state);
    expect((await storedRun(w, z.run.runId)).failure?.code).toBe('PATCH_SET_MISMATCH');
  });

  it('fails NETWORK_REVISION_MISMATCH when the patch set targets another revision (9.3)', async () => {
    const w = makeLifeWorld();
    const other = encoder.encode(
      JSON.stringify({
        schemaVersion: '1.0.0',
        baseNetworkRevisionId: 'net-other',
        operations: [],
      }),
    );
    const z = await seedZonaRun(w, other);
    await runValidator(depsOf(w, stubValidator()), z.state);
    expect((await storedRun(w, z.run.runId)).failure).toMatchObject({
      category: 'VALIDATION_FAILED',
      code: 'NETWORK_REVISION_MISMATCH',
    });
  });

  it('fails a patch set that is not a PatchSet, with the contract code (9.2)', async () => {
    const w = makeLifeWorld();
    const bad = encoder.encode(JSON.stringify({ schemaVersion: '1.0.0', operations: 'none' }));
    const z = await seedZonaRun(w, bad);
    await runValidator(depsOf(w, stubValidator()), z.state);
    expect((await storedRun(w, z.run.runId)).failure).toMatchObject({
      category: 'VALIDATION_FAILED',
      code: 'VALIDATION_ERROR',
    });
  });

  it('passes an ERROR_CODES issue code through and names the operation and ids (9.4)', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH);
    await runValidator(
      depsOf(
        w,
        stubValidator([
          { code: 'UNKNOWN_REFERENCE', severity: 'ERROR', opId: 'op-1', affectedIds: ['edge-9'] },
        ]),
      ),
      z.state,
    );
    expect((await storedRun(w, z.run.runId)).failure).toEqual({
      category: 'VALIDATION_FAILED',
      code: 'UNKNOWN_REFERENCE',
      message: 'Patch set check failed: UNKNOWN_REFERENCE. Operation op-1. Affected: edge-9.',
    });
  });

  it('maps an editor-only issue code to VALIDATION_ERROR and keeps the code in the message (9.4)', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH);
    await runValidator(
      depsOf(
        w,
        stubValidator([
          { code: 'INVALID_OPERATION_TARGET', severity: 'ERROR', opId: 'op-2', affectedIds: [] },
        ]),
      ),
      z.state,
    );
    expect((await storedRun(w, z.run.runId)).failure).toEqual({
      category: 'VALIDATION_FAILED',
      code: 'VALIDATION_ERROR',
      message: 'Patch set check failed: INVALID_OPERATION_TARGET. Operation op-2.',
    });
  });

  it('ignores warnings and fails on the first error only', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH);
    const out = await runValidator(
      depsOf(
        w,
        stubValidator([{ code: 'DEMAND_MAY_CHANGE', severity: 'WARNING', affectedIds: [] }]),
      ),
      z.state,
    );
    expect(out.validation.status).toBe('QUEUED');
  });

  it('returns the stored terminal status of an already CANCELLED run without a write', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH);
    await w.db.updateItem({ key: runKey(z.run.runId), set: { status: 'CANCELLED' } });
    const before = await w.db.getItem(runKey(z.run.runId));
    w.callLog.clear();
    const out = await runValidator(depsOf(w, stubValidator()), z.state);
    expect(out).toEqual({ validation: { status: 'CANCELLED' } });
    expect(await w.db.getItem(runKey(z.run.runId))).toEqual(before);
    expect(w.callLog.ofKind('db.write').filter((c) => c.ok)).toHaveLength(0);
    expect(w.events.events).toHaveLength(0);
  });

  it('a second invocation after QUEUED writes nothing and answers QUEUED (6.3)', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH);
    await runValidator(depsOf(w, stubValidator()), z.state);
    const after = await w.db.getItem(runKey(z.run.runId));
    const events = w.events.events.length;
    const again = await runValidator(depsOf(w, stubValidator()), z.state);
    expect(again).toEqual({ validation: { status: 'QUEUED' } });
    expect(await w.db.getItem(runKey(z.run.runId))).toEqual(after);
    expect(w.events.events.length).toBe(events);
  });

  it('throws on a state input that is not valid, before any write', async () => {
    const w = makeLifeWorld();
    const z = await seedZonaRun(w, EMPTY_PATCH);
    await expect(
      runValidator(depsOf(w, stubValidator()), { ...z.state, outputPrefix: 'elsewhere/' }),
    ).rejects.toThrow('the state input is not valid');
    expect((await storedRun(w, z.run.runId)).status).toBe('CREATED');
  });
});

describe('rejectionFor', () => {
  it('drops affected ids that are not plain identifiers and caps the list', () => {
    const r = rejectionFor('UNKNOWN_REFERENCE', undefined, [
      'a/b',
      'e1',
      'e2',
      'e3',
      'e4',
      'e5',
      'e6',
    ]);
    expect(r.message).toBe(
      'Patch set check failed: UNKNOWN_REFERENCE. Affected: e1, e2, e3, e4, e5.',
    );
  });
});

// The real Patch_Set_Validator over the Zona Río fixture (9.7). Skipped only while the
// scenario-engine API is unavailable in this checkout; the skip reason is ENGINE_BLOCKER.
const realValidator = await loadRealPatchValidator();
describe.skipIf(realValidator === undefined)(
  `run-validator (real scenario-engine over fixtures/zona-rio)${realValidator === undefined ? ` [blocked: ${ENGINE_BLOCKER}]` : ''}`,
  () => {
    const real = (): PatchValidator => realValidator as PatchValidator;

    it('ends a run whose operation names an absent edge in FAILED / VALIDATION_FAILED / UNKNOWN_REFERENCE (9.4, 9.7)', async () => {
      const w = makeLifeWorld();
      const z: ZonaRun = await seedZonaRun(w, patchSetBytes('bad-unknown-edge.json'));
      const out = await runValidator(depsOf(w, real()), z.state);
      // The Choice reads a non-QUEUED status, so no ECS task starts.
      expect(out).toEqual({ validation: { status: 'FAILED' } });
      const run = await storedRun(w, z.run.runId);
      expect(run.status).toBe('FAILED');
      expect(run.failure).toMatchObject({
        category: 'VALIDATION_FAILED',
        code: 'UNKNOWN_REFERENCE',
      });
      expect(run.failure?.message).toContain('edge-absent-from-zona-rio');
    });

    it('queues the Zona Río baseline (empty patch set)', async () => {
      const w = makeLifeWorld();
      const z = await seedZonaRun(w, EMPTY_PATCH);
      const out = await runValidator(depsOf(w, real()), z.state);
      expect(out).toEqual({ validation: { status: 'QUEUED' } });
    });
  },
);
