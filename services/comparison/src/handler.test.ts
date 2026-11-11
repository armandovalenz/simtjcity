import { MAX_REQUEST_BODY_BYTES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { createHandler, type APIGatewayProxyEventV2 } from './handler.js';
import type { MetaStore } from './app/ports.js';
import { fixedSnapshot } from './testing/fixed-snapshots.js';
import { CONTEXT, eventFor, GROUP_OF, SUBS, World } from './testing/world.js';

const PROJECT = 'prj-00000000000000000000000001';
const baseline = fixedSnapshot({ n: 1 });
const candidate = fixedSnapshot({
  n: 2,
  scenarioVersionId: 'v000002',
  metrics: { meanTravelTimeSeconds: 8 },
});
const BODY = {
  projectId: PROJECT,
  baselineRunId: baseline.run.runId,
  comparisonRunIds: [candidate.run.runId],
};

function world(): World {
  const w = new World();
  w.seedProject(PROJECT);
  w.seedMember(PROJECT, SUBS.runner);
  w.seedMember(PROJECT, SUBS.player);
  w.seedSnapshot(baseline);
  w.seedSnapshot(candidate);
  return w;
}
const post = (o: Parameters<typeof eventFor>[1]): APIGatewayProxyEventV2 =>
  eventFor('POST /comparisons', { body: BODY, ...o });
const parse = (r: { body: string }): Record<string, unknown> =>
  JSON.parse(r.body) as Record<string, unknown>;

describe('Feature: scenario-comparison', () => {
  describe('handler', () => {
    it('POST happy path: 201, the correlation header, one log line without metric values', async () => {
      const w = world();
      const h = createHandler(w.ports());
      const cid = '00000000-0000-4000-8000-0000000000f1';
      const res = await h(
        post({
          sub: SUBS.runner,
          groups: [GROUP_OF['simtj-scenario-runner']],
          headers: { 'X-Correlation-Id': cid },
        }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(201);
      expect(res.headers['X-Correlation-Id']).toBe(cid);
      const body = parse(res);
      expect(body['comparable']).toBe(true);
      expect(body['correlationId']).toBe(cid);
      expect(w.logger.lines).toHaveLength(1);
      const line = w.logger.lines[0];
      expect(line).toMatchObject({
        requestId: 'lambda-request-id',
        route: 'POST /comparisons',
        status: 201,
        projectId: PROJECT,
        callerRole: 'simtj-scenario-runner',
        comparable: true,
      });
      expect(line?.callerSubjectHash).toMatch(/^sha256:[0-9a-f]{16}$/);
      expect(JSON.stringify(line)).not.toContain(SUBS.runner);
      expect(JSON.stringify(res)).not.toContain('lambda-request-id');
    });

    it('an invalid correlation header is replaced by a fresh ID', async () => {
      const w = world();
      const res = await createHandler(w.ports())(
        post({ sub: SUBS.admin, groups: ['simtj-admin'], headers: { 'x-correlation-id': 'nope' } }),
        CONTEXT,
      );
      expect(res.headers['X-Correlation-Id']).toMatch(/^00000000-0000-4000-8000-/);
    });

    it('a body of exactly MAX_REQUEST_BODY_BYTES that is not JSON is 400; one byte more is 413 (no parse)', async () => {
      const w = world();
      const h = createHandler(w.ports());
      const auth = { sub: SUBS.admin, groups: ['simtj-admin'] };
      const atLimit = await h(
        post({ ...auth, rawBody: 'x'.repeat(MAX_REQUEST_BODY_BYTES) }),
        CONTEXT,
      );
      expect(atLimit.statusCode).toBe(400);
      const over = await h(
        post({ ...auth, rawBody: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1) }),
        CONTEXT,
      );
      expect(over.statusCode).toBe(413);
      expect(parse(over)['code']).toBe('PAYLOAD_TOO_LARGE');
      // Base64 is measured after decoding.
      const b64 = Buffer.from('x'.repeat(MAX_REQUEST_BODY_BYTES + 1)).toString('base64');
      const big = await h(post({ ...auth, rawBody: b64, isBase64Encoded: true }), CONTEXT);
      expect(big.statusCode).toBe(413);
      const small = await h(
        post({
          ...auth,
          rawBody: Buffer.from(JSON.stringify(BODY)).toString('base64'),
          isBase64Encoded: true,
        }),
        CONTEXT,
      );
      expect(small.statusCode).toBe(201);
    });

    it('a 3D Player member on POST is 403; a non-member Scenario Runner is 404', async () => {
      const w = world();
      const h = createHandler(w.ports());
      expect(
        (await h(post({ sub: SUBS.player, groups: ['simtj-player'] }), CONTEXT)).statusCode,
      ).toBe(403);
      const outsider = await h(
        post({ sub: SUBS.outsider, groups: ['simtj-scenario-runner'] }),
        CONTEXT,
      );
      expect(outsider.statusCode).toBe(404);
      expect(parse(outsider)['message']).toBe('Not found.');
    });

    it('a spoofed role header and a body role are ignored', async () => {
      const w = world();
      const h = createHandler(w.ports());
      const spoof = await h(
        post({
          sub: SUBS.player,
          groups: ['simtj-player'],
          headers: { 'X-User-Role': 'simtj-admin', 'X-User-Id': SUBS.admin },
          query: { role: 'simtj-admin' },
        }),
        CONTEXT,
      );
      expect(spoof.statusCode).toBe(403);
      const bodyRole = await h(
        post({
          sub: SUBS.admin,
          groups: ['simtj-admin'],
          body: { ...BODY, role: 'simtj-admin', createdBy: SUBS.admin },
        }),
        CONTEXT,
      );
      expect(bodyRole.statusCode).toBe(400);
      const fieldErrors = parse(bodyRole)['fieldErrors'] as { path: string; code: string }[];
      expect(fieldErrors.map((e) => e.code)).toEqual([
        'UNDECLARED_PROPERTY',
        'UNDECLARED_PROPERTY',
      ]);
    });

    it('a missing sub is 401; unrecognized groups are 403 with no store call', async () => {
      const w = world();
      const h = createHandler(w.ports());
      expect((await h(post({ groups: ['simtj-admin'] }), CONTEXT)).statusCode).toBe(401);
      const calls = w.meta.callLog.length;
      const res = await h(post({ sub: SUBS.admin, groups: ['someone-else'] }), CONTEXT);
      expect(res.statusCode).toBe(403);
      expect(w.meta.callLog.length).toBe(calls);
      expect(w.blobs.getLog).toHaveLength(0);
    });

    it('a malformed body is 400 with the field path', async () => {
      const w = world();
      const res = await createHandler(w.ports())(
        post({ sub: SUBS.admin, groups: ['simtj-admin'], body: { ...BODY, comparisonRunIds: [] } }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(400);
      expect((parse(res)['fieldErrors'] as { path: string }[])[0]?.path).toBe('/comparisonRunIds');
    });

    it('a run artifact defect is 500 INTERNAL_ERROR with one log line naming the check and run', async () => {
      const w = new World();
      w.seedProject(PROJECT);
      w.seedSnapshot(baseline);
      w.seedSnapshot(candidate, { metricsMissing: true });
      const res = await createHandler(w.ports())(
        post({ sub: SUBS.admin, groups: ['simtj-admin'] }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(500);
      expect(parse(res)['code']).toBe('INTERNAL_ERROR');
      expect(res.body).not.toMatch(/metrics|s3|projects\//i);
      expect(w.logger.lines).toHaveLength(1);
      expect(w.logger.lines[0]).toMatchObject({
        failureCategory: 'RUN_ARTIFACT_INVALID',
        failedCheck: 'METRICS_MISSING',
        failedRunId: candidate.run.runId,
      });
    });

    it('GET by ID: happy path returns the stored result; a missing ID is 404', async () => {
      const w = world();
      const h = createHandler(w.ports());
      const auth = { sub: SUBS.player, groups: ['simtj-player'] };
      const created = parse(
        await h(post({ sub: SUBS.runner, groups: ['simtj-scenario-runner'] }), CONTEXT),
      );
      const id = created['comparisonId'] as string;
      const got = await h(
        eventFor('GET /comparisons/{comparisonId}', {
          ...auth,
          pathParameters: { comparisonId: id },
        }),
        CONTEXT,
      );
      expect(got.statusCode).toBe(200);
      expect(parse(got)).toEqual(created);
      const missing = await h(
        eventFor('GET /comparisons/{comparisonId}', {
          ...auth,
          pathParameters: { comparisonId: `cmp-${'0'.repeat(26)}` },
        }),
        CONTEXT,
      );
      expect(missing.statusCode).toBe(404);
      const bad = await h(
        eventFor('GET /comparisons/{comparisonId}', {
          ...auth,
          pathParameters: { comparisonId: 'x' },
        }),
        CONTEXT,
      );
      expect(bad.statusCode).toBe(400);
    });

    it('GET by ID: a corrupted stored object is 500 with no result fields', async () => {
      const w = world();
      const h = createHandler(w.ports());
      const created = parse(await h(post({ sub: SUBS.admin, groups: ['simtj-admin'] }), CONTEXT));
      const id = created['comparisonId'] as string;
      w.blobs.seed(
        `projects/${PROJECT}/comparisons/${id}/result.json`,
        new TextEncoder().encode('{}'),
      );
      const got = await h(
        eventFor('GET /comparisons/{comparisonId}', {
          sub: SUBS.admin,
          groups: ['simtj-admin'],
          pathParameters: { comparisonId: id },
        }),
        CONTEXT,
      );
      expect(got.statusCode).toBe(500);
      expect(got.body).not.toMatch(/deltas|provenance/);
      expect(w.logger.lines.at(-1)?.failureCategory).toBe('COMPARISON_ARTIFACT_INVALID');
    });

    it('list: happy path returns summaries only', async () => {
      const w = world();
      const h = createHandler(w.ports());
      await h(post({ sub: SUBS.admin, groups: ['simtj-admin'] }), CONTEXT);
      const res = await h(
        eventFor('GET /projects/{projectId}/comparisons', {
          sub: SUBS.player,
          groups: ['simtj-player'],
          pathParameters: { projectId: PROJECT },
        }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(200);
      const body = parse(res) as { items: Record<string, unknown>[]; nextToken: string | null };
      expect(body.items).toHaveLength(1);
      expect(Object.keys(body.items[0] ?? {})).not.toContain('createdBy');
      expect(body.nextToken).toBeNull();
    });

    it('list: a bad token is 400 at /nextToken; a project the caller cannot see is 404', async () => {
      const w = world();
      const h = createHandler(w.ports());
      const bad = await h(
        eventFor('GET /projects/{projectId}/comparisons', {
          sub: SUBS.admin,
          groups: ['simtj-admin'],
          pathParameters: { projectId: PROJECT },
          query: { nextToken: 'garbage' },
        }),
        CONTEXT,
      );
      expect(bad.statusCode).toBe(400);
      expect((parse(bad)['fieldErrors'] as { path: string }[])[0]?.path).toBe('/nextToken');
      const hidden = await h(
        eventFor('GET /projects/{projectId}/comparisons', {
          sub: SUBS.outsider,
          groups: ['simtj-player'],
          pathParameters: { projectId: PROJECT },
        }),
        CONTEXT,
      );
      expect(hidden.statusCode).toBe(404);
    });

    it('a slow store gives 503 with retryable true when the time budget runs out', async () => {
      const w = world();
      const slow: MetaStore = {
        get: async (t, k, o) => {
          await new Promise((resolve) => setTimeout(resolve, 200));
          return w.meta.get(t, k, o);
        },
        putPointerIfProjectActive: (i, p) => w.meta.putPointerIfProjectActive(i, p),
        queryGsi1: (t, q) => w.meta.queryGsi1(t, q),
      };
      const h = createHandler({ ...w.ports(), meta: slow });
      const res = await h(post({ sub: SUBS.admin, groups: ['simtj-admin'] }), {
        awsRequestId: 'r',
        getRemainingTimeInMillis: () => 1050,
      });
      expect(res.statusCode).toBe(503);
      expect(parse(res)['retryable']).toBe(true);
      expect(parse(res)['code']).toBe('SERVICE_UNAVAILABLE');
    });

    it('a store fault is 503 retryable and the log names STORE_UNAVAILABLE', async () => {
      const w = world();
      w.meta.failNext('get');
      const res = await createHandler(w.ports())(
        post({ sub: SUBS.admin, groups: ['simtj-admin'] }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(503);
      expect(w.logger.lines[0]?.failureCategory).toBe('STORE_UNAVAILABLE');
    });

    it('an unknown route is 404 and a PUT-style route key is never dispatched', async () => {
      const w = world();
      const res = await createHandler(w.ports())(
        eventFor('PUT /comparisons/{comparisonId}', { sub: SUBS.admin, groups: ['simtj-admin'] }),
        CONTEXT,
      );
      expect(res.statusCode).toBe(404);
      expect(w.meta.callLog).toHaveLength(0);
    });
  });
});
