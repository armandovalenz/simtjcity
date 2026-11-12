// Task 14.4: planning, preview and approval transitions of the reducer. Pure: no clock, no network.
import { describe, expect, it } from 'vitest';
import { drive, fail, loadedState, must, ok, scenarioVersion, testEnv } from '../testing/fixtures';
import { ADDING, CORRELATION } from '../testing/planning-scene';
import { proposalOf } from '../testing/proposals';
import { deriveControlAvailability } from './control-permissions';
import type { Effect } from './effects';

const ASK = {
  type: 'planningRequested' as const,
  goal: 'reduce_stops' as const,
  locale: 'es-MX' as const,
  note: '  keep buses  ',
};

function api(effects: readonly Effect[], tag: string): Extract<Effect, { kind: 'api' }> {
  return must(
    effects.find((e): e is Extract<Effect, { kind: 'api' }> => e.kind === 'api' && e.tag === tag),
  );
}

function view(status: string, extra: Record<string, unknown> = {}): unknown {
  return {
    requestId: 'req-test0001',
    projectId: 'prj-test0001',
    scenarioId: 'scn-test0001',
    sourceScenarioVersionId: 'v000001',
    goal: 'reduce_stops',
    locale: 'es-MX',
    status,
    correlationId: CORRELATION,
    createdAt: '2026-10-30T20:00:00Z',
    ...extra,
  };
}

describe('Feature: 2d-editor planning request (Requirements 17.3, 17.4)', () => {
  it('sends the loaded version, goal, locale and a trimmed note under one attempt key', () => {
    const env = testEnv();
    const out = drive(loadedState(env), env, [ASK]);
    const effect = api(out.effects, 'planningCreate');
    expect(effect.endpoint).toBe('planning.create');
    expect(effect.body).toEqual({
      scenarioId: 'scn-test0001',
      areaId: 'area-test0001',
      sourceScenarioVersionId: 'v000001',
      goal: 'reduce_stops',
      locale: 'es-MX',
      note: 'keep buses',
    });
    expect(effect.idempotencyKey).toBe('key-1');
    expect(out.state.planning.kind).toBe('requesting');
  });

  it('does nothing without proposal.request or while a request is running', () => {
    const denied = testEnv({ availability: deriveControlAvailability(() => false) });
    expect(drive(loadedState(testEnv()), denied, [ASK]).effects).toEqual([]);
    const env = testEnv();
    const first = drive(loadedState(env), env, [ASK]);
    expect(drive(first.state, env, [ASK]).effects).toEqual([]);
  });

  it('polls at most once every 2 s and stops on SUCCEEDED', () => {
    let now = 10_000;
    const env = testEnv({ now: () => now });
    const asked = drive(loadedState(env), env, [ASK]);
    const token = asked.state.loadToken;
    const accepted = drive(asked.state, env, [
      {
        type: 'apiResult',
        tag: 'planningCreate',
        token,
        result: ok(
          { requestId: 'req-test0001', status: 'QUEUED', correlationId: CORRELATION },
          202,
        ),
      },
    ]);
    expect(api(accepted.effects, 'planningPoll').endpoint).toBe('planning.get');
    // The read returned 600 ms after it started: the next one waits the other 1400 ms.
    now = 10_600;
    const queued = drive(accepted.state, env, [
      { type: 'apiResult', tag: 'planningPoll', token, result: ok(view('RUNNING')) },
    ]);
    expect(queued.effects).toEqual([{ kind: 'pollSchedule', tag: 'planningPoll', delayMs: 1_400 }]);
    now = 12_000;
    const tick = drive(queued.state, env, [{ type: 'planningPollTick' }]);
    expect(api(tick.effects, 'planningPoll').params).toEqual({
      projectId: 'prj-test0001',
      requestId: 'req-test0001',
    });
    const proposal = proposalOf([[ADDING]]);
    const done = drive(tick.state, env, [
      {
        type: 'apiResult',
        tag: 'planningPoll',
        token,
        result: ok(view('SUCCEEDED', { proposal })),
      },
    ]);
    expect(done.state.planning.kind).toBe('ready');
    expect(done.effects.some((e) => e.kind === 'pollStop')).toBe(true);
  });

  it('shows no candidate for FAILED or for an envelope', () => {
    const env = testEnv();
    const asked = drive(loadedState(env), env, [ASK]);
    const token = asked.state.loadToken;
    const envelope = drive(asked.state, env, [
      {
        type: 'apiResult',
        tag: 'planningCreate',
        token,
        result: fail('SERVICE_UNAVAILABLE', {}, 503),
      },
    ]);
    expect(envelope.state.planning.kind).toBe('failed');
    const polling = drive(asked.state, env, [
      {
        type: 'apiResult',
        tag: 'planningCreate',
        token,
        result: ok(
          { requestId: 'req-test0001', status: 'QUEUED', correlationId: CORRELATION },
          202,
        ),
      },
      {
        type: 'apiResult',
        tag: 'planningPoll',
        token,
        result: ok(
          view('FAILED', {
            failure: {
              code: 'INTERNAL_ERROR',
              message: 'x',
              correlationId: CORRELATION,
              retryable: false,
            },
          }),
        ),
      },
    ]);
    expect(polling.state.planning.kind).toBe('failed');
    expect(polling.state.preview).toBeNull();
  });

  it('a late answer under an old load token is dropped', () => {
    const env = testEnv();
    const asked = drive(loadedState(env), env, [ASK]);
    const stale = drive(asked.state, env, [
      {
        type: 'apiResult',
        tag: 'planningCreate',
        token: asked.state.loadToken - 1,
        result: ok(
          { requestId: 'req-test0001', status: 'QUEUED', correlationId: CORRELATION },
          202,
        ),
      },
    ]);
    expect(stale.state.planning.kind).toBe('requesting');
  });
});

describe('Feature: 2d-editor approval (Requirements 17.17 to 17.20)', () => {
  function previewed(over: Parameters<typeof testEnv>[0] = {}) {
    const env = testEnv(over);
    const state = loadedState(env);
    const ready = {
      ...state,
      planning: {
        kind: 'ready' as const,
        requestId: 'req-test0001',
        proposal: proposalOf([[ADDING]]),
      },
    };
    return { env, state: drive(ready, env, [{ type: 'previewOpened', candidateId: 'c1' }]).state };
  }

  it('sends expectedHeadVersionId under one key; a manual retry reuses it', () => {
    const { env, state } = previewed();
    const sent = drive(state, env, [{ type: 'approveRequested' }]);
    const first = api(sent.effects, 'approve');
    expect(first.body).toEqual({ expectedHeadVersionId: 'v000001' });
    expect(first.params).toMatchObject({ proposalId: 'prop-test0001', candidateId: 'c1' });
    const failed = drive(sent.state, env, [
      {
        type: 'apiResult',
        tag: 'approve',
        token: sent.state.loadToken,
        result: fail('SERVICE_UNAVAILABLE', { retryable: true }, 503),
      },
    ]);
    expect(failed.state.preview).not.toBeNull();
    const retry = drive(failed.state, env, [{ type: 'approveRetry' }]);
    expect(api(retry.effects, 'approve').idempotencyKey).toBe(first.idempotencyKey);
  });

  it('does not send without proposal.approve, and sends once while in flight', () => {
    const denied = previewed({
      availability: deriveControlAvailability((p) => p !== 'proposal.approve'),
    });
    expect(drive(denied.state, denied.env, [{ type: 'approveRequested' }]).effects).toEqual([]);
    const { env, state } = previewed();
    const twice = drive(state, env, [{ type: 'approveRequested' }, { type: 'approveRequested' }]);
    expect(twice.effects.filter((e) => e.kind === 'api')).toHaveLength(1);
  });

  it('success closes the preview, adopts the version and announces', () => {
    const { env, state } = previewed();
    const sent = drive(state, env, [{ type: 'approveRequested' }]);
    const done = drive(sent.state, env, [
      {
        type: 'apiResult',
        tag: 'approve',
        token: sent.state.loadToken,
        result: ok(scenarioVersion('v000002', 1), 201),
      },
    ]);
    expect(done.state.preview).toBeNull();
    expect(must(done.state.version).version.versionId).toBe('v000002');
    expect(done.effects).toContainEqual({
      kind: 'announce',
      key: 'editor.announce.approved',
      params: { versionId: 'v000002' },
    });
    expect(done.effects.some((e) => e.kind === 'navigate')).toBe(true);
  });

  it.each(['FORBIDDEN', 'VALIDATION_ERROR', 'NOT_FOUND', 'VERSION_CONFLICT'])(
    '%s keeps the preview and the working patch set',
    (code) => {
      const { env, state } = previewed();
      const sent = drive(state, env, [{ type: 'approveRequested' }]);
      const failed = drive(sent.state, env, [
        { type: 'apiResult', tag: 'approve', token: sent.state.loadToken, result: fail(code) },
      ]);
      expect(failed.state.preview?.approve.kind).toBe('failed');
      expect(failed.state.working).toEqual(state.working);
      expect(must(failed.state.version).version.versionId).toBe('v000001');
    },
  );

  it('"Reload latest version" loads the head only after VERSION_CONFLICT', () => {
    const { env, state } = previewed();
    const sent = drive(state, env, [{ type: 'approveRequested' }]);
    const conflict = drive(sent.state, env, [
      {
        type: 'apiResult',
        tag: 'approve',
        token: sent.state.loadToken,
        result: fail('VERSION_CONFLICT'),
      },
    ]);
    const reload = drive(conflict.state, env, [{ type: 'approveReloadConfirmed' }]);
    expect(api(reload.effects, 'scenario').endpoint).toBe('scenarios.get');
    expect(reload.state.preview).toBeNull();
    // Without the conflict the event does nothing.
    expect(drive(state, env, [{ type: 'approveReloadConfirmed' }]).effects).toEqual([]);
  });
});
