import { RunInputManifestSchema, projectItemsPartitionValue, runInputKey } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { activeRunsKey, dayCounterKey, idempotencyRecordKey, runKey } from '../store/items.js';
import {
  ADMIN_SUB,
  DEFAULT_LIMITS,
  IDEMPOTENCY_KEY,
  OUTSIDER_SUB,
  PLAYER_SUB,
  PROJECT_ID,
  RUNNER2_SUB,
  RUNNER_SUB,
  apiEvent,
  createRunBody,
  fixture,
  hideItem,
  makeApi,
  parseJson,
  postRun,
  type Api,
} from '../../test/world.js';
import { runCreate } from './run-create.js';

const call = (api: Api, event: Parameters<typeof runCreate>[1]) => runCreate(api.deps, event);
const projectItems = async (api: Api) =>
  (
    await api.db.query({
      index: 'ProjectItemsIndex',
      pk: projectItemsPartitionValue({ projectId: PROJECT_ID }),
    })
  ).items;
const runItems = async (api: Api) =>
  (await projectItems(api)).filter((i) => String(i['PK']).startsWith('RUN#'));
const counter = async (api: Api) => (await api.db.getItem(activeRunsKey()))?.['activeRuns'];

interface RunBody {
  runId: string;
  status: string;
  seed: number;
  durationSeconds: number;
  createdBy: string;
  executionArn?: string;
  failure?: { category: string; code: string };
}
interface ErrBody {
  code: string;
  message: string;
  correlationId: string;
  retryable: boolean;
  fieldErrors?: { path: string; code: string }[];
}

describe('run-create (in-memory ports)', () => {
  it('creates a run: 202, defaults, execution started, input object written (1.1, 1.9, 1.12, 1.13)', async () => {
    const api = await makeApi();
    const result = await call(api, postRun());
    expect(result.statusCode).toBe(202);
    const run = parseJson<RunBody>(result);
    expect(run).toMatchObject({
      status: 'CREATED',
      seed: 42,
      durationSeconds: 3600,
      createdBy: RUNNER_SUB,
    });
    expect(run.runId).toMatch(/^run-[a-z0-9]+$/);
    expect(run.executionArn).toContain(`:${run.runId}`);

    // The execution is named after the run and carries the documented input.
    expect(api.sfn.executions.size).toBe(1);
    const execution = api.sfn.executions.get(run.runId);
    const input = JSON.parse(execution?.input ?? '{}') as Record<string, unknown>;
    const key = runInputKey({ projectId: PROJECT_ID, runId: run.runId, name: 'run-input.json' });
    expect(input).toEqual({
      runId: run.runId,
      projectId: PROJECT_ID,
      correlationId: result.headers['X-Correlation-Id'],
      runInputManifestKey: key,
      outputPrefix: `projects/${PROJECT_ID}/runs/${run.runId}/outputs/`,
      maxRuntimeSeconds: 3480,
    });

    // The input object parses as a RunInputManifest and carries the correlation ID.
    const stored = api.objects.objects.get(key);
    expect(stored?.metadata).toEqual({ 'correlation-id': result.headers['X-Correlation-Id'] });
    const manifest = RunInputManifestSchema.parse(
      JSON.parse(new TextDecoder().decode(stored?.body)),
    );
    expect(manifest.artifacts.map((a) => a.role)).toEqual([
      'network',
      'networkManifest',
      'roads',
      'patchSet',
      'demandManifest',
      'vtypes',
      'routes',
    ]);
    expect(manifest.maxRuntimeSeconds).toBe(3480);
    expect(manifest.telemetry).toBe(false);

    // Both counters moved, and the record and run carry ProjectItemsPK.
    expect(await counter(api)).toBe(1);
    expect((await api.db.getItem(dayCounterKey(RUNNER_SUB, '2026-01-01')))?.['runCount']).toBe(1);
    const items = await projectItems(api);
    expect(items.map((i) => String(i['PK'])).sort()).toEqual(
      [`IDEMP#${RUNNER_SUB}`, `RUN#${run.runId}`].sort(),
    );
  });

  it('takes seed, duration and telemetry from the request', async () => {
    const api = await makeApi();
    const result = await call(
      api,
      postRun(createRunBody({ seed: 7, durationSeconds: 900, telemetry: true })),
    );
    expect(result.statusCode).toBe(202);
    const run = parseJson<RunBody>(result);
    expect(run).toMatchObject({ seed: 7, durationSeconds: 900 });
    const key = runInputKey({ projectId: PROJECT_ID, runId: run.runId, name: 'run-input.json' });
    const manifest = JSON.parse(new TextDecoder().decode(api.objects.objects.get(key)?.body)) as {
      telemetry: boolean;
    };
    expect(manifest.telemetry).toBe(true);
  });

  it('answers a retry with the same key and body with 200 and the same run (1.6)', async () => {
    const api = await makeApi();
    const first = parseJson<RunBody>(await call(api, postRun()));
    const again = await call(api, postRun());
    expect(again.statusCode).toBe(200);
    expect(parseJson<RunBody>(again).runId).toBe(first.runId);
    expect(api.sfn.executions.size).toBe(1);
    expect(await counter(api)).toBe(1);
    expect(await runItems(api)).toHaveLength(1);
  });

  it('treats a key order change as the same body, and a different body as a conflict (1.7)', async () => {
    const api = await makeApi();
    const first = parseJson<RunBody>(await call(api, postRun(createRunBody({ seed: 5 }))));
    const reordered = JSON.stringify({
      seed: 5,
      scenarioVersionId: 'v000001',
      scenarioId: 'scn-zonario',
      projectId: PROJECT_ID,
    });
    const same = await call(api, postRun(reordered));
    expect(same.statusCode).toBe(200);
    expect(parseJson<RunBody>(same).runId).toBe(first.runId);
    const other = await call(api, postRun(createRunBody({ seed: 6 })));
    expect(other.statusCode).toBe(409);
    expect(parseJson<ErrBody>(other)).toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
      retryable: false,
    });
    expect(api.sfn.executions.size).toBe(1);
  });

  it('gives the same key from another caller its own run', async () => {
    const api = await makeApi();
    const a = parseJson<RunBody>(await call(api, postRun()));
    const b = parseJson<RunBody>(await call(api, postRun(undefined, { sub: RUNNER2_SUB })));
    expect(b.runId).not.toBe(a.runId);
    expect(await api.db.getItem(idempotencyRecordKey(RUNNER2_SUB, IDEMPOTENCY_KEY))).toBeDefined();
  });

  it('creates a new run once the idempotency record has expired (1.6)', async () => {
    const api = await makeApi();
    const first = parseJson<RunBody>(await call(api, postRun()));
    api.clock.advanceMs(24 * 60 * 60 * 1000 + 2000);
    const second = await call(api, postRun());
    expect(second.statusCode).toBe(202);
    expect(parseJson<RunBody>(second).runId).not.toBe(first.runId);
  });

  it('gives an idempotent retry from a caller who lost membership 404 (18.7)', async () => {
    const api = await makeApi();
    await call(api, postRun());
    const lost = hideItem(api.db, { PK: `PROJECT#${PROJECT_ID}`, SK: `MEMBER#${RUNNER_SUB}` });
    const result = await runCreate({ ...api.deps, db: lost }, postRun());
    expect(result.statusCode).toBe(404);
    expect(parseJson<ErrBody>(result).message).toBe('Not found.');
    expect(api.sfn.executions.size).toBe(1);
  });

  it('gives a non-member the same 404 as a missing project, and writes nothing (18.4)', async () => {
    const api = await makeApi();
    const nonMember = await call(api, postRun(undefined, { sub: OUTSIDER_SUB }));
    const missing = await call(
      api,
      postRun(createRunBody({ projectId: 'prj-missing' }), {
        sub: ADMIN_SUB,
        groups: ['simtj-admin'],
      }),
    );
    expect(nonMember.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(parseJson<ErrBody>(nonMember).message).toBe(parseJson<ErrBody>(missing).message);
    expect(api.callLog.entries).toEqual([]);
  });

  it('lets an Admin run without a membership item (18.3)', async () => {
    const api = await makeApi();
    const result = await call(api, postRun(undefined, { sub: ADMIN_SUB, groups: ['simtj-admin'] }));
    expect(result.statusCode).toBe(202);
  });

  it('refuses a caller without run.create with 403 and an empty write log (18.5)', async () => {
    const api = await makeApi();
    const result = await call(
      api,
      postRun(undefined, { sub: PLAYER_SUB, groups: ['simtj-player'] }),
    );
    expect(result.statusCode).toBe(403);
    expect(parseJson<ErrBody>(result).code).toBe('FORBIDDEN');
    expect(api.callLog.entries).toEqual([]);
    expect(api.sfn.executions.size).toBe(0);
  });

  it('refuses no group, two groups and an unknown group with 403 and writes nothing (18.2)', async () => {
    const api = await makeApi();
    for (const groups of [
      [],
      ['simtj-scenario-runner', 'simtj-admin'],
      ['wizard'],
      'simtj-admin simtj-player',
    ]) {
      const result = await call(api, postRun(undefined, { groups }));
      expect(result.statusCode).toBe(403);
      expect(parseJson<ErrBody>(result).code).toBe('FORBIDDEN');
    }
    expect(await call(api, postRun(undefined, { noClaims: true }))).toMatchObject({
      statusCode: 403,
    });
    expect(api.callLog.entries).toEqual([]);
  });

  it('ignores a role sent in a header or the body (18.1)', async () => {
    const api = await makeApi();
    const result = await call(
      api,
      postRun(undefined, {
        sub: PLAYER_SUB,
        groups: ['simtj-player'],
        headers: { 'X-Role': 'simtj-admin', 'cognito:groups': 'simtj-admin' },
      }),
    );
    expect(result.statusCode).toBe(403);
    const withBodyRole = await call(
      api,
      postRun(createRunBody({ role: 'simtj-admin' }), {
        sub: PLAYER_SUB,
        groups: ['simtj-player'],
      }),
    );
    expect(withBodyRole.statusCode).toBe(400);
    expect(api.callLog.entries).toEqual([]);
  });

  it('gives a project that is being deleted the same 404 (geo X-19)', async () => {
    const api = await makeApi();
    await api.db.updateItem({
      key: { PK: `PROJECT#${PROJECT_ID}`, SK: 'META' },
      set: { deleting: true },
    });
    api.callLog.clear();
    const result = await call(api, postRun());
    expect(result.statusCode).toBe(404);
    expect(api.callLog.entries).toEqual([]);
  });

  it('rejects createdBy, status and runId in the body as undeclared fields (1.3, 1.13)', async () => {
    const api = await makeApi();
    for (const extra of [
      { createdBy: OUTSIDER_SUB },
      { status: 'SUCCEEDED' },
      { runId: 'run-x' },
    ]) {
      const result = await call(api, postRun(createRunBody(extra)));
      expect(result.statusCode).toBe(400);
      const body = parseJson<ErrBody>(result);
      expect(body.code).toBe('VALIDATION_ERROR');
      expect(body.fieldErrors?.[0]?.code).toBe('UNDECLARED_PROPERTY');
    }
    expect(api.callLog.entries).toEqual([]);
  });

  it('takes createdBy from the token, not from a header (1.13)', async () => {
    const api = await makeApi();
    const result = await call(
      api,
      postRun(undefined, { headers: { 'X-Created-By': OUTSIDER_SUB, 'X-Role': 'simtj-admin' } }),
    );
    expect(parseJson<RunBody>(result).createdBy).toBe(RUNNER_SUB);
  });

  it('rejects a bad body, a missing body and a missing key with 400 and writes nothing', async () => {
    const api = await makeApi();
    const missingKey = apiEvent({ routeKey: 'POST /runs', body: createRunBody() });
    const noBody = apiEvent({
      routeKey: 'POST /runs',
      headers: { 'Idempotency-Key': IDEMPOTENCY_KEY },
    });
    for (const event of [
      missingKey,
      noBody,
      postRun('{not json'),
      postRun(createRunBody({ seed: -1 })),
    ]) {
      const result = await call(api, event);
      expect(result.statusCode).toBe(400);
      expect(parseJson<ErrBody>(result)).toMatchObject({
        code: 'VALIDATION_ERROR',
        retryable: false,
      });
    }
    expect(api.callLog.entries).toEqual([]);
  });

  it('returns 503 with the precomputed message while the Fallback_Flag is precomputed (7.9)', async () => {
    const api = await makeApi({ fallback: 'precomputed' });
    const result = await call(api, postRun());
    expect(result.statusCode).toBe(503);
    expect(parseJson<ErrBody>(result)).toMatchObject({
      code: 'SERVICE_UNAVAILABLE',
      message: 'The demo is showing precomputed replay data. New runs are paused.',
      retryable: true,
    });
    expect(api.callLog.entries).toEqual([]);
  });

  it('accepts runs when the Fallback_Flag is off', async () => {
    const api = await makeApi({ fallback: 'off' });
    expect((await call(api, postRun())).statusCode).toBe(202);
  });

  it('returns 503 when SSM cannot be read, and never defaults a limit (7.10)', async () => {
    const api = await makeApi();
    api.ssm.failWith = new Error('boom');
    const result = await call(api, postRun());
    expect(result.statusCode).toBe(503);
    expect(parseJson<ErrBody>(result).code).toBe('SERVICE_UNAVAILABLE');
    expect(api.callLog.entries).toEqual([]);
  });

  describe('admission (7.1 to 7.4, 7.7)', () => {
    it('404 for a scenario version that does not exist', async () => {
      const api = await makeApi();
      const result = await call(api, postRun(createRunBody({ scenarioVersionId: 'v000009' })));
      expect(result.statusCode).toBe(404);
    });

    it('404 for a scenario that does not exist in the project', async () => {
      const api = await makeApi();
      const result = await call(api, postRun(createRunBody({ scenarioId: 'scn-other' })));
      expect(result.statusCode).toBe(404);
    });

    it('409 NETWORK_REVISION_MISMATCH when the demand was built for another network', async () => {
      const api = await makeApi();
      const stored = await api.db.getItem({ PK: 'SCENARIO#scn-zonario', SK: 'VERSION#v000001' });
      await api.db.putItem({ ...stored, networkRevisionId: 'net-other' });
      const result = await call(api, postRun());
      expect(result.statusCode).toBe(409);
      expect(parseJson<ErrBody>(result).code).toBe('NETWORK_REVISION_MISMATCH');
    });

    it('409 NETWORK_REVISION_MISMATCH when the demand revision is not READY', async () => {
      const api = await makeApi();
      await api.db.putItem({
        PK: `PROJECT#${PROJECT_ID}`,
        SK: 'DEMAND#demand-0001',
        ...fixture('demand-pointer', 'failed'),
      });
      const result = await call(api, postRun());
      expect(result.statusCode).toBe(409);
      expect(parseJson<ErrBody>(result).code).toBe('NETWORK_REVISION_MISMATCH');
    });

    it('400 at /durationSeconds for a duration above the limit', async () => {
      const api = await makeApi({ limits: { ...DEFAULT_LIMITS, maxRunDurationSeconds: '1800' } });
      const result = await call(api, postRun(createRunBody({ durationSeconds: 1801 })));
      expect(result.statusCode).toBe(400);
      expect(parseJson<ErrBody>(result).fieldErrors?.[0]).toMatchObject({
        path: '/durationSeconds',
        code: 'OUT_OF_RANGE',
      });
      expect(
        (
          await call(
            api,
            postRun(createRunBody({ durationSeconds: 1800 }), { key: 'idem-another-key-0001' }),
          )
        ).statusCode,
      ).toBe(202);
    });

    it('409 VALIDATION_ERROR when the study area is larger than maxStudyAreaKm2', async () => {
      const api = await makeApi({ limits: { ...DEFAULT_LIMITS, maxStudyAreaKm2: '0.5' } });
      const result = await call(api, postRun());
      expect(result.statusCode).toBe(409);
      expect(parseJson<ErrBody>(result)).toMatchObject({
        code: 'VALIDATION_ERROR',
        message: 'The study area is larger than the allowed size for a run.',
      });
    });

    it('500 when the demand manifest bytes do not match the pointer checksum', async () => {
      const api = await makeApi();
      api.objects.seed(api.demand.key, new TextEncoder().encode('{"tampered":true}'));
      const result = await call(api, postRun());
      expect(result.statusCode).toBe(500);
      expect(parseJson<ErrBody>(result).code).toBe('INTERNAL_ERROR');
    });
  });

  describe('limits and partial failures', () => {
    it('429 when maxConcurrentRuns is reached; no run, record or input object is left (7.5, 7.8)', async () => {
      const api = await makeApi({ limits: { ...DEFAULT_LIMITS, maxConcurrentRuns: '1' } });
      expect((await call(api, postRun())).statusCode).toBe(202);
      const objectsBefore = api.objects.objects.size;
      const result = await call(api, postRun(undefined, { key: 'idem-second-key-00001' }));
      expect(result.statusCode).toBe(429);
      expect(parseJson<ErrBody>(result)).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
      expect(api.objects.objects.size).toBe(objectsBefore);
      expect(await runItems(api)).toHaveLength(1);
      expect(
        await api.db.getItem(idempotencyRecordKey(RUNNER_SUB, 'idem-second-key-00001')),
      ).toBeUndefined();
      expect(await counter(api)).toBe(1);
      expect(api.sfn.executions.size).toBe(1);
    });

    it('429 when the daily limit is reached, for every role including Admin (7.6)', async () => {
      const api = await makeApi({ limits: { ...DEFAULT_LIMITS, maxRunsPerUserPerDay: '1' } });
      const admin = { sub: ADMIN_SUB, groups: ['simtj-admin'] };
      expect(
        (await call(api, postRun(undefined, { ...admin, key: 'idem-admin-key-000001' })))
          .statusCode,
      ).toBe(202);
      const second = await call(
        api,
        postRun(undefined, { ...admin, key: 'idem-admin-key-000002' }),
      );
      expect(second.statusCode).toBe(429);
      expect(parseJson<ErrBody>(second).message).toBe(
        'The daily run limit was reached. Try again tomorrow.',
      );
      // Another caller has their own day counter.
      expect((await call(api, postRun(undefined, { sub: RUNNER2_SUB }))).statusCode).toBe(202);
    });

    it('the daily counter starts again on the next UTC day', async () => {
      const api = await makeApi({ limits: { ...DEFAULT_LIMITS, maxRunsPerUserPerDay: '1' } });
      expect((await call(api, postRun())).statusCode).toBe(202);
      expect(
        (await call(api, postRun(undefined, { key: 'idem-next-key-0000001' }))).statusCode,
      ).toBe(429);
      api.clock.advanceMs(24 * 60 * 60 * 1000);
      expect(
        (await call(api, postRun(undefined, { key: 'idem-next-key-0000002' }))).statusCode,
      ).toBe(202);
    });

    it('503 when the input object cannot be written, with nothing else written (partial failure)', async () => {
      const api = await makeApi();
      api.objects.failPutWith = new Error('s3 down');
      const result = await call(api, postRun());
      expect(result.statusCode).toBe(503);
      expect(await runItems(api)).toHaveLength(0);
      expect(api.callLog.ofKind('db.transact')).toHaveLength(0);
      expect(api.sfn.executions.size).toBe(0);
    });

    it('fails the run and releases the active counter when the execution cannot start (1.10)', async () => {
      const api = await makeApi();
      api.sfn.failStartWith = new Error('sfn down');
      const result = await call(api, postRun());
      expect(result.statusCode).toBe(503);
      expect(parseJson<ErrBody>(result)).toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        message: 'The run could not be started. Start a new run.',
      });
      const [item] = await runItems(api);
      expect(item).toMatchObject({
        status: 'FAILED',
        failure: { category: 'INFRASTRUCTURE_ERROR', code: 'SERVICE_UNAVAILABLE' },
      });
      expect(await counter(api)).toBe(0);
      expect(api.events.events.map((e) => e.event.type)).toContain('run.completed');
    });

    it('treats an already-existing execution as started (1.9)', async () => {
      const api = await makeApi();
      const first = parseJson<RunBody>(await call(api, postRun()));
      // Same name again, as after a crash between StartExecution and the response.
      const again = await api.sfn.startExecution({ name: first.runId, input: '{}' });
      expect(again.executionArn).toBe(first.executionArn);
      expect(api.sfn.executions.size).toBe(1);
    });
  });

  it('writes the input object before the transaction, and the transaction before the start (1.4, 1.5, 1.9)', async () => {
    const api = await makeApi();
    await call(api, postRun());
    expect(api.callLog.entries.map((e) => e.kind)).toEqual([
      's3.put',
      'db.transact',
      'sfn.start',
      'db.write',
    ]);
  });

  it('echoes a valid X-Correlation-Id and generates one otherwise (15.1)', async () => {
    const api = await makeApi();
    const given = '11111111-2222-3333-4444-555555555555';
    const withHeader = await call(
      api,
      postRun(undefined, { headers: { 'x-correlation-id': given } }),
    );
    expect(withHeader.headers['X-Correlation-Id']).toBe(given);
    expect(parseJson<RunBody & { correlationId: string }>(withHeader).correlationId).toBe(given);
    const bad = await call(
      api,
      postRun(undefined, {
        key: 'idem-bad-corr-00001',
        headers: { 'X-Correlation-Id': 'not-a-uuid' },
      }),
    );
    expect(bad.headers['X-Correlation-Id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(bad.headers['X-Correlation-Id']).not.toBe('not-a-uuid');
  });

  it('logs ids and durations only: no token, sub or request body (15.5, 18.14)', async () => {
    const api = await makeApi();
    await call(api, postRun());
    await call(api, postRun(undefined, { sub: PLAYER_SUB, groups: ['simtj-player'] }));
    const text = JSON.stringify(api.log.calls);
    expect(text).not.toContain(RUNNER_SUB);
    expect(text).not.toContain(PLAYER_SUB);
    expect(text).not.toContain(IDEMPOTENCY_KEY);
    const denial = api.log.calls.find((c) => c.event === 'ACCESS_DENIED');
    expect(denial?.fields).toMatchObject({
      role: 'simtj-player',
      permission: 'run.create',
      routeKey: 'POST /runs',
      httpStatus: 403,
    });
  });

  it('reads the Run item through its contract: a stored run is returned as stored', async () => {
    const api = await makeApi();
    const created = parseJson<RunBody>(await call(api, postRun()));
    const stored = await api.db.getItem(runKey(created.runId));
    expect(stored?.['ProjectItemsPK']).toBe(`PROJECTITEMS#${PROJECT_ID}`);
    expect(stored?.['GSI1PK']).toBe('SCENARIO#scn-zonario');
  });
});
