// Recommendation routes (spin-agent-delegation tasks 4a.2 and 4a.2a). The gateway, the agent
// and the place lookup are FAKES: nothing here is evidence of a live agent run or of the
// production request code.
import { readFileSync } from 'node:fs';
import { parseContract, type Recommendation } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { NET, PROJECT, SCENARIO, SOURCE_VERSION } from '../../test/support/approval-world.js';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  USER_C_SUB,
  asAdmin,
  asRole,
  event,
  json,
  seedMember,
  type Harness,
} from '../../test/support/harness.js';
import { helperWorld } from '../../test/support/helper-world.js';
import { FakeHelperAgent } from '../adapters/memory/helper-agent.js';
import { FakeHelperDelegationGateway } from '../adapters/memory/helper-delegation.js';
import { InMemoryRecommendationStore } from '../adapters/memory/recommendation-store.js';
import type { ApiResult } from '../http/pipeline.js';
import type { NetworkFeatureLookup } from '../domain/recommendation-targets.js';
import { DelegationGatewayError } from '../ports/helper-delegation.js';
import {
  RECOMMENDATION_CAPTURE_EVALUATION_ROUTE,
  RECOMMENDATION_CAPTURE_PLANNING_ROUTE,
  RECOMMENDATION_DELETE_ROUTE,
  RECOMMENDATION_GET_ROUTE,
  RECOMMENDATION_LIST_ROUTE,
  makeRecommendationRoutes,
} from './recommendations.js';

const EVAL_REQ = 'req-01eval';
const PLAN_REQ = 'req-01plan';
const RUN_A = 'run-001';
const RUN_B = 'run-002';
const STREET = 'Av. Revolución';
const TEXT = `Next step to test: simulate a longer green phase on ${STREET}. Compare it with the baseline run.`;
const TOKEN = { authorization: 'Bearer opaque-access-token-1' };

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(
    readFileSync(
      new URL(`../../../../packages/contracts/fixtures/evaluation/valid/${name}`, import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;

const target = (over: Record<string, unknown> = {}) => ({
  kind: 'ROAD_SEGMENT',
  id: 'edge-0',
  networkRevisionId: NET,
  displayName: STREET,
  ...over,
});

function evaluationView(recommendation = TEXT, targets: unknown[] = [target()]) {
  const view = fixture('view-succeeded.json') as { report: Record<string, unknown> };
  return {
    ...view,
    requestId: EVAL_REQ,
    projectId: PROJECT,
    report: {
      ...view.report,
      projectId: PROJECT,
      baselineRunId: RUN_A,
      comparisonRunIds: [RUN_B],
      recommendation,
      ...(targets.length === 0 ? {} : { recommendationTargets: targets }),
    },
  };
}

function planningView(validated: boolean, rationale = TEXT, targets: unknown[] = [target()]) {
  const view = fixture('planning-view-succeeded.json') as {
    proposal: { candidates: Record<string, unknown>[] };
  };
  return {
    ...view,
    requestId: PLAN_REQ,
    projectId: PROJECT,
    scenarioId: SCENARIO,
    sourceScenarioVersionId: SOURCE_VERSION,
    proposal: {
      ...view.proposal,
      projectId: PROJECT,
      sourceScenarioVersionId: SOURCE_VERSION,
      baseNetworkRevisionId: NET,
      candidates: view.proposal.candidates.map((c) => ({ ...c, validated, rationale, targets })),
    },
  };
}

const knownPlaces: NetworkFeatureLookup = (_net, kind, id) =>
  Promise.resolve(kind === 'ROAD_SEGMENT' && id === 'edge-0' ? { displayName: STREET } : null);

async function setup(opts: { gateway?: boolean } = {}) {
  const { h } = await helperWorld();
  const store = new InMemoryRecommendationStore();
  const gateway = new FakeHelperDelegationGateway();
  const agent = new FakeHelperAgent();
  for (const runId of [RUN_A, RUN_B]) {
    gateway.addRun(PROJECT, {
      runId,
      status: 'SUCCEEDED',
      scenarioId: SCENARIO,
      scenarioVersionId: SOURCE_VERSION,
      networkRevisionId: NET,
    });
  }
  gateway.setView(PROJECT, 'evaluation', EVAL_REQ, evaluationView());
  gateway.setView(PROJECT, 'planning', PLAN_REQ, planningView(true));
  const routes = makeRecommendationRoutes({
    store: () => store,
    gateway: () => (opts.gateway === false ? undefined : gateway),
    featureLookup: () => knownPlaces,
    memory: agent,
  });
  const call = (key: string, ev: ReturnType<typeof event>, d: Harness = h) => {
    const fn = (
      routes as Record<string, (e: typeof ev, deps: Harness['deps']) => Promise<ApiResult>>
    )[key];
    if (fn === undefined) throw new Error(`no route ${key}`);
    return fn(ev, d.deps);
  };
  return { h, store, gateway, agent, call };
}

const captureEval = (call: Awaited<ReturnType<typeof setup>>['call'], who = asAdmin) =>
  call(
    RECOMMENDATION_CAPTURE_EVALUATION_ROUTE,
    who({ headers: TOKEN, path: { projectId: PROJECT, requestId: EVAL_REQ } }),
  );

const item = (n: number): Recommendation => ({
  schemaVersion: '1.0.0',
  recommendationId: `rec-0000000000000000000000000${String(n)}`,
  projectId: PROJECT,
  sourceAgent: 'evaluation',
  sourceRequestId: `req-0${String(n)}`,
  scenarioId: SCENARIO,
  scenarioVersionId: SOURCE_VERSION,
  runIds: [RUN_A],
  recommendations: [{ text: `Recommendation number ${String(n)}.` }],
  createdAt: '2026-01-01T00:00:00.000Z',
  createdBy: ADMIN_SUB,
});

describe('capture: PUT …/evaluation-requests/{requestId}/recommendation', () => {
  it('stores the record from the report, then the memory entry, and returns 201', async () => {
    const { call, store, agent } = await setup();
    const res = await captureEval(call);
    expect(res.statusCode).toBe(201);
    const body = json(res) as unknown as Recommendation;
    expect(parseContract('Recommendation', body).ok).toBe(true);
    expect(body).toMatchObject({
      projectId: PROJECT,
      sourceAgent: 'evaluation',
      sourceRequestId: EVAL_REQ,
      scenarioId: SCENARIO,
      scenarioVersionId: SOURCE_VERSION,
      runIds: [RUN_A, RUN_B],
      createdBy: ADMIN_SUB,
    });
    expect(body.recommendations).toEqual([{ text: TEXT, targets: [target()] }]);
    expect(await store.get(PROJECT, body.recommendationId)).not.toBeNull();
    const writes = agent.calls.filter((c) => c.operation === 'writeMemory');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.request).toMatchObject({ kind: 'DELEGATION_RECOMMENDATION' });
    const text = (writes[0]?.request as { text: string }).text;
    expect(text).toContain(body.recommendationId);
    expect(text).toContain(EVAL_REQ);
    expect(writes[0]?.call.callerSub).toBe(ADMIN_SUB);
  });

  it('is idempotent: the second capture returns the same record with 200 and writes nothing', async () => {
    const { call, agent } = await setup();
    const first = json(await captureEval(call));
    const again = await captureEval(call);
    expect(again.statusCode).toBe(200);
    expect(json(again)['recommendationId']).toBe(first['recommendationId']);
    expect(agent.calls.filter((c) => c.operation === 'writeMemory')).toHaveLength(1);
  });

  it('keeps the record when the memory write fails', async () => {
    const { call, agent, store } = await setup();
    agent.failure = 'UNAVAILABLE';
    const res = await captureEval(call);
    expect(res.statusCode).toBe(201);
    expect((await store.list(PROJECT, { limit: 10 })).items).toHaveLength(1);
  });

  it('rejects a target the network data does not resolve and stores nothing', async () => {
    const { call, gateway, store, agent } = await setup();
    gateway.setView(
      PROJECT,
      'evaluation',
      EVAL_REQ,
      evaluationView(TEXT, [target({ id: 'edge-9' })]),
    );
    const res = await captureEval(call);
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('UNKNOWN_REFERENCE');
    expect((await store.list(PROJECT, { limit: 10 })).items).toEqual([]);
    expect(agent.calls).toEqual([]);
  });

  it('rejects a name the network data does not hold and one the text does not mention', async () => {
    const { call, gateway } = await setup();
    gateway.setView(
      PROJECT,
      'evaluation',
      EVAL_REQ,
      evaluationView(TEXT, [target({ displayName: 'Calle Invented' })]),
    );
    expect(json(await captureEval(call))['code']).toBe('UNKNOWN_REFERENCE');
    gateway.setView(
      PROJECT,
      'evaluation',
      EVAL_REQ,
      evaluationView('Simulate a longer green phase.', [target()]),
    );
    expect(json(await captureEval(call))['code']).toBe('UNKNOWN_REFERENCE');
  });

  it('answers 409 for a target in another network revision', async () => {
    const { call, gateway } = await setup();
    gateway.setView(
      PROJECT,
      'evaluation',
      EVAL_REQ,
      evaluationView(TEXT, [target({ networkRevisionId: 'net-01other' })]),
    );
    const res = await captureEval(call);
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('NETWORK_REVISION_MISMATCH');
  });

  it('accepts a recommendation about the whole scenario, with no targets', async () => {
    const { call, gateway } = await setup();
    gateway.setView(PROJECT, 'evaluation', EVAL_REQ, evaluationView('Run another seed.', []));
    const res = await captureEval(call);
    expect(res.statusCode).toBe(201);
    expect((json(res)['recommendations'] as unknown[])[0]).toEqual({ text: 'Run another seed.' });
  });

  it('cuts long text at a sentence boundary, marks it truncated and drops a target the cut loses', async () => {
    const { call, gateway } = await setup();
    const first = `Simulate a longer green phase on ${STREET}.`;
    const long = `${first} ${'Then compare the result with the baseline run again. '.repeat(12)}`;
    expect(long.length).toBeGreaterThan(600);
    expect(long.length).toBeLessThanOrEqual(1000);
    gateway.setView(PROJECT, 'evaluation', EVAL_REQ, evaluationView(long));
    const body = json(await captureEval(call)) as unknown as Recommendation;
    const [rec] = body.recommendations;
    expect(rec?.truncated).toBe(true);
    expect(rec?.text.length).toBeLessThanOrEqual(600);
    expect(rec?.text.endsWith('.')).toBe(true);
    expect(rec?.targets).toEqual([target()]);
    // A name that falls beyond the cut is no longer stated, so its target is dropped.
    const late = `${'Compare the baseline run with the candidate run now. '.repeat(14)}Then inspect ${STREET}.`;
    expect(late.length).toBeGreaterThan(600);
    expect(late.length).toBeLessThanOrEqual(1000);
    const { call: call2, gateway: gateway2 } = await setup();
    gateway2.setView(PROJECT, 'evaluation', EVAL_REQ, evaluationView(late));
    const cut = (json(await captureEval(call2)) as unknown as Recommendation).recommendations[0];
    expect(cut?.truncated).toBe(true);
    expect(cut?.targets).toBeUndefined();
  });

  it('answers 404 for an unknown request and for one that is not finished', async () => {
    const { call, gateway } = await setup();
    const unknown = await call(
      RECOMMENDATION_CAPTURE_EVALUATION_ROUTE,
      asAdmin({ headers: TOKEN, path: { projectId: PROJECT, requestId: 'req-01none' } }),
    );
    expect(unknown.statusCode).toBe(404);
    const queued = { ...fixture('view-queued.json'), requestId: EVAL_REQ, projectId: PROJECT };
    gateway.setView(PROJECT, 'evaluation', EVAL_REQ, queued);
    expect((await captureEval(call)).statusCode).toBe(404);
  });

  it('answers 404 when the report has no recommendation', async () => {
    const { call, gateway } = await setup();
    const view = evaluationView() as { report: Record<string, unknown> };
    delete view.report['recommendation'];
    delete view.report['recommendationTargets'];
    gateway.setView(PROJECT, 'evaluation', EVAL_REQ, view);
    expect((await captureEval(call)).statusCode).toBe(404);
  });

  it('maps a gateway refusal to the caller: 403, 404, 429 and 503', async () => {
    const { call, gateway } = await setup();
    const cases = [
      ['NOT_ALLOWED', 403],
      ['INVALID', 404],
      ['RATE_LIMITED', 429],
      ['UNAVAILABLE', 503],
    ] as const;
    for (const [kind, status] of cases) {
      gateway.failure = new DelegationGatewayError(kind);
      expect((await captureEval(call)).statusCode, kind).toBe(status);
    }
  });

  it('answers 503 when no gateway is configured', async () => {
    const { call } = await setup({ gateway: false });
    expect((await captureEval(call)).statusCode).toBe(503);
  });

  it('answers 401 without a subject, 403 without a role, 404 for a non-member and 401 without a token', async () => {
    const { call, h } = await setup();
    const path = { projectId: PROJECT, requestId: EVAL_REQ };
    const key = RECOMMENDATION_CAPTURE_EVALUATION_ROUTE;
    expect((await call(key, event({ headers: TOKEN, path }))).statusCode).toBe(401);
    expect(
      (await call(key, event({ sub: USER_A_SUB, groups: [], headers: TOKEN, path }))).statusCode,
    ).toBe(403);
    expect(
      (await call(key, asRole('simtj-scenario-admin', USER_A_SUB, { headers: TOKEN, path })))
        .statusCode,
    ).toBe(404);
    await seedMember(h, PROJECT, '2026-01-01T00:00:00.000Z', USER_A_SUB);
    expect((await call(key, asRole('simtj-player', USER_A_SUB, { path }))).statusCode).toBe(401);
    expect(
      (await call(key, asRole('simtj-player', USER_A_SUB, { headers: TOKEN, path }))).statusCode,
    ).toBe(201);
  });

  it('does not recreate a record the user deleted', async () => {
    const { call } = await setup();
    const created = json(await captureEval(call));
    const del = await call(
      RECOMMENDATION_DELETE_ROUTE,
      asAdmin({
        path: { projectId: PROJECT, recommendationId: String(created['recommendationId']) },
      }),
    );
    expect(del.statusCode).toBe(204);
    expect((await captureEval(call)).statusCode).toBe(404);
  });
});

describe('capture: PUT …/planning-requests/{requestId}/recommendation', () => {
  const capturePlanning = (call: Awaited<ReturnType<typeof setup>>['call']) =>
    call(
      RECOMMENDATION_CAPTURE_PLANNING_ROUTE,
      asAdmin({ headers: TOKEN, path: { projectId: PROJECT, requestId: PLAN_REQ } }),
    );

  it('keeps the rationale of each validated candidate, with its candidate id and no runs', async () => {
    const { call } = await setup();
    const res = await capturePlanning(call);
    expect(res.statusCode).toBe(201);
    const body = json(res) as unknown as Recommendation;
    expect(body).toMatchObject({ sourceAgent: 'planning', sourceRequestId: PLAN_REQ, runIds: [] });
    expect(body.recommendations[0]).toMatchObject({ text: TEXT, candidateId: 'cand-a' });
    expect(parseContract('Recommendation', body).ok).toBe(true);
  });

  it('keeps nothing of a candidate the mechanical check did not validate', async () => {
    const { call, gateway, store } = await setup();
    gateway.setView(PROJECT, 'planning', PLAN_REQ, planningView(false));
    expect((await capturePlanning(call)).statusCode).toBe(404);
    expect((await store.list(PROJECT, { limit: 5 })).items).toEqual([]);
  });

  it('rejects a candidate target that does not resolve', async () => {
    const { call, gateway } = await setup();
    gateway.setView(
      PROJECT,
      'planning',
      PLAN_REQ,
      planningView(true, TEXT, [target({ id: 'edge-404' })]),
    );
    expect(json(await capturePlanning(call))['code']).toBe('UNKNOWN_REFERENCE');
  });
});

describe('list, get and delete', () => {
  const path = (recommendationId?: string) => ({
    projectId: PROJECT,
    ...(recommendationId === undefined ? {} : { recommendationId }),
  });

  it('lists a project newest first, a page at a time, and never another project', async () => {
    const { call, store } = await setup();
    for (const n of [1, 2, 3]) await store.create(item(n));
    await store.create({ ...item(9), projectId: 'prj-01zzzz', sourceRequestId: 'req-09' });
    const first = await call(
      RECOMMENDATION_LIST_ROUTE,
      asAdmin({ path: path(), query: { limit: '2' } }),
    );
    expect(first.statusCode).toBe(200);
    const page = json(first) as { items: Recommendation[]; nextCursor: string | null };
    expect(page.items.map((r) => r.sourceRequestId)).toEqual(['req-03', 'req-02']);
    expect(page.nextCursor).not.toBeNull();
    const second = json(
      await call(
        RECOMMENDATION_LIST_ROUTE,
        asAdmin({ path: path(), query: { limit: '2', cursor: page.nextCursor ?? '' } }),
      ),
    ) as { items: Recommendation[]; nextCursor: string | null };
    expect(second.items.map((r) => r.sourceRequestId)).toEqual(['req-01']);
    expect(second.nextCursor).toBeNull();
  });

  it('lists and opens a record with the memory unavailable or expired: neither route calls it', async () => {
    const { call, store, agent } = await setup();
    const record = item(1);
    await store.create(record);
    agent.failure = 'UNAVAILABLE';
    const listed = json(await call(RECOMMENDATION_LIST_ROUTE, asAdmin({ path: path() }))) as {
      items: Recommendation[];
    };
    expect(listed.items).toEqual([record]);
    const got = await call(
      RECOMMENDATION_GET_ROUTE,
      asAdmin({ path: path(record.recommendationId) }),
    );
    expect(got.statusCode).toBe(200);
    expect(agent.calls).toEqual([]);
  });

  it('rejects a cursor of another caller', async () => {
    const { call, store } = await setup();
    for (const n of [1, 2, 3]) await store.create(item(n));
    const first = json(
      await call(RECOMMENDATION_LIST_ROUTE, asAdmin({ path: path(), query: { limit: '1' } })),
    );
    const res = await call(
      RECOMMENDATION_LIST_ROUTE,
      asRole('simtj-player', USER_B_SUB, {
        path: path(),
        query: { cursor: String(first['nextCursor']) },
      }),
    );
    expect([400, 404]).toContain(res.statusCode);
  });

  it('answers the access matrix on every route: 401, 403, 404 and success', async () => {
    const { call, store, h } = await setup();
    const record = item(1);
    await store.create(record);
    const routes = [
      [RECOMMENDATION_LIST_ROUTE, path()],
      [RECOMMENDATION_GET_ROUTE, path(record.recommendationId)],
      [RECOMMENDATION_DELETE_ROUTE, path(record.recommendationId)],
    ] as const;
    for (const [key, p] of routes) {
      expect((await call(key, event({ path: p }))).statusCode, `${key} no subject`).toBe(401);
      expect(
        (await call(key, event({ sub: USER_A_SUB, groups: [], path: p }))).statusCode,
        `${key} no role`,
      ).toBe(403);
      expect(
        (await call(key, asRole('simtj-scenario-admin', USER_A_SUB, { path: p }))).statusCode,
        `${key} non-member`,
      ).toBe(404);
    }
    await seedMember(h, PROJECT, '2026-01-01T00:00:00.000Z', USER_A_SUB);
    const asMember = (p: ReturnType<typeof path>) =>
      asRole('simtj-player', USER_A_SUB, { path: p });
    expect((await call(RECOMMENDATION_LIST_ROUTE, asMember(path()))).statusCode).toBe(200);
    const got = await call(RECOMMENDATION_GET_ROUTE, asMember(path(record.recommendationId)));
    expect(got.statusCode).toBe(200);
    expect(json(got)).toEqual(record);
  });

  it('answers 404 for a record that does not exist or belongs to another project', async () => {
    const { call, store } = await setup();
    const other = { ...item(5), projectId: 'prj-01zzzz', sourceRequestId: 'req-05' };
    await store.create(other);
    for (const key of [RECOMMENDATION_GET_ROUTE, RECOMMENDATION_DELETE_ROUTE]) {
      expect(
        (await call(key, asAdmin({ path: path('rec-00000000000000000000000099') }))).statusCode,
      ).toBe(404);
      expect((await call(key, asAdmin({ path: path(other.recommendationId) }))).statusCode).toBe(
        404,
      );
    }
    expect(await store.get('prj-01zzzz', other.recommendationId)).not.toBeNull();
  });

  describe('delete authorization', () => {
    async function member(sub: string, record: Recommendation) {
      const s = await setup();
      await s.store.create(record);
      await seedMember(s.h, PROJECT, '2026-01-01T00:00:00.000Z', sub);
      return s;
    }
    const del = (s: Awaited<ReturnType<typeof setup>>, sub: string, id: string) =>
      s.call(RECOMMENDATION_DELETE_ROUTE, asRole('simtj-scenario-admin', sub, { path: path(id) }));

    it('lets the creator delete', async () => {
      const record = { ...item(1), createdBy: USER_A_SUB };
      const s = await member(USER_A_SUB, record);
      expect((await del(s, USER_A_SUB, record.recommendationId)).statusCode).toBe(204);
      expect(await s.store.get(PROJECT, record.recommendationId)).toBeNull();
    });

    it('lets the project owner delete a record another member created', async () => {
      // The seeded project is created by the Admin sub.
      const record = { ...item(1), createdBy: USER_A_SUB };
      const s = await member(ADMIN_SUB, record);
      expect(
        (
          await s.call(
            RECOMMENDATION_DELETE_ROUTE,
            asRole('simtj-scenario-admin', ADMIN_SUB, { path: path(record.recommendationId) }),
          )
        ).statusCode,
      ).toBe(204);
    });

    it('lets an Admin delete', async () => {
      const record = { ...item(1), createdBy: USER_A_SUB };
      const s = await member(USER_A_SUB, record);
      const res = await s.call(
        RECOMMENDATION_DELETE_ROUTE,
        asAdmin({ path: path(record.recommendationId) }),
      );
      expect(res.statusCode).toBe(204);
    });

    it('refuses another member with 403 and keeps the record', async () => {
      const record = { ...item(1), createdBy: USER_A_SUB };
      const s = await member(USER_C_SUB, record);
      const res = await del(s, USER_C_SUB, record.recommendationId);
      expect(res.statusCode).toBe(403);
      expect(await s.store.get(PROJECT, record.recommendationId)).not.toBeNull();
    });

    it('logs the deletion without text', async () => {
      const record = { ...item(1), createdBy: USER_A_SUB };
      const s = await member(USER_A_SUB, record);
      await del(s, USER_A_SUB, record.recommendationId);
      const line = s.h.logger.lines.find((l) => l.includes('"message":"recommendation.deleted"'));
      expect(line).toContain(record.recommendationId);
      expect(line).not.toContain('Recommendation number');
    });
  });
});
