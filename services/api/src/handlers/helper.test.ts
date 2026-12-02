// AI Helper routes (DC-49). The planning agent is a FAKE (`FakeHelperAgent`); no test
// reaches AgentCore, so none of this is evidence of a live agent run.
import {
  ERROR_CODES,
  ERROR_CODE_TABLE,
  PERMISSION_MATRIX,
  ROLES,
  type HelperChatRequest,
} from '@simtj/contracts';
import {
  helperAgentChatResponseArbitrary,
  helperAgentChatResponseWithDelegationArbitrary,
  helperChatRequestArbitrary,
  helperMemoryClearRequestArbitrary,
  helperMemoryClearResponseArbitrary,
  helperMemoryListResponseArbitrary,
} from '@simtj/contracts/testing';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  USER_A_SUB,
  USER_B_SUB,
  asRole,
  harness,
  idem,
  json,
  seedMember,
  seedProject,
  type Harness,
} from '../../test/support/harness.js';
import { FakeHelperAgent, type RecordedHelperCall } from '../adapters/memory/helper-agent.js';
import { HelperAgentError } from '../ports/helper-agent.js';
import { chatRuntimeSessionId, memoryRuntimeSessionId } from '../domain/helper-chat.js';
import { CAPTURED_LOG_LINES } from '../log/logger.js';
import {
  makeHelperChatRoute,
  makeHelperMemoryClearRoute,
  makeHelperMemoryListRoute,
} from './helper.js';

const T0 = '2026-01-01T00:00:00.000Z';
/** An agent reply with no proposal draft: a draft is stored or refused, never returned as is. */
const agentReplyWithoutDraft = helperAgentChatResponseArbitrary.map((reply) => ({
  ...reply,
  uiActions: reply.uiActions.filter((action) => action.type !== 'proposeScenarioEdit'),
}));
/** The same, over the full space that may hold one `delegateTo…` request (DC-57). */
const agentReplyWithDelegationWithoutDraft = helperAgentChatResponseWithDelegationArbitrary.map(
  (reply) => ({
    ...reply,
    uiActions: reply.uiActions.filter((action) => action.type !== 'proposeScenarioEdit'),
  }),
);
const P1 = 'prj-01aaaa';
const P2 = 'prj-01bbbb';
const TOKEN = 'opaque-access-token-1';
const SESSION = 'session-helper-chat-one';
const KEY = 'idem-helper-chat-one';

function setup() {
  const h = harness();
  const agent = new FakeHelperAgent();
  agent.reply = echoReply;
  return {
    h,
    agent,
    chat: makeHelperChatRoute(agent),
    list: makeHelperMemoryListRoute(agent),
    clear: makeHelperMemoryClearRoute(agent),
  };
}

/** A valid reply for whatever the agent was asked, echoing the ids the API sent. */
function echoReply(rec: RecordedHelperCall): unknown {
  const { call } = rec;
  if (rec.operation === 'chat') {
    return {
      sessionId: (rec.request as HelperChatRequest).sessionId,
      reply: 'A road segment is an edge.',
      citations: [],
      uiActions: [],
      disclosure: 'AI',
      correlationId: call.correlationId,
    };
  }
  if (rec.operation === 'listMemory') {
    return {
      projectId: call.projectId,
      records: [],
      nextCursor: null,
      contextOnly: true,
      disclosure: 'AI',
      correlationId: call.correlationId,
    };
  }
  return { projectId: call.projectId, deletedCount: 2, correlationId: call.correlationId };
}

async function seed(h: Harness, projectId = P1): Promise<void> {
  await seedProject(h, projectId, T0);
  await seedMember(h, projectId, T0, USER_A_SUB);
}

const chatBody = (over: Record<string, unknown> = {}) => ({
  projectId: P1,
  sessionId: SESSION,
  idempotencyKey: KEY,
  message: 'What is a junction?',
  locale: 'en-US',
  context: { selectedEdgeIds: [], selectedJunctionIds: [], selectedTransitRouteIds: [] },
  ...over,
});
const headers = (key = KEY) => ({ ...idem(key), authorization: `Bearer ${TOKEN}` });
const asA = (rest: Parameters<typeof asRole>[2]) =>
  asRole('simtj-scenario-admin', USER_A_SUB, rest);

describe('POST /projects/{projectId}/ai/helper/chat', () => {
  it('forwards the JWT caller, the token and a derived session, and returns the validated reply', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({
      sessionId: SESSION,
      disclosure: 'AI',
      reply: 'A road segment is an edge.',
    });
    expect(agent.calls).toHaveLength(1);
    const { call, request } = agent.calls[0] as RecordedHelperCall;
    expect(call).toMatchObject({
      projectId: P1,
      callerSub: USER_A_SUB,
      accessToken: TOKEN,
      requestId: 'req-test',
      runtimeSessionId: chatRuntimeSessionId(P1, SESSION, USER_A_SUB),
    });
    expect(json(res)['correlationId']).toBe(call.correlationId);
    expect(request).toEqual(chatBody());
  });

  it('a caller who is not a member gets 404 and the agent is not called', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    const res = await chat(
      asRole('simtj-scenario-admin', USER_B_SUB, {
        headers: headers(),
        path: { projectId: P1 },
        body: chatBody(),
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(404);
    expect(agent.calls).toHaveLength(0);
  });

  it('rejects a body projectId that differs from the path with INVARIANT_VIOLATED', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    await seed(h, P2);
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody({ projectId: P2 }) }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(json(res)['fieldErrors']).toEqual([
      expect.objectContaining({ path: '/projectId', code: 'INVARIANT_VIOLATED' }),
    ]);
    expect(agent.calls).toHaveLength(0);
  });

  it('rejects a body idempotencyKey that differs from the Idempotency-Key header', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    const res = await chat(
      asA({
        headers: headers('idem-helper-chat-other'),
        path: { projectId: P1 },
        body: chatBody(),
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(json(res)['fieldErrors']).toEqual([
      expect.objectContaining({ path: '/idempotencyKey', code: 'INVARIANT_VIOLATED' }),
    ]);
    expect(agent.calls).toHaveLength(0);
  });

  it.each([
    ['an identity field', { userId: USER_B_SUB }],
    ['a client correlationId', { correlationId: '55555555-5555-4555-8555-555555555555' }],
    ['an empty message', { message: '' }],
    ['a message over the bound', { message: 'x'.repeat(2_001) }],
    [
      'a selected edge without a revision',
      {
        context: { selectedEdgeIds: ['e1'], selectedJunctionIds: [], selectedTransitRouteIds: [] },
      },
    ],
  ])('rejects %s with 400 and does not call the agent', async (_name, over) => {
    const { h, agent, chat } = setup();
    await seed(h);
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody(over) }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(agent.calls).toHaveLength(0);
  });

  it('requires the Idempotency-Key header (400) and the Authorization header (401)', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    const noKey = await chat(
      asA({
        headers: { authorization: `Bearer ${TOKEN}` },
        path: { projectId: P1 },
        body: chatBody(),
      }),
      h.deps,
    );
    expect(noKey.statusCode).toBe(400);
    const noToken = await chat(
      asA({ headers: idem(KEY), path: { projectId: P1 }, body: chatBody() }),
      h.deps,
    );
    expect(noToken.statusCode).toBe(401);
    expect(json(noToken)['code']).toBe('UNAUTHENTICATED');
    expect(agent.calls).toHaveLength(0);
  });

  it('returns 413 for a body over the request limit', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    const res = await chat(
      asA({
        headers: headers(),
        path: { projectId: P1 },
        body: chatBody({ message: 'x'.repeat(2_200_000) }),
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(413);
    expect(agent.calls).toHaveLength(0);
  });

  it('a repeated Idempotency-Key replays the stored reply and calls the agent once', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    const ev = () => asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() });
    const first = await chat(ev(), h.deps);
    const second = await chat(ev(), h.deps);
    expect(second.statusCode).toBe(first.statusCode);
    expect(second.body).toBe(first.body);
    expect(agent.calls).toHaveLength(1);
  });

  it('the same key with a different body is 409 IDEMPOTENCY_CONFLICT', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    await chat(asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }), h.deps);
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody({ message: 'other' }) }),
      h.deps,
    );
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('IDEMPOTENCY_CONFLICT');
    expect(agent.calls).toHaveLength(1);
  });

  it.each([
    ['THROTTLED', 429, 'RATE_LIMITED', true],
    ['TIMEOUT', 503, 'SERVICE_UNAVAILABLE', true],
    ['UNAVAILABLE', 503, 'SERVICE_UNAVAILABLE', true],
    ['INVALID_RESPONSE', 500, 'INTERNAL_ERROR', false],
  ] as const)(
    'agent failure %s becomes %i %s with no internals',
    async (failure, status, code, retryable) => {
      const { h, agent, chat } = setup();
      await seed(h);
      agent.failure = failure;
      const res = await chat(
        asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
        h.deps,
      );
      expect(res.statusCode).toBe(status);
      const body = json(res);
      expect(body).toMatchObject({ code, retryable });
      expect(typeof body['correlationId']).toBe('string');
      expect(res.body).not.toMatch(/helper|runtime|arn:|THROTTLED|INVALID_RESPONSE/i);
    },
  );

  it('a failed turn is not recorded as done: a retry with the same key reaches the agent again', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    agent.failure = 'UNAVAILABLE';
    const ev = () => asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() });
    expect((await chat(ev(), h.deps)).statusCode).toBe(503);
    agent.failure = undefined;
    expect((await chat(ev(), h.deps)).statusCode).toBe(200);
    expect(agent.calls).toHaveLength(2);
  });

  it.each([
    ['not a contract', { reply: 'x' }],
    ['a wrong correlationId', undefined],
    ['a wrong session', undefined],
    ['a patch set smuggled in', undefined],
  ])('an agent reply with %s is rejected, never repaired', async (name, reply) => {
    const { h, agent, chat } = setup();
    await seed(h);
    agent.reply = (rec) => {
      const good = echoReply(rec) as Record<string, unknown>;
      if (reply !== undefined) return reply;
      if (name === 'a wrong correlationId')
        return { ...good, correlationId: '66666666-6666-4666-8666-666666666666' };
      if (name === 'a wrong session') return { ...good, sessionId: 'session-helper-chat-other' };
      return { ...good, patchSet: { operations: [] } };
    };
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
      h.deps,
    );
    expect(res.statusCode).toBe(500);
    expect(json(res)['code']).toBe('INTERNAL_ERROR');
  });

  // Delegation is not implemented in this API yet: a delegation request from the agent is
  // an instruction to the API, so it is dropped (and logged by type only), never forwarded.
  it.each([
    {
      type: 'delegateToPlanning',
      goal: 'reduce_travel_time',
      scenarioVersionId: 'v000001',
      note: 'zq-delegation-note',
    },
    {
      type: 'delegateToEvaluation',
      baselineRunId: 'run-base',
      comparisonRunIds: ['run-cand0'],
      goal: 'reduce_travel_time',
    },
  ])(
    'drops a $type agent action from the public reply; highlightTransitRoutes passes through',
    async (delegate) => {
      const { h, agent, chat } = setup();
      await seed(h);
      const highlight = { type: 'highlightTransitRoutes', routeIds: ['bus-01'] };
      agent.reply = (rec) => ({ ...(echoReply(rec) as object), uiActions: [highlight, delegate] });
      const before = CAPTURED_LOG_LINES.length;
      const res = await chat(
        asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
        h.deps,
      );
      expect(res.statusCode).toBe(200);
      expect(json(res)['uiActions']).toEqual([highlight]);
      expect(json(res)).not.toHaveProperty('delegation');
      const dropped = CAPTURED_LOG_LINES.slice(before)
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .filter((line) => line['message'] === 'helper_delegation.dropped');
      expect(dropped).toEqual([
        expect.objectContaining({
          level: 'info',
          projectId: P1,
          requestId: 'req-test',
          step: delegate.type,
          failureCategory: 'DELEGATION_DISABLED',
        }),
      ]);
      expect(CAPTURED_LOG_LINES.slice(before).join('\n')).not.toContain('zq-delegation-note');
    },
  );

  it('logs ids, durations and a failure category, never the message, the reply or the token', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    const secret = 'zq-secret-question-text';
    const before = CAPTURED_LOG_LINES.length;
    await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody({ message: secret }) }),
      h.deps,
    );
    agent.failure = 'TIMEOUT';
    await chat(
      asA({
        headers: headers('idem-helper-chat-two'),
        path: { projectId: P1 },
        body: chatBody({ message: secret, idempotencyKey: 'idem-helper-chat-two' }),
      }),
      h.deps,
    );
    const lines = CAPTURED_LOG_LINES.slice(before).join('\n');
    expect(lines).toContain('helper_agent.failed');
    expect(lines).toContain('DEPENDENCY_ERROR');
    expect(lines).toContain('"projectId":"prj-01aaaa"');
    expect(lines).toContain('durationMs');
    expect(lines).not.toContain(secret);
    expect(lines).not.toContain('A road segment');
    expect(lines).not.toContain(TOKEN);
  });
});

describe('GET /projects/{projectId}/ai/helper/memory', () => {
  it('lists with the path projectId, the query filters and the JWT caller', async () => {
    const { h, agent, list } = setup();
    await seed(h);
    const res = await list(
      asA({
        headers: { authorization: `Bearer ${TOKEN}` },
        path: { projectId: P1 },
        query: { kind: 'summary', limit: '10' },
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
    const rec = agent.calls[0] as RecordedHelperCall;
    expect(rec.operation).toBe('listMemory');
    expect(rec.request).toEqual({ projectId: P1, kind: 'summary', limit: 10 });
    expect(rec.call).toMatchObject({
      callerSub: USER_A_SUB,
      runtimeSessionId: memoryRuntimeSessionId(P1, USER_A_SUB),
    });
    expect(json(res)).toMatchObject({ contextOnly: true, disclosure: 'AI' });
  });

  it.each([
    { limit: '51' },
    { limit: '0' },
    { kind: 'nope' },
    { userId: USER_B_SUB },
    { projectId: P2 },
  ])('rejects query %j with 400', async (query) => {
    const { h, agent, list } = setup();
    await seed(h);
    const res = await list(
      asA({ headers: { authorization: `Bearer ${TOKEN}` }, path: { projectId: P1 }, query }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(agent.calls).toHaveLength(0);
  });

  it('a non-member gets 404; a reply for another project is rejected', async () => {
    const { h, agent, list } = setup();
    await seed(h);
    const other = await list(
      asRole('simtj-scenario-admin', USER_B_SUB, {
        headers: { authorization: `Bearer ${TOKEN}` },
        path: { projectId: P1 },
      }),
      h.deps,
    );
    expect(other.statusCode).toBe(404);
    agent.reply = (rec) => ({ ...(echoReply(rec) as object), projectId: P2 });
    const res = await list(
      asA({ headers: { authorization: `Bearer ${TOKEN}` }, path: { projectId: P1 } }),
      h.deps,
    );
    expect(res.statusCode).toBe(500);
  });

  it('maps an agent timeout to a retryable 503', async () => {
    const { h, agent, list } = setup();
    await seed(h);
    agent.failure = 'TIMEOUT';
    const res = await list(
      asA({ headers: { authorization: `Bearer ${TOKEN}` }, path: { projectId: P1 } }),
      h.deps,
    );
    expect(res.statusCode).toBe(503);
    expect(json(res)).toMatchObject({ code: 'SERVICE_UNAVAILABLE', retryable: true });
  });
});

describe('POST /projects/{projectId}/ai/helper/memory/clear', () => {
  const clearBody = (over: Record<string, unknown> = {}) => ({
    projectId: P1,
    scope: 'ALL',
    idempotencyKey: KEY,
    ...over,
  });

  it('clears ALL and returns the count; SELECTED passes the record ids', async () => {
    const { h, agent, clear } = setup();
    await seed(h);
    const all = await clear(
      asA({ headers: headers(), path: { projectId: P1 }, body: clearBody() }),
      h.deps,
    );
    expect(all.statusCode).toBe(200);
    expect(json(all)['deletedCount']).toBe(2);
    const sel = await clear(
      asA({
        headers: headers('idem-helper-chat-two'),
        path: { projectId: P1 },
        body: clearBody({
          scope: 'SELECTED',
          recordIds: ['m1'],
          idempotencyKey: 'idem-helper-chat-two',
        }),
      }),
      h.deps,
    );
    expect(sel.statusCode).toBe(200);
    expect(agent.calls.map((c) => c.operation)).toEqual(['clearMemory', 'clearMemory']);
    expect((agent.calls[1] as RecordedHelperCall).request).toMatchObject({ recordIds: ['m1'] });
  });

  it.each([
    ['SELECTED without ids', { scope: 'SELECTED' }],
    ['ALL with ids', { recordIds: ['m1'] }],
    ['an identity field', { createdBy: USER_B_SUB }],
  ])('rejects %s with 400', async (_n, over) => {
    const { h, agent, clear } = setup();
    await seed(h);
    const res = await clear(
      asA({ headers: headers(), path: { projectId: P1 }, body: clearBody(over) }),
      h.deps,
    );
    expect(res.statusCode).toBe(400);
    expect(agent.calls).toHaveLength(0);
  });

  it('rejects a body projectId that differs from the path, and replays on a repeated key', async () => {
    const { h, agent, clear } = setup();
    await seed(h);
    const bad = await clear(
      asA({ headers: headers(), path: { projectId: P1 }, body: clearBody({ projectId: P2 }) }),
      h.deps,
    );
    expect(bad.statusCode).toBe(400);
    const ev = () =>
      asA({
        headers: headers('idem-helper-clear-one'),
        path: { projectId: P1 },
        body: clearBody({ idempotencyKey: 'idem-helper-clear-one' }),
      });
    await clear(ev(), h.deps);
    await clear(ev(), h.deps);
    expect(agent.calls).toHaveLength(1);
  });
});

describe('properties', () => {
  it('Property: for all valid chat requests the agent gets the JWT caller and the exact body; session ids are 33..100 chars', async () => {
    await fc.assert(
      fc.asyncProperty(helperChatRequestArbitrary, async (generated) => {
        const { h, agent, chat } = setup();
        await seed(h);
        const body = { ...generated, projectId: P1 };
        const res = await chat(
          asA({ headers: headers(body.idempotencyKey), path: { projectId: P1 }, body }),
          h.deps,
        );
        expect(res.statusCode).toBe(200);
        const rec = agent.calls[0] as RecordedHelperCall;
        expect(rec.call.callerSub).toBe(USER_A_SUB);
        expect(rec.request).toEqual(body);
        const sid = rec.call.runtimeSessionId;
        expect(sid.length).toBeGreaterThanOrEqual(33);
        expect(sid.length).toBeLessThanOrEqual(100);
        expect(sid).toMatch(/^[A-Za-z0-9-]+$/);
        expect(sid).toBe(chatRuntimeSessionId(P1, body.sessionId, USER_A_SUB));
      }),
    );
  });

  it('Property: the runtime session differs per caller, per project and per session', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.uuid(), fc.string({ minLength: 16, maxLength: 40 }), (a, b, s) => {
        fc.pre(a !== b);
        expect(chatRuntimeSessionId(P1, s, a)).not.toBe(chatRuntimeSessionId(P1, s, b));
        expect(chatRuntimeSessionId(P1, s, a)).not.toBe(chatRuntimeSessionId(P2, s, a));
        expect(chatRuntimeSessionId(P1, s, a)).not.toBe(memoryRuntimeSessionId(P1, a));
      }),
    );
  });

  it('Property: every contract-valid agent reply that echoes the ids is returned unchanged; any other correlationId is rejected', async () => {
    await fc.assert(
      fc.asyncProperty(agentReplyWithoutDraft, fc.uuid(), async (generated, other) => {
        const { h, agent, chat } = setup();
        await seed(h);
        agent.reply = (rec) => ({
          ...generated,
          sessionId: (rec.request as HelperChatRequest).sessionId,
          correlationId: rec.call.correlationId,
        });
        const ok = await chat(
          asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
          h.deps,
        );
        expect(ok.statusCode).toBe(200);
        expect(json(ok)['reply']).toBe(generated.reply);
        fc.pre(other !== json(ok)['correlationId']);
        agent.reply = (rec) => ({
          ...generated,
          sessionId: (rec.request as HelperChatRequest).sessionId,
          correlationId: other,
        });
        const bad = await chat(
          asA({
            headers: headers('idem-helper-chat-two'),
            path: { projectId: P1 },
            body: chatBody({ idempotencyKey: 'idem-helper-chat-two' }),
          }),
          h.deps,
        );
        expect(bad.statusCode).toBe(500);
      }),
    );
  });

  it('Property: for all agent replies with or without a delegation request, the public reply keeps every other action in order and never a delegation request', async () => {
    await fc.assert(
      fc.asyncProperty(agentReplyWithDelegationWithoutDraft, async (generated) => {
        const { h, agent, chat } = setup();
        await seed(h);
        agent.reply = (rec) => ({
          ...generated,
          sessionId: (rec.request as HelperChatRequest).sessionId,
          correlationId: rec.call.correlationId,
        });
        const res = await chat(
          asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
          h.deps,
        );
        expect(res.statusCode).toBe(200);
        const isDelegate = (a: { type: string }) =>
          a.type === 'delegateToPlanning' || a.type === 'delegateToEvaluation';
        expect(json(res)['uiActions']).toEqual(generated.uiActions.filter((a) => !isDelegate(a)));
        expect(json(res)).not.toHaveProperty('delegation');
      }),
    );
  });

  it('Property: memory list and clear return valid agent replies and reject a reply for another project', async () => {
    await fc.assert(
      fc.asyncProperty(
        helperMemoryListResponseArbitrary,
        helperMemoryClearResponseArbitrary,
        helperMemoryClearRequestArbitrary,
        async (listReply, clearReply, clearReq) => {
          const { h, agent, list, clear } = setup();
          await seed(h);
          agent.reply = (rec) =>
            rec.operation === 'listMemory'
              ? { ...listReply, projectId: P1, correlationId: rec.call.correlationId }
              : { ...clearReply, projectId: P1, correlationId: rec.call.correlationId };
          const l = await list(
            asA({ headers: { authorization: `Bearer ${TOKEN}` }, path: { projectId: P1 } }),
            h.deps,
          );
          expect(l.statusCode).toBe(200);
          expect(json(l)['records']).toEqual(listReply.records);
          const c = await clear(
            asA({
              headers: headers(clearReq.idempotencyKey),
              path: { projectId: P1 },
              body: { ...clearReq, projectId: P1 },
            }),
            h.deps,
          );
          expect(c.statusCode).toBe(200);
          expect(json(c)['deletedCount']).toBe(clearReply.deletedCount);
          agent.reply = (rec) => ({
            ...clearReply,
            projectId: P2,
            correlationId: rec.call.correlationId,
          });
          const wrong = await clear(
            asA({
              headers: headers('idem-helper-chat-two'),
              path: { projectId: P1 },
              body: { projectId: P1, scope: 'ALL', idempotencyKey: 'idem-helper-chat-two' },
            }),
            h.deps,
          );
          expect(wrong.statusCode).toBe(500);
        },
      ),
    );
  });
});
describe('authorization by role (helper.use, DC-50)', () => {
  const memberOf = async (h: Harness, sub: string) => {
    await seedProject(h, P1, T0);
    await seedMember(h, P1, T0, sub);
  };
  const callers = (sub: string, role: Parameters<typeof asRole>[0]) => {
    const f = (rest: Parameters<typeof asRole>[2]) => asRole(role, sub, rest);
    return {
      chat: f({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
      list: f({ headers: { authorization: `Bearer ${TOKEN}` }, path: { projectId: P1 } }),
      clear: f({
        headers: headers('idem-helper-clear-two'),
        path: { projectId: P1 },
        body: { projectId: P1, scope: 'ALL', idempotencyKey: 'idem-helper-clear-two' },
      }),
    };
  };
  it('the permission table grants helper.use to every role (DC-54)', () => {
    for (const role of ROLES) expect(PERMISSION_MATRIX[role]['helper.use']).toBe('ALLOW');
  });
  it.each(ROLES)('%s who is a member is allowed on all three routes', async (role) => {
    const { h, agent, chat, list, clear } = setup();
    await memberOf(h, USER_A_SUB);
    const e = callers(USER_A_SUB, role);
    expect((await chat(e.chat, h.deps)).statusCode).toBe(200);
    expect((await list(e.list, h.deps)).statusCode).toBe(200);
    expect((await clear(e.clear, h.deps)).statusCode).toBe(200);
    expect(agent.calls).toHaveLength(3);
  });
  // simtj-admin is excluded: it reaches every project without membership.
  it.each(ROLES.filter((r) => r !== 'simtj-admin'))(
    '%s who is not a member gets 404 (membership is checked before the grant)',
    async (role) => {
      const { h, agent, chat, list, clear } = setup();
      await memberOf(h, USER_A_SUB);
      const e = callers(USER_B_SUB, role);
      for (const res of [
        await chat(e.chat, h.deps),
        await list(e.list, h.deps),
        await clear(e.clear, h.deps),
      ]) {
        expect(res.statusCode).toBe(404);
      }
      expect(agent.calls).toHaveLength(0);
    },
  );
});

describe('agent ErrorEnvelope replies', () => {
  const AGENT_MESSAGE = 'agent-secret-message-zq9';
  const FIELD_MESSAGE = 'agent-field-detail-zq9';
  const envelope = (code: string, retryable: boolean, extra: Record<string, unknown> = {}) => ({
    code,
    message: AGENT_MESSAGE,
    correlationId: '11111111-1111-4111-8111-111111111111',
    retryable,
    ...extra,
  });
  const EXPECTED: ReadonlyArray<readonly [string, boolean, number, string, boolean]> = [
    ['UNAUTHENTICATED', false, 401, 'UNAUTHENTICATED', false],
    ['FORBIDDEN', false, 403, 'FORBIDDEN', false],
    ['NOT_FOUND', false, 404, 'NOT_FOUND', false],
    ['IDEMPOTENCY_CONFLICT', false, 409, 'IDEMPOTENCY_CONFLICT', false],
    ['RATE_LIMITED', true, 429, 'RATE_LIMITED', true],
    ['THROTTLED', true, 429, 'RATE_LIMITED', true],
    ['SERVICE_UNAVAILABLE', true, 503, 'SERVICE_UNAVAILABLE', true],
    ['VALIDATION_ERROR', false, 500, 'INTERNAL_ERROR', false],
    ['VERSION_CONFLICT', false, 500, 'INTERNAL_ERROR', false],
    ['INTERNAL_ERROR', false, 500, 'INTERNAL_ERROR', false],
  ];

  async function callWith(reply: unknown) {
    const { h, agent, chat } = setup();
    await seed(h);
    agent.reply = () => reply;
    const before = CAPTURED_LOG_LINES.length;
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
      h.deps,
    );
    return { res, lines: CAPTURED_LOG_LINES.slice(before).join('\n') };
  }

  it.each(EXPECTED)(
    'maps agent %s to our own error body',
    async (code, retryable, status, own, ownRetryable) => {
      const { res, lines } = await callWith(
        envelope(code, retryable, {
          fieldErrors: [{ path: '/message', code: 'INVARIANT_VIOLATED', message: FIELD_MESSAGE }],
        }),
      );
      expect(res.statusCode).toBe(status);
      const body = json(res);
      expect(body['code']).toBe(own);
      expect(body['retryable']).toBe(ownRetryable);
      expect(body['fieldErrors']).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain(AGENT_MESSAGE);
      expect(JSON.stringify(body)).not.toContain(FIELD_MESSAGE);
      expect(body['correlationId']).not.toBe('11111111-1111-4111-8111-111111111111');
      expect(lines).toContain('helper_agent.failed');
      expect(lines).toContain('"failureCategory":"AGENT_ERROR"');
      expect(lines).toContain(`"agentErrorCode":"${code}"`);
      expect(lines).not.toContain(AGENT_MESSAGE);
      expect(lines).not.toContain(FIELD_MESSAGE);
      expect(lines).not.toContain(TOKEN);
    },
  );

  it('an unknown agent code is an invalid reply: 500 INTERNAL_ERROR, code not logged', async () => {
    const { res, lines } = await callWith(envelope('SOMETHING_NEW', false));
    expect(res.statusCode).toBe(500);
    expect(json(res)['code']).toBe('INTERNAL_ERROR');
    expect(lines).toContain('VALIDATION_INTERNAL');
    expect(lines).not.toContain('agentErrorCode');
    expect(lines).not.toContain('SOMETHING_NEW');
  });

  it('an envelope with extra fields is rejected as an invalid reply', async () => {
    const { res, lines } = await callWith(envelope('NOT_FOUND', false, { stack: 'at x' }));
    expect(res.statusCode).toBe(500);
    expect(json(res)['code']).toBe('INTERNAL_ERROR');
    expect(lines).toContain('VALIDATION_INTERNAL');
    expect(lines).not.toContain('agentErrorCode');
  });

  it('an envelope with a retryable flag that contradicts the code table is an invalid reply', async () => {
    const { res, lines } = await callWith(envelope('NOT_FOUND', true));
    expect(res.statusCode).toBe(500);
    expect(lines).toContain('VALIDATION_INTERNAL');
  });

  it('memory routes recognize an envelope too', async () => {
    const { h, agent, list } = setup();
    await seed(h);
    agent.reply = () => envelope('FORBIDDEN', false);
    const res = await list(
      asA({ headers: { authorization: `Bearer ${TOKEN}` }, path: { projectId: P1 }, query: {} }),
      h.deps,
    );
    expect(res.statusCode).toBe(403);
  });

  // Property 49: every contract error code the agent returns maps to a status from the
  // mapping table, 500 otherwise, and the agent's message never reaches body or log.
  // Validates: Requirements 6.2, 6.3
  it('Property 49: any agent error code gives the mapped status and never leaks the message', async () => {
    const table = new Map(EXPECTED.map((e) => [e[0], e[2]]));
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...ERROR_CODES, 'THROTTLED' as const), async (code) => {
        const retryable = code === 'THROTTLED' ? true : ERROR_CODE_TABLE[code].retryable;
        const { res, lines } = await callWith(envelope(code, retryable));
        expect(res.statusCode).toBe(table.get(code) ?? 500);
        expect(res.body ?? '').not.toContain(AGENT_MESSAGE);
        expect(lines).not.toContain(AGENT_MESSAGE);
        expect(lines).toContain(`"agentErrorCode":"${code}"`);
      }),
    );
  });
});

describe('rejected reply diagnostics (helper_agent.failed)', () => {
  async function rejected(reply: (rec: RecordedHelperCall) => unknown) {
    const { h, agent, chat } = setup();
    await seed(h);
    agent.reply = reply;
    const before = CAPTURED_LOG_LINES.length;
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
      h.deps,
    );
    const lines = CAPTURED_LOG_LINES.slice(before);
    const failed = lines.find((l) => l.includes('helper_agent.failed'));
    return {
      res,
      lines: lines.join('\n'),
      log: JSON.parse(failed ?? 'null') as Record<string, unknown>,
    };
  }
  const expectUnchanged = (res: { statusCode: number; body?: string }) => {
    expect(res.statusCode).toBe(500);
    expect(json(res as never)['code']).toBe('INTERNAL_ERROR');
    expect(res.body ?? '').not.toMatch(/replyIssues|usage|reply_/);
  };
  it('logs the path and type names of `usage: null`, and keeps the client response', async () => {
    const { res, log } = await rejected((rec) => ({
      ...(echoReply(rec) as Record<string, unknown>),
      usage: null,
    }));
    expectUnchanged(res);
    expect(log['failureCategory']).toBe('VALIDATION_INTERNAL');
    expect(log['replyKind']).toBe('object');
    expect(log['replyTopLevelKeys']).toContain('usage');
    expect(log['replyIssues']).toEqual([
      { path: '/usage', code: 'invalid_type', expected: 'object', received: 'null' },
    ]);
  });
  it('logs missing camelCase keys for a snake_case reply', async () => {
    const { res, log } = await rejected((rec) => {
      const good = echoReply(rec) as Record<string, unknown>;
      return {
        session_id: good['sessionId'],
        reply: good['reply'],
        ui_actions: [],
        citations: [],
        disclosure: 'AI',
        correlation_id: good['correlationId'],
      };
    });
    expectUnchanged(res);
    expect(log['replyTopLevelKeys']).toEqual([
      'citations',
      'correlation_id',
      'disclosure',
      'reply',
      'session_id',
      'ui_actions',
    ]);
    const issues = log['replyIssues'] as Array<Record<string, string>>;
    expect(issues.length).toBeGreaterThan(0);
    expect(issues).toContainEqual({
      path: '/sessionId',
      code: 'invalid_type',
      expected: 'string',
      received: 'undefined',
    });
  });
  it('logs replyKind for a reply that is not an object', async () => {
    for (const [reply, kind] of [
      ['plain text', 'string'],
      [[1, 2], 'array'],
      [42, 'other'],
    ] as const) {
      const { log } = await rejected(() => reply);
      expect(log['replyKind']).toBe(kind);
      expect(log['replyTopLevelKeys']).toEqual([]);
    }
  });
  it('logs invalid_json when the runtime body is not JSON (diagnostics carried by the error)', async () => {
    const { h, agent, chat } = setup();
    await seed(h);
    agent.reply = () => {
      throw new HelperAgentError('INVALID_RESPONSE', undefined, {
        replyKind: 'invalid_json',
        replyTopLevelKeys: [],
        replyIssues: [],
      });
    };
    const before = CAPTURED_LOG_LINES.length;
    const res = await chat(
      asA({ headers: headers(), path: { projectId: P1 }, body: chatBody() }),
      h.deps,
    );
    expectUnchanged(res);
    const log = JSON.parse(
      CAPTURED_LOG_LINES.slice(before).find((l) => l.includes('helper_agent.failed')) ?? 'null',
    ) as Record<string, unknown>;
    expect(log['replyKind']).toBe('invalid_json');
    expect(log['replyIssues']).toEqual([]);
  });
  it('caps issues at 10 and keys at 20, keeping only allowlisted key names', async () => {
    const reply: Record<string, unknown> = { citations: Array.from({ length: 30 }, () => 1) };
    for (let i = 0; i < 30; i += 1) reply[`k${String(i).padStart(2, '0')}`] = i;
    reply['bad key!'] = 1;
    const { log } = await rejected(() => reply);
    expect((log['replyIssues'] as unknown[]).length).toBeLessThanOrEqual(10);
    const keys = log['replyTopLevelKeys'] as string[];
    expect(keys.length).toBe(20);
    expect(keys.every((k) => /^[A-Za-z0-9_*]{1,40}$/.test(k))).toBe(true);
  });
  // Property 14: Validates: Requirements 18.5
  it('Property: no value, key text or message of a rejected reply appears in any log line', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), fc.string(), async (a, b) => {
        const value = `ZQX${a}`;
        const odd = `$ZQX${b}`;
        const { res, lines, log } = await rejected(() => ({
          reply: value,
          citations: value,
          uiActions: [{ type: value, [odd]: value }],
          usage: { [odd]: value },
          message: value,
          [odd]: value,
        }));
        expect(res.statusCode).toBe(500);
        expect(lines).not.toContain('ZQX');
        expect(JSON.stringify(log)).not.toContain(value);
        const keys = log['replyTopLevelKeys'] as string[];
        expect(keys.every((k) => /^[A-Za-z0-9_*]{1,40}$/.test(k))).toBe(true);
        const issues = log['replyIssues'] as Array<Record<string, string>>;
        for (const issue of issues) {
          expect(issue['path']).toMatch(/^(\/|(\/[A-Za-z0-9_*]{1,40})+)$/);
          expect(issue['code']).toMatch(/^[A-Za-z0-9_]+$/);
        }
      }),
    );
  });
});
