// Task 23.1 to 23.4: the default synthetic demand transitions of the reducer (Requirements 27.2,
// 27.3, 27.4, 27.5, 27.6, 27.8, 27.10, 27.12, 27.15). Pure: no clock, no network, no DOM.
import { indexOf } from '@simtj/scenario-engine/testing';
import { describe, expect, it } from 'vitest';
import {
  AREA_ID,
  DEFAULT_DEMAND_ID,
  FEATURE_INDEX_STUB,
  NET_ID,
  PROJECT_ID,
  ZONE_SET_ID,
  availabilityFor,
  defaultDemandStatus,
  defaultManifest,
  defaultPointerView,
  demandPointerView,
  drive,
  fail,
  loadedState,
  loadedWithZones,
  must,
  ok,
  smallOdInputs,
  smallRoads,
  smallZoneSet,
  studyArea,
  testEnv,
  zoneManifest,
  zonePointer,
} from '../testing/fixtures';
import { deriveControlAvailability } from './control-permissions';
import type { Effect } from './effects';
import { initialEditorState, type EditorState } from './editor-state';
import type { ReducerEnv } from './reduce';
import { DEFAULT_DEMAND_POLL_MAX_MS, DEFAULT_DEMAND_POLL_MS } from './reduce-default-demand';
import { parseEditorRoute } from './route-params';
type Api = Extract<Effect, { kind: 'api' }>;
const apiOf = (effects: readonly Effect[], tag: string): Api | undefined =>
  effects.find((e): e is Api => e.kind === 'api' && e.tag === tag);
/** Area_Mode state after the load, with the study area carrying `defaultDemand`. */
function loadedArea(
  env: ReducerEnv,
  defaultDemand?: ReturnType<typeof defaultDemandStatus>,
): { state: EditorState; effects: Effect[] } {
  const route = parseEditorRoute(`areaId=${AREA_ID}`);
  const started = drive(initialEditorState(PROJECT_ID, route), env, [
    { type: 'loadRequested', route, projectId: PROJECT_ID },
  ]);
  const token = started.state.loadToken;
  const roads = smallRoads();
  const done = drive(started.state, env, [
    {
      type: 'apiResult',
      tag: 'area',
      token,
      result: ok(studyArea(defaultDemand === undefined ? {} : { defaultDemand })),
    },
    { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
    {
      type: 'artifactResult',
      role: 'networkIdIndex',
      token,
      outcome: { ok: true, value: indexOf(roads) },
    },
    { type: 'artifactResult', role: 'networkGeometry', token, outcome: { ok: true, value: null } },
    {
      type: 'artifactResult',
      role: 'featureIndex',
      token,
      outcome: { ok: true, value: { ...FEATURE_INDEX_STUB, networkRevisionId: NET_ID } },
    },
  ]);
  return done;
}
const presign = (role: string): unknown => ({
  role,
  url: `https://s3.example.invalid/${role}`,
  expiresAt: '2026-10-30T20:10:00Z',
});
/** Feeds the three default-revision reads of a READY default demand. */
function withDetails(state: EditorState, env: ReducerEnv): EditorState {
  const token = state.loadToken;
  return drive(state, env, [
    { type: 'apiResult', tag: 'defaultDemandPointer', token, result: ok(defaultPointerView()) },
    {
      type: 'apiResult',
      tag: 'defaultManifestPresign',
      token,
      result: ok(presign('manifest')),
    },
    { type: 'apiResult', tag: 'defaultOdPresign', token, result: ok(presign('odInputs')) },
    {
      type: 'artifactResult',
      role: 'demandManifest',
      token,
      outcome: { ok: true, value: defaultManifest() },
    },
    {
      type: 'artifactResult',
      role: 'defaultOdInputs',
      token,
      outcome: { ok: true, value: smallOdInputs() },
    },
  ]).state;
}
describe('Feature: 2d-editor default demand status (Requirements 27.2, 27.3)', () => {
  it('starts nothing for an absent defaultDemand', () => {
    const env = testEnv();
    const out = loadedArea(env);
    expect(out.state.defaultDemand.current).toBeNull();
    expect(out.state.defaultDemand.poll.kind).toBe('idle');
    expect(apiOf(out.effects, 'defaultDemandPoll')).toBeUndefined();
  });
  it('PENDING and BUILDING schedule the first re-read 3 seconds out', () => {
    for (const status of ['PENDING', 'BUILDING'] as const) {
      const env = testEnv();
      const out = loadedArea(env, defaultDemandStatus(status));
      expect(out.state.defaultDemand.poll.kind).toBe('polling');
      expect(out.effects).toContainEqual({
        kind: 'pollSchedule',
        tag: 'defaultDemandPoll',
        delayMs: DEFAULT_DEMAND_POLL_MS,
      });
    }
  });
  it('a tick reads the study area again; a READY answer announces once, stops the poll and reads the revision', () => {
    const env = testEnv();
    const first = loadedArea(env, defaultDemandStatus('PENDING'));
    const token = first.state.loadToken;
    const ticked = drive(first.state, env, [{ type: 'pollTick', tag: 'defaultDemandPoll' }]);
    const read = must(apiOf(ticked.effects, 'defaultDemandPoll'));
    expect(read.endpoint).toBe('areas.get');
    expect(read.params).toEqual({ projectId: PROJECT_ID, areaId: AREA_ID });
    const ready = drive(ticked.state, env, [
      {
        type: 'apiResult',
        tag: 'defaultDemandPoll',
        token,
        result: ok(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
      },
    ]);
    expect(ready.effects.filter((e) => e.kind === 'announce')).toEqual([
      { kind: 'announce', key: 'editor.defaultDemand.ready' },
    ]);
    expect(ready.effects).toContainEqual({ kind: 'pollStop', tag: 'defaultDemandPoll' });
    expect(apiOf(ready.effects, 'defaultDemandPointer')?.params).toEqual({
      projectId: PROJECT_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
    expect(apiOf(ready.effects, 'defaultManifestPresign')?.params['role']).toBe('manifest');
    expect(apiOf(ready.effects, 'defaultOdPresign')?.params['role']).toBe('odInputs');
    expect(ready.state.defaultDemand.poll.kind).toBe('idle');
  });
  it('a read that still says BUILDING announces nothing and schedules the next read', () => {
    const env = testEnv();
    const first = loadedArea(env, defaultDemandStatus('PENDING'));
    const token = first.state.loadToken;
    const out = drive(first.state, env, [
      { type: 'pollTick', tag: 'defaultDemandPoll' },
      {
        type: 'apiResult',
        tag: 'defaultDemandPoll',
        token,
        result: ok(studyArea({ defaultDemand: defaultDemandStatus('BUILDING') })),
      },
    ]);
    // PENDING to BUILDING is a status change, so one announcement; the next BUILDING read adds none.
    expect(out.effects.filter((e) => e.kind === 'announce')).toHaveLength(1);
    const again = drive(out.state, env, [
      { type: 'pollTick', tag: 'defaultDemandPoll' },
      {
        type: 'apiResult',
        tag: 'defaultDemandPoll',
        token,
        result: ok(studyArea({ defaultDemand: defaultDemandStatus('BUILDING') })),
      },
    ]);
    expect(again.effects.filter((e) => e.kind === 'announce')).toEqual([]);
    expect(again.effects.some((e) => e.kind === 'pollSchedule')).toBe(true);
  });
  it('stops reading after 10 minutes and keeps the status', () => {
    let now = 1_000;
    const env = testEnv({ now: () => now });
    const first = loadedArea(env, defaultDemandStatus('BUILDING'));
    now += DEFAULT_DEMAND_POLL_MAX_MS;
    const out = drive(first.state, env, [{ type: 'pollTick', tag: 'defaultDemandPoll' }]);
    expect(apiOf(out.effects, 'defaultDemandPoll')).toBeUndefined();
    expect(out.state.defaultDemand.poll.kind).toBe('exhausted');
    expect(out.state.defaultDemand.current?.status).toBe('BUILDING');
  });
  it('a failed re-read stops the poll and keeps the error for the panel', () => {
    const env = testEnv();
    const first = loadedArea(env, defaultDemandStatus('PENDING'));
    const out = drive(first.state, env, [
      { type: 'pollTick', tag: 'defaultDemandPoll' },
      {
        type: 'apiResult',
        tag: 'defaultDemandPoll',
        token: first.state.loadToken,
        result: fail('SERVICE_UNAVAILABLE', {}, 503),
      },
    ]);
    expect(out.state.defaultDemand.poll.kind).toBe('failed');
    expect(out.effects).toContainEqual({ kind: 'pollStop', tag: 'defaultDemandPoll' });
  });
  it('a late answer under an older load token is dropped', () => {
    const env = testEnv();
    const first = loadedArea(env, defaultDemandStatus('PENDING'));
    const out = drive(first.state, env, [
      { type: 'pollTick', tag: 'defaultDemandPoll' },
      {
        type: 'apiResult',
        tag: 'defaultDemandPoll',
        token: first.state.loadToken - 1,
        result: ok(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
      },
    ]);
    expect(out.state.defaultDemand.current?.status).toBe('PENDING');
  });
  it('logs only the closed keys: ids, status, error code', () => {
    const env = testEnv();
    const out = loadedArea(env, defaultDemandStatus('FAILED'));
    const entry = out.effects.find(
      (e) => e.kind === 'log' && e.entry.event === 'editor.defaultDemand.failed',
    );
    expect(entry).toMatchObject({
      entry: {
        areaId: AREA_ID,
        defaultDemandStatus: 'FAILED',
        failureCategory: 'DEFAULT_DEMAND_NO_GATEWAYS',
      },
    });
  });
});
describe('Feature: 2d-editor default demand details (Requirements 27.4, 27.5)', () => {
  it('reads the pointer, manifest and inputs, then shows them', () => {
    const env = testEnv();
    const first = loadedArea(env, defaultDemandStatus('READY'));
    expect(first.state.defaultDemand.details.kind).toBe('loading');
    const done = withDetails(first.state, env);
    const details = done.defaultDemand.details;
    expect(details.kind).toBe('ready');
    if (details.kind === 'ready') {
      expect(details.manifest.assumptions.defaultProfile?.vehicleClassSplit.passenger).toBe(0.87);
      expect(details.odInputs.odMatrix).toHaveLength(2);
    }
  });
  it('a revision without origin DEFAULT is invalid data', () => {
    const env = testEnv();
    const first = loadedArea(env, defaultDemandStatus('READY'));
    const token = first.state.loadToken;
    const out = drive(first.state, env, [
      { type: 'apiResult', tag: 'defaultDemandPointer', token, result: ok(demandPointerView()) },
      {
        type: 'artifactResult',
        role: 'demandManifest',
        token,
        outcome: { ok: true, value: defaultManifest() },
      },
      {
        type: 'artifactResult',
        role: 'defaultOdInputs',
        token,
        outcome: { ok: true, value: smallOdInputs() },
      },
    ]);
    expect(out.state.defaultDemand.details.kind).toBe('invalid');
  });
  it('a manifest that fails its Contract is invalid data; a failed fetch is a read error', () => {
    const env = testEnv();
    const first = loadedArea(env, defaultDemandStatus('READY'));
    const token = first.state.loadToken;
    const client = (code: 'VALIDATION_ERROR' | 'SERVICE_UNAVAILABLE'): never =>
      ({
        envelope: { code, message: 'x', correlationId: 'c', retryable: false },
        status: null,
        source: 'client',
      }) as never;
    const invalid = drive(first.state, env, [
      {
        type: 'artifactResult',
        role: 'demandManifest',
        token,
        outcome: { ok: false, error: client('VALIDATION_ERROR') },
      },
    ]);
    expect(invalid.state.defaultDemand.details.kind).toBe('invalid');
    const failed = drive(first.state, env, [
      {
        type: 'artifactResult',
        role: 'defaultOdInputs',
        token,
        outcome: { ok: false, error: client('SERVICE_UNAVAILABLE') },
      },
    ]);
    expect(failed.state.defaultDemand.details.kind).toBe('failed');
  });
});
describe('Feature: 2d-editor retry default demand (Requirements 27.6, 27.7)', () => {
  const FAILED_RETRYABLE = defaultDemandStatus('FAILED', {
    failure: { code: 'SERVICE_UNAVAILABLE', retryable: true },
  });
  it('sends POST default-demand with one Idempotency-Key per attempt', () => {
    const env = testEnv();
    const first = loadedArea(env, FAILED_RETRYABLE);
    const out = drive(first.state, env, [{ type: 'defaultDemandRetry' }]);
    const post = must(apiOf(out.effects, 'defaultDemandRetry'));
    expect(post.endpoint).toBe('areas.defaultDemand');
    expect(post.params).toEqual({ projectId: PROJECT_ID, areaId: AREA_ID });
    expect(post.idempotencyKey).toBe('key-1');
    expect(post.body).toBeUndefined();
    // A second press while the request runs sends nothing.
    expect(drive(out.state, env, [{ type: 'defaultDemandRetry' }]).effects).toEqual([]);
  });
  it('is offered for an absent defaultDemand and refused for a non-retryable failure', () => {
    const env = testEnv();
    const absent = loadedArea(env);
    expect(
      apiOf(
        drive(absent.state, env, [{ type: 'defaultDemandRetry' }]).effects,
        'defaultDemandRetry',
      ),
    ).toBeDefined();
    const fixed = loadedArea(env, defaultDemandStatus('FAILED'));
    expect(drive(fixed.state, env, [{ type: 'defaultDemandRetry' }]).effects).toEqual([]);
    const ready = loadedArea(env, defaultDemandStatus('READY'));
    expect(drive(ready.state, env, [{ type: 'defaultDemandRetry' }]).effects).toEqual([]);
  });
  it('does nothing without demand.edit', () => {
    const env = testEnv({ availability: deriveControlAvailability(() => false) });
    const first = loadedArea(env, FAILED_RETRYABLE);
    expect(drive(first.state, env, [{ type: 'defaultDemandRetry' }]).effects).toEqual([]);
  });
  it('a 202 with PENDING starts the poll; a rejected request keeps the failure and the error', () => {
    const env = testEnv();
    const first = loadedArea(env, FAILED_RETRYABLE);
    const token = first.state.loadToken;
    const sent = drive(first.state, env, [{ type: 'defaultDemandRetry' }]);
    const accepted = drive(sent.state, env, [
      {
        type: 'apiResult',
        tag: 'defaultDemandRetry',
        token,
        result: ok(defaultDemandStatus('PENDING'), 202),
      },
    ]);
    expect(accepted.state.defaultDemand.poll.kind).toBe('polling');
    expect(accepted.state.defaultDemand.retry.kind).toBe('idle');
    const rejected = drive(sent.state, env, [
      { type: 'apiResult', tag: 'defaultDemandRetry', token, result: fail('FORBIDDEN', {}, 403) },
    ]);
    expect(rejected.state.defaultDemand.retry.kind).toBe('failed');
    expect(rejected.state.defaultDemand.current?.status).toBe('FAILED');
  });
});
describe('Feature: 2d-editor replace default demand (Requirements 27.10, 27.11, 27.12)', () => {
  function areaWithZones(env: ReducerEnv): EditorState {
    const ready = withDetails(loadedArea(env, defaultDemandStatus('READY')).state, env);
    const token = ready.loadToken;
    return drive(ready, env, [
      {
        type: 'apiResult',
        tag: 'zonePointers',
        token,
        result: ok({ items: [zonePointer()], nextCursor: null }),
      },
      {
        type: 'apiResult',
        tag: 'zoneSet',
        token,
        result: ok({ pointer: zonePointer(), manifest: zoneManifest() }),
      },
      { type: 'apiResult', tag: 'zonePresign', token, result: ok(presign('zonesGeojson')) },
      {
        type: 'artifactResult',
        role: 'zonesGeojson',
        token,
        outcome: { ok: true, value: smallZoneSet() },
      },
    ]).state;
  }
  it('starts the Demand_Draft from the default inputs and seed, and leaves the default untouched', () => {
    const env = testEnv();
    const state = areaWithZones(env);
    const out = drive(state, env, [{ type: 'defaultDemandReplace' }]);
    const draft = must(out.state.demand.draft);
    expect(draft.zoneSetRevisionId).toBe(ZONE_SET_ID);
    expect(draft.rows.map((r) => r.cell.vehiclesPerHour)).toEqual([120, 80]);
    expect(draft.trafficInputs).toHaveLength(1);
    expect(draft.seed).toBe(42);
    expect(out.effects.some((e) => e.kind === 'api')).toBe(false);
    expect(out.state.defaultDemand.details.kind).toBe('ready');
  });
  it('does nothing without demand.edit or before the default is read', () => {
    const env = testEnv();
    const state = areaWithZones(env);
    const denied = testEnv({ availability: availabilityFor(false) });
    expect(drive(state, denied, [{ type: 'defaultDemandReplace' }]).state).toBe(state);
    const noDetails = loadedArea(env, defaultDemandStatus('READY')).state;
    expect(drive(noDetails, env, [{ type: 'defaultDemandReplace' }]).state).toBe(noDetails);
  });
  it('the Zone_Draft of a default zone set has that revision as its parent (27.12)', () => {
    const env = testEnv();
    const state = loadedWithZones(env);
    expect(state.zones.draft.parentZoneSetRevisionId).toBe(state.zones.activeId);
  });
});
describe('Feature: 2d-editor default preselection in the dialog (Requirements 27.8, 27.5)', () => {
  const revisions = (): unknown => ({
    items: [
      demandPointerView('demand-aaa'),
      defaultPointerView(),
      { ...defaultPointerView(), demandRevisionId: 'demand-default02' },
    ],
    nextCursor: null,
  });
  function openWithZones(env: ReducerEnv, details: 'ready' | 'invalid'): EditorState {
    let state = loadedArea(env, defaultDemandStatus('READY')).state;
    const token = state.loadToken;
    state = drive(state, env, [
      {
        type: 'apiResult',
        tag: 'zonePointers',
        token,
        result: ok({ items: [zonePointer()], nextCursor: null }),
      },
      {
        type: 'apiResult',
        tag: 'zoneSet',
        token,
        result: ok({ pointer: zonePointer(), manifest: zoneManifest() }),
      },
      { type: 'apiResult', tag: 'zonePresign', token, result: ok(presign('zonesGeojson')) },
      {
        type: 'artifactResult',
        role: 'zonesGeojson',
        token,
        outcome: { ok: true, value: smallZoneSet() },
      },
    ]).state;
    if (details === 'ready') state = withDetails(state, env);
    else {
      state = drive(state, env, [
        {
          type: 'apiResult',
          tag: 'defaultDemandPointer',
          token,
          result: ok(demandPointerView()),
        },
        {
          type: 'artifactResult',
          role: 'demandManifest',
          token,
          outcome: { ok: true, value: defaultManifest() },
        },
        {
          type: 'artifactResult',
          role: 'defaultOdInputs',
          token,
          outcome: { ok: true, value: smallOdInputs() },
        },
      ]).state;
    }
    return drive(state, env, [{ type: 'createScenarioOpened' }]).state;
  }
  it('selects the listed default revision with the lowest id when the list arrives', () => {
    const env = testEnv();
    const state = openWithZones(env, 'ready');
    const out = drive(state, env, [
      {
        type: 'apiResult',
        tag: 'createRevisions',
        token: state.loadToken,
        result: ok(revisions()),
      },
    ]);
    expect(out.state.createScenario?.selectedId).toBe(DEFAULT_DEMAND_ID);
  });
  it('selects nothing when the default data is invalid (27.5)', () => {
    const env = testEnv();
    const state = openWithZones(env, 'invalid');
    expect(state.defaultDemand.details.kind).toBe('invalid');
    const out = drive(state, env, [
      {
        type: 'apiResult',
        tag: 'createRevisions',
        token: state.loadToken,
        result: ok(revisions()),
      },
    ]);
    expect(out.state.createScenario?.selectedId).toBeNull();
  });
});
describe('Feature: 2d-editor current demand of a default version (Requirement 27.13)', () => {
  it('records whether the version demand revision has origin DEFAULT', () => {
    const env = testEnv();
    const read = (view: unknown): boolean => {
      const state = loadedState(env);
      return drive(state, env, [
        {
          type: 'apiResult',
          tag: 'zonePointers',
          token: state.loadToken,
          result: ok({ items: [zonePointer()], nextCursor: null }),
        },
        { type: 'apiResult', tag: 'demandPointer', token: state.loadToken, result: ok(view) },
      ]).state.defaultDemand.versionDemandIsDefault;
    };
    expect(read(defaultPointerView())).toBe(true);
    expect(read(demandPointerView())).toBe(false);
  });
});
describe('Feature: 2d-editor default demand READY after the load (refresh-free)', () => {
  const noZones = { type: 'apiResult', tag: 'zonePointers', ok: true } as const;
  const readyPoll = (token: number): Parameters<typeof drive>[2] => [
    { type: 'pollTick', tag: 'defaultDemandPoll' },
    {
      type: 'apiResult',
      tag: 'defaultDemandPoll',
      token,
      result: ok(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
    },
  ];
  function buildingWithNoZones(env: ReducerEnv): EditorState {
    const first = loadedArea(env, defaultDemandStatus('BUILDING'));
    const token = first.state.loadToken;
    const out = drive(first.state, env, [
      { type: noZones.type, tag: noZones.tag, token, result: ok({ items: [], nextCursor: null }) },
    ]);
    expect(out.state.zones.kind).toBe('none');
    return out.state;
  }
  it('BUILDING to READY reads the zone sets and the default revision once, with the load token', () => {
    const env = testEnv();
    const building = buildingWithNoZones(env);
    const out = drive(building, env, readyPoll(building.loadToken));
    const list = must(apiOf(out.effects, 'zonePointers'));
    expect(list.endpoint).toBe('zoneSets.list');
    expect(list.params).toEqual({ projectId: PROJECT_ID, areaId: AREA_ID });
    expect(list.token).toBe(building.loadToken);
    expect(list.correlationId).toBe(building.correlationId);
    expect(out.effects.filter((e) => e.kind === 'api' && e.tag === 'zonePointers')).toHaveLength(1);
    expect(apiOf(out.effects, 'defaultDemandPointer')?.params).toEqual({
      projectId: PROJECT_ID,
      demandRevisionId: DEFAULT_DEMAND_ID,
    });
    expect(out.state.zones.kind).toBe('loading');
  });
  it('a second READY result does not read again', () => {
    const env = testEnv();
    const building = buildingWithNoZones(env);
    const first = drive(building, env, readyPoll(building.loadToken));
    const again = drive(first.state, env, [
      {
        type: 'apiResult',
        tag: 'defaultDemandPoll',
        token: building.loadToken,
        result: ok(studyArea({ defaultDemand: defaultDemandStatus('READY') })),
      },
    ]);
    expect(apiOf(again.effects, 'zonePointers')).toBeUndefined();
    expect(apiOf(again.effects, 'defaultDemandPointer')).toBeUndefined();
  });
  it('fills the zone set, then the create-scenario revisions of an open dialog', () => {
    const env = testEnv();
    const building = buildingWithNoZones(env);
    const token = building.loadToken;
    const opened = drive(building, env, [{ type: 'createScenarioOpened', name: 'Base' }]).state;
    expect(opened.createScenario?.revisions).toEqual({ kind: 'ready', items: [] });
    const ready = drive(opened, env, readyPoll(token)).state;
    expect(ready.createScenario?.revisions.kind).toBe('loading');
    const done = drive(ready, env, [
      {
        type: 'apiResult',
        tag: 'zonePointers',
        token,
        result: ok({ items: [zonePointer()], nextCursor: null }),
      },
      {
        type: 'apiResult',
        tag: 'zoneSet',
        token,
        result: ok({ pointer: zonePointer(), manifest: zoneManifest() }),
      },
      { type: 'apiResult', tag: 'zonePresign', token, result: ok(presign('zonesGeojson')) },
      {
        type: 'artifactResult',
        role: 'zonesGeojson',
        token,
        outcome: { ok: true, value: smallZoneSet() },
      },
    ]);
    expect(done.state.zones.kind).toBe('ready');
    expect(apiOf(done.effects, 'createRevisions')?.query).toEqual({
      zoneSetRevisionId: ZONE_SET_ID,
    });
  });
  it('leaves a user zone draft alone', () => {
    const env = testEnv();
    const building = buildingWithNoZones(env);
    const drawing = { ...building, zones: { ...building.zones, drawing: true } };
    const out = drive(drawing, env, readyPoll(building.loadToken));
    expect(apiOf(out.effects, 'zonePointers')).toBeUndefined();
    expect(out.state.zones.drawing).toBe(true);
  });
});
