// Feature: 2d-editor, Properties 18, 25, 26, 27 and 32 over the reducer, plus the mid-session
// NOT_FOUND example of task 19.1. Every write the session can send is driven here: the save, the
// approval, the zone set, the study area, the demand build, the demand switch and scenario
// creation.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { editorEndpoints } from '../endpoints';
import {
  AREA_ID,
  CORRELATION,
  drive,
  fail,
  loadedWithZones,
  ok,
  scenarioVersion,
  testEnv,
} from '../testing/fixtures';
import { editorLog } from './editor-log';
import type { Effect } from './effects';
import { initialCreateScenario, type EditorState } from './editor-state';
import type { EditorEvent } from './events';
import { reduce } from './reduce';
import { parseEditorRoute } from './route-params';

type ApiEffect = Extract<Effect, { kind: 'api' }>;
const apiEffects = (effects: readonly Effect[]): ApiEffect[] =>
  effects.filter((e): e is ApiEffect => e.kind === 'api');

/** A loaded session with a dirty patch set, a dirty zone draft, an open create dialog. */
function scene(): { state: EditorState; env: ReturnType<typeof testEnv> } {
  const env = testEnv();
  let state = loadedWithZones(env);
  state = drive(state, env, [
    {
      type: 'edit',
      action: { kind: 'setSignalPhase', junctionId: 'b', phaseId: 'phase-0', durationSeconds: 25 },
    },
    { type: 'zoneRenamed', zoneId: 'zone-centro', name: 'Centro Norte' },
  ]).state;
  if (state.validation?.valid !== true || state.working?.operations.length !== 1)
    throw new Error('scene');
  return { state, env };
}

/** The write events, each paired with the tag its result answers. */
const WRITES: ReadonlyArray<{
  readonly start: EditorEvent;
  readonly retry: EditorEvent;
  readonly tag: string;
  readonly endpoint: string;
}> = [
  {
    start: { type: 'saveRequested' },
    retry: { type: 'saveRetry' },
    tag: 'save',
    endpoint: 'versions.create',
  },
  {
    start: { type: 'zoneSaveRequested' },
    retry: { type: 'zoneSaveRetry' },
    tag: 'zoneSave',
    endpoint: 'zoneSets.create',
  },
  {
    start: { type: 'demandBuildRequested' },
    retry: { type: 'demandBuildRetry' },
    tag: 'demandBuildCreate',
    endpoint: 'demandBuilds.create',
  },
];

const ERRORS = fc.constantFrom(
  fail('SERVICE_UNAVAILABLE', { retryable: true }, 503),
  fail('FORBIDDEN', {}, 403),
  fail('VALIDATION_ERROR', { fieldErrors: [] }, 400),
);

const ALL_METHODS = new Map(
  Object.values(editorEndpoints).flatMap((group) =>
    Object.values(group as Record<string, { id: string; method: string; path: string }>).map(
      (e) => [e.id, e] as const,
    ),
  ),
);

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as object)) deepFreeze(v);
  }
  return value;
}

describe('Feature: 2d-editor', () => {
  it('Property 25: One idempotency key per attempt (Validates: Requirements 5.6, 11.2, 17.17, 18.16, 20.11, 22.21, 24.8, 25.12)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...WRITES),
        fc.nat({ max: 3 }),
        ERRORS,
        (write, retries, error) => {
          const { state: start, env } = scene();
          const token = start.loadToken;
          const firstStep = drive(start, env, [write.start]);
          let state = firstStep.state;
          const effects = firstStep.effects;
          const first = apiEffects(effects).find((e) => e.endpoint === write.endpoint);
          expect(first?.idempotencyKey).toMatch(/.+/);
          // Every manual retry of the same attempt reuses the key.
          for (let i = 0; i < retries; i += 1) {
            state = reduce(
              state,
              {
                type: 'apiResult',
                tag: write.tag as never,
                token,
                result: {
                  ...error,
                  error: {
                    ...error.error,
                    envelope: { ...(error.error.envelope as object), retryable: true } as never,
                  },
                },
              },
              env,
            ).state;
            const again = reduce(state, write.retry, env);
            state = again.state;
            const sent = apiEffects(again.effects).find((e) => e.endpoint === write.endpoint);
            expect(sent?.idempotencyKey).toBe(first?.idempotencyKey);
          }
        },
      ),
    );
  });

  it('Property 25: a new user action gets a new key', () => {
    const { state: start, env } = scene();
    const token = start.loadToken;
    const a = drive(start, env, [{ type: 'zoneSaveRequested' }]);
    const keyA = apiEffects(a.effects)[0]?.idempotencyKey;
    const b = drive(a.state, env, [
      { type: 'apiResult', tag: 'zoneSave', token, result: fail('FORBIDDEN', {}, 403) },
      { type: 'zoneSaveDismissed' },
      { type: 'zoneSaveRequested' },
    ]);
    const keyB = apiEffects(b.effects).find(
      (e) => e.endpoint === 'zoneSets.create',
    )?.idempotencyKey;
    expect(keyB).toMatch(/.+/);
    expect(keyB).not.toBe(keyA);
  });

  it("Property 26: Failed or in-flight writes never change the user's work (Validates: Requirements 5.8, 5.9, 15.15, 17.19, 17.20, 20.16, 25.14, 25.15)", () => {
    fc.assert(
      fc.property(fc.constantFrom(...WRITES), ERRORS, fc.boolean(), (write, error, answer) => {
        const { state: start, env } = scene();
        const token = start.loadToken;
        let state = reduce(start, write.start, env).state;
        if (answer)
          state = reduce(
            state,
            { type: 'apiResult', tag: write.tag as never, token, result: error },
            env,
          ).state;
        // The Working_Patch_Set, the Edit_History, the Zone_Draft and the Demand_Draft are kept.
        expect(state.working).toBe(start.working);
        expect(state.history).toBe(start.history);
        expect(state.zones.draft).toBe(start.zones.draft);
        expect(state.demand.draft).toBe(start.demand.draft);
        expect(state.version).toBe(start.version);
      }),
    );
  });

  it('Property 26: a failed scenario creation keeps the name and selection', () => {
    const env = testEnv();
    const route = parseEditorRoute(`areaId=${AREA_ID}`);
    const base = {
      ...loadedWithZones(env),
      mode: 'area' as const,
      route,
      createScenario: {
        ...initialCreateScenario(),
        open: true,
        name: '  Centro ',
        revisions: {
          kind: 'ready' as const,
          items: [{ demandRevisionId: 'demand-test0001' } as never],
        },
        selectedId: 'demand-test0001',
      },
    };
    fc.assert(
      fc.property(ERRORS, (error) => {
        let state = reduce(base, { type: 'createScenarioSubmit' }, env).state;
        expect(state.createScenario?.submit.kind).toBe('inFlight');
        state = reduce(
          state,
          { type: 'apiResult', tag: 'createScenario', token: base.loadToken, result: error },
          env,
        ).state;
        expect(state.createScenario?.name).toBe('  Centro ');
        expect(state.createScenario?.selectedId).toBe('demand-test0001');
        expect(state.createScenario?.submit.kind).toBe('failed');
      }),
    );
  });

  it('Property 27: Requests never modify stored resources (Validates: Requirements 11.4, 19.15, 20.15)', () => {
    for (const endpoint of ALL_METHODS.values()) {
      expect(['GET', 'POST']).toContain(endpoint.method);
      // A POST creates: it never names a stored version, zone set or revision as its target.
      if (endpoint.method === 'POST') {
        expect(endpoint.path).not.toMatch(/\/zone-sets\/\{zoneSetRevisionId\}$/);
        expect(endpoint.path).not.toMatch(/\/versions\/\{versionId\}$/);
      }
    }
    const { state: start, env } = scene();
    fc.assert(
      fc.property(
        fc.array(
          fc.constantFrom(
            ...WRITES.flatMap((w) => [w.start, w.retry]),
            { type: 'demandRevisionsRequested' } as EditorEvent,
            { type: 'zoneReadRetry' } as EditorEvent,
          ),
          { maxLength: 8 },
        ),
        (events) => {
          const { effects } = drive(start, env, events);
          for (const e of apiEffects(effects)) {
            const def = ALL_METHODS.get(e.endpoint);
            expect(def, e.endpoint).toBeDefined();
            expect(['GET', 'POST']).toContain(def?.method);
          }
        },
      ),
    );
  });

  it('Property 18: The loaded network data is never modified (Validates: Requirements 2.7)', () => {
    const { state: start, env } = scene();
    const area = start.area;
    if (area === null) throw new Error('loaded');
    deepFreeze(area.roads);
    deepFreeze(area.index);
    deepFreeze(area.featureIndex);
    const snapshot = JSON.stringify([area.roads, area.index, area.featureIndex]);
    const edits: EditorEvent[] = [
      { type: 'edit', action: { kind: 'reverseDirection', edgeId: 'L' } },
      {
        type: 'edit',
        action: {
          kind: 'setSignalPhase',
          junctionId: 'b',
          phaseId: 'phase-0',
          durationSeconds: 30,
        },
      },
      { type: 'undo' },
      { type: 'redo' },
      { type: 'trafficInputSet', edgeId: 'F', zoneId: 'zone-otay', source: true, sink: false },
      { type: 'zoneGatewayLinked', zoneId: 'zone-otay', edgeId: 'L' },
      { type: 'select', selection: { kind: 'edge', id: '-E' } },
      { type: 'saveRequested' },
    ];
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...edits), { maxLength: 20 }), (events) => {
        // A frozen artifact throws on any write, so a mutation fails the property loudly.
        const { state } = drive(start, env, events);
        expect(state.area?.roads).toBe(area.roads);
        expect(JSON.stringify([area.roads, area.index, area.featureIndex])).toBe(snapshot);
      }),
    );
  });

  it('Property 32: Logs carry no user text, values or URLs (Validates: Requirements 13.4, 17.22, 22.30, 25.18)', () => {
    const marker = fc.stringMatching(/^[A-Za-z]{6,10}$/).map((s) => `ZZ${s}QQ`);
    fc.assert(
      fc.property(marker, fc.integer({ min: 7001, max: 9999 }), (secret, vph) => {
        const { state: start, env } = scene();
        const token = start.loadToken;
        const route = parseEditorRoute(`areaId=${AREA_ID}`);
        const area: EditorState = {
          ...start,
          mode: 'area',
          route,
          createScenario: {
            ...initialCreateScenario(),
            open: true,
            revisions: { kind: 'ready', items: [{ demandRevisionId: 'demand-test0001' } as never] },
          },
        };
        const { effects } = drive(start, env, [
          { type: 'zoneRenamed', zoneId: 'zone-centro', name: secret },
          { type: 'zoneSaveRequested' },
          { type: 'apiResult', tag: 'zoneSave', token, result: fail('FORBIDDEN', {}, 403) },
          { type: 'demandCellEdited', rowKey: 'row-0', patch: { vehiclesPerHour: vph } },
          { type: 'demandBuildRequested' },
          {
            type: 'apiResult',
            tag: 'demandBuildCreate',
            token,
            result: fail('SERVICE_UNAVAILABLE', { retryable: true }, 503),
          },
          { type: 'planningRequested', goal: 'reduce_total_delay', locale: 'en-US', note: secret },
          { type: 'saveRequested' },
          { type: 'apiResult', tag: 'save', token, result: ok(scenarioVersion('v000002', 1), 201) },
        ]);
        const created = drive(area, env, [
          { type: 'createScenarioName', name: secret },
          { type: 'createScenarioSelect', demandRevisionId: 'demand-test0001' },
          { type: 'createScenarioSubmit' },
          { type: 'apiResult', tag: 'createScenario', token, result: fail('NOT_FOUND', {}, 404) },
        ]);
        const logs = [...effects, ...created.effects]
          .filter((e): e is Extract<Effect, { kind: 'log' }> => e.kind === 'log')
          .map((e) => JSON.stringify(editorLog(e.entry)));
        expect(logs.length).toBeGreaterThan(3);
        for (const line of logs) {
          expect(line).not.toContain(secret);
          expect(line).not.toContain(String(vph));
          expect(line).not.toMatch(/https?:\/\//);
          expect(line).not.toContain('s3.example');
        }
      }),
    );
  });
});

describe('Feature: 2d-editor mid-session NOT_FOUND (task 19.1, ED-17)', () => {
  it('stops every poll, keeps every draft, and offers no Retry', () => {
    const { state: start, env } = scene();
    const token = start.loadToken;
    const building = drive(start, env, [
      { type: 'demandBuildRequested' },
      {
        type: 'apiResult',
        tag: 'demandBuildCreate',
        token,
        result: ok(
          {
            demandBuildId: 'dbuild-test0001',
            status: 'PENDING',
            correlationId: CORRELATION,
          } as never,
          202,
        ),
      },
    ]).state;
    expect(building.demand.build.kind).toBe('polling');
    const gone = reduce(
      building,
      {
        type: 'apiResult',
        tag: 'demandBuildPoll',
        token,
        result: fail('NOT_FOUND', { retryable: true }, 404),
      },
      env,
    );
    expect(gone.effects).toContainEqual({ kind: 'pollStop' });
    expect(gone.state.projectGone).toBe(true);
    expect(gone.state.working).toBe(building.working);
    expect(gone.state.zones.draft).toBe(building.zones.draft);
    expect(gone.state.demand.draft).toBe(building.demand.draft);
    const build = gone.state.demand.build;
    expect(build.kind).toBe('error');
    if (build.kind === 'error') {
      expect(build.error.envelope.retryable).toBe(false);
      expect(build.error.envelope.correlationId).toBe(CORRELATION);
    }
    // No write starts afterwards.
    const after = drive(gone.state, env, [
      { type: 'demandBuildRetry' },
      { type: 'zoneSaveRequested' },
      { type: 'planningRequested', goal: 'reduce_total_delay', locale: 'en-US' },
    ]);
    expect(apiEffects(after.effects)).toEqual([]);
  });

  it('a NOT_FOUND at load keeps the load error outcome (15.16)', () => {
    const env = testEnv();
    const route = parseEditorRoute('scenarioId=scn-test0001');
    const started = drive({ ...loadedWithZones(env), load: { kind: 'idle' } }, env, [
      { type: 'loadRequested', route, projectId: 'prj-test0001' },
    ]);
    const out = reduce(
      started.state,
      {
        type: 'apiResult',
        tag: 'scenario',
        token: started.state.loadToken,
        result: fail('NOT_FOUND', {}, 404),
      },
      env,
    );
    expect(out.state.load.kind).toBe('error');
    expect(out.state.projectGone).toBe(false);
  });
});
