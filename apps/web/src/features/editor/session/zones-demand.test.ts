// Reducer tests of the zones and demand slices (2d-editor tasks 17.11 and 18.18, scenario-setup-ux
// steps 2 to 6). Driven through `reduce`, like the store does. Fixture-based: the answers are
// scripted values, not server calls.
import { describe, expect, it } from 'vitest';
import type { Effect } from './effects';
import type { EditorState } from './editor-state';
import type { EditorEvent } from './events';
import {
  CORRELATION,
  PROJECT_ID,
  areaLoadedState,
  availabilityFor,
  drive,
  fail,
  ok,
  testEnv,
} from '../testing/fixtures';
import { NO_CONTROLS } from '../testing/fixtures';
import { demandIssues, buildBlock } from '../demand/demand-state';
import { SESSION_ANNOUNCED } from '../setup/SetupPanel';
import { MAX_FAILED_POLL_READS } from './poll';
import { guardsUnsavedWork, hasUnsavedAreaWork } from './unsaved-work';

const square = (x: number, y: number, d = 0.0005): readonly [number, number][] => [
  [x - d, y - d],
  [x + d, y - d],
  [x + d, y + d],
  [x - d, y + d],
];

const POINTER = {
  schemaVersion: '1.0.0',
  projectId: PROJECT_ID,
  areaId: 'area-test0001',
  zoneSetRevisionId: 'zones-0001',
  parentZoneSetRevisionId: null,
  networkRevisionId: 'net-unit-0001',
  manifestS3Key: 'k',
  manifestChecksum: `sha256:${'a'.repeat(64)}`,
  status: 'READY',
  createdBy: '11111111-1111-4111-8111-111111111111',
  createdAt: '2026-10-30T20:00:00Z',
};

function api(effects: readonly Effect[], endpoint: string): Extract<Effect, { kind: 'api' }> {
  const found = effects.find((e) => e.kind === 'api' && e.endpoint === endpoint);
  if (found === undefined || found.kind !== 'api') throw new Error(`no ${endpoint} effect`);
  return found;
}

function setup(): { env: ReturnType<typeof testEnv>; state: EditorState } {
  const env = testEnv();
  return { env, state: areaLoadedState(env) };
}

const twoPlaces = (): readonly EditorEvent[] => [
  { type: 'zoneAdd', name: 'Zona Río', kind: 'INTERNAL', vertices: square(-116.998, 32.5) },
  { type: 'zoneAdd', name: 'Acceso oeste', kind: 'SURROUNDING', vertices: square(-117.01, 32.5) },
];

describe('zones slice', () => {
  it('Area_Mode starts with an empty zone draft and a default demand draft', () => {
    const { state } = setup();
    expect(state.zones.kind).toBe('ready');
    expect(state.demand.kind).toBe('ready');
    if (state.demand.kind !== 'ready') return;
    expect(state.demand.draft.timeProfile).toEqual({
      timeWindow: { startSeconds: 25_200, endSeconds: 28_800 },
      sliceSeconds: 900,
      sliceShares: [0.2, 0.3, 0.3, 0.2],
    });
  });

  it('adds places only with zones.draw', () => {
    const { env, state } = setup();
    const denied = drive(state, { ...env, availability: NO_CONTROLS }, twoPlaces()).state;
    expect(denied.zones.kind === 'ready' && denied.zones.draft.zones.length).toBe(0);
    const allowed = drive(state, env, twoPlaces()).state;
    expect(allowed.zones.kind === 'ready' && allowed.zones.draft.zones.length).toBe(2);
  });

  it('saves with the closed-ring request, one idempotency key, then keeps the pointer', () => {
    const { env, state } = setup();
    const added = drive(state, env, [...twoPlaces()]).state;
    const saved = drive(added, env, [{ type: 'zoneSave' }]);
    const call = api(saved.effects, 'zoneSets.create');
    expect(call.idempotencyKey).toBe('key-1');
    const body = call.body as {
      zones: { features: { geometry: { coordinates: number[][][] } }[] };
      parentZoneSetRevisionId: null;
    };
    const ring = body.zones.features[0]?.geometry.coordinates[0] ?? [];
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    expect(body.parentZoneSetRevisionId).toBeNull();
    const done = drive(saved.state, env, [
      {
        type: 'apiResult',
        tag: 'zoneSetCreate',
        token: saved.state.loadToken,
        result: ok(POINTER, 201),
      },
    ]);
    const z = done.state.zones;
    expect(z.kind === 'ready' && z.activeZoneSetRevisionId).toBe('zones-0001');
    expect(z.kind === 'ready' && z.draft.parentZoneSetRevisionId).toBe('zones-0001');
    expect(done.effects.some((e) => e.kind === 'announce')).toBe(true);
  });

  it('ignores zone edits while a save is in flight and does not save twice', () => {
    const { env, state } = setup();
    const added = drive(state, env, twoPlaces()).state;
    const saving = drive(added, env, [{ type: 'zoneSave' }]);
    const again = drive(saving.state, env, [
      { type: 'zoneSave' },
      { type: 'zoneRename', zoneId: 'x', name: 'y' },
    ]);
    expect(again.effects).toEqual([]);
    expect(again.state).toBe(saving.state);
  });

  it('places a 400 by zone name and keeps the draft; retry reuses the key only when retryable', () => {
    const { env, state } = setup();
    const added = drive(state, env, twoPlaces()).state;
    const saving = drive(added, env, [{ type: 'zoneSave' }]);
    const failed = drive(saving.state, env, [
      {
        type: 'apiResult',
        tag: 'zoneSetCreate',
        token: saving.state.loadToken,
        result: fail(
          'VALIDATION_ERROR',
          {
            fieldErrors: [
              {
                path: '/zones/features/1/properties/gatewayEdgeIds',
                code: 'GATEWAY_EDGE_UNKNOWN',
                message: 'x',
              },
              { path: '/zones/features', code: 'TOO_MANY_ZONES', message: 'x' },
            ],
          },
          400,
        ),
      },
    ]).state;
    const z = failed.zones;
    if (z.kind !== 'ready') throw new Error('zones');
    expect(z.draft.zones).toHaveLength(2);
    expect(z.errors.map((r) => [r.zoneName, r.code])).toEqual([
      ['Acceso oeste', 'GATEWAY_EDGE_UNKNOWN'],
      [null, 'TOO_MANY_ZONES'],
    ]);
    // not retryable: "retry" does nothing
    expect(drive(failed, env, [{ type: 'zoneSaveRetry' }]).effects).toEqual([]);
  });

  it('retries a retryable failure with the same idempotency key', () => {
    const { env, state } = setup();
    const added = drive(state, env, twoPlaces()).state;
    const saving = drive(added, env, [{ type: 'zoneSave' }]);
    const failed = drive(saving.state, env, [
      {
        type: 'apiResult',
        tag: 'zoneSetCreate',
        token: saving.state.loadToken,
        result: {
          ok: false,
          error: {
            envelope: {
              code: 'SERVICE_UNAVAILABLE',
              message: 'x',
              correlationId: CORRELATION,
              retryable: true,
            },
            status: 503,
            source: 'server',
          },
        },
      },
    ]).state;
    const retried = drive(failed, env, [{ type: 'zoneSaveRetry' }]);
    expect(api(retried.effects, 'zoneSets.create').idempotencyKey).toBe('key-1');
  });

  it('drawing needs three corners; finish adds an internal place first, then outside ones', () => {
    const { env, state } = setup();
    const events: EditorEvent[] = [
      { type: 'zoneDrawStart' },
      { type: 'zoneDrawPoint', at: [-117, 32.5] },
      { type: 'zoneDrawPoint', at: [-116.999, 32.5] },
      { type: 'zoneDrawFinish', name: 'A' },
    ];
    const early = drive(state, env, events).state;
    expect(early.zones.kind === 'ready' && early.zones.draft.zones.length).toBe(0);
    const done = drive(early, env, [
      { type: 'zoneDrawPoint', at: [-116.999, 32.501] },
      { type: 'zoneDrawFinish', name: 'A' },
      { type: 'zoneDrawStart' },
      { type: 'zoneDrawPoint', at: [-117.1, 32.5] },
      { type: 'zoneDrawPoint', at: [-117.09, 32.5] },
      { type: 'zoneDrawPoint', at: [-117.09, 32.51] },
      { type: 'zoneDrawFinish', name: 'B' },
    ]).state;
    const z = done.zones;
    expect(z.kind === 'ready' && z.draft.zones.map((q) => q.kind)).toEqual([
      'INTERNAL',
      'SURROUNDING',
    ]);
    expect(z.kind === 'ready' && z.drawing).toBeNull();
  });

  it('guards a closing page while places are unsaved (Area_Mode has no patch set)', () => {
    const { env, state } = setup();
    const out = drive(state, env, twoPlaces());
    expect(out.state.beforeUnloadRegistered).toBe(true);
    expect(out.effects.some((e) => e.kind === 'beforeUnload' && e.register)).toBe(true);
  });
});

describe('demand slice', () => {
  /** Two saved places, the outside one with a linked road. */
  function ready(): {
    env: ReturnType<typeof testEnv>;
    state: EditorState;
    west: string;
    inside: string;
  } {
    const { env, state } = setup();
    let s = drive(state, env, twoPlaces()).state;
    const zones = s.zones.kind === 'ready' ? s.zones.draft.zones : [];
    const inside = zones[0]?.zoneId ?? '';
    const west = zones[1]?.zoneId ?? '';
    s = drive(s, env, [{ type: 'zoneLinkGateway', zoneId: west, edgeId: 'L' }]).state;
    const saving = drive(s, env, [{ type: 'zoneSave' }]);
    s = drive(saving.state, env, [
      { type: 'apiResult', tag: 'zoneSetCreate', token: s.loadToken, result: ok(POINTER, 201) },
    ]).state;
    return { env, state: s, west, inside };
  }

  it('sets one Traffic_Input state per road and drops it with both flags off', () => {
    const { env, state, west } = ready();
    const enter = drive(state, env, [
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: true, sink: false },
    ]).state;
    expect(enter.demand.kind === 'ready' && enter.demand.draft.trafficInputs).toEqual([
      { edgeId: 'L', zoneId: west, direction: 'SOURCE' },
    ]);
    const both = drive(enter, env, [
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: true, sink: true },
    ]).state;
    expect(both.demand.kind === 'ready' && both.demand.draft.trafficInputs).toHaveLength(1);
    const none = drive(both, env, [
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: false, sink: false },
    ]).state;
    expect(none.demand.kind === 'ready' && none.demand.draft.trafficInputs).toHaveLength(0);
  });

  it('drops marks and trips of a place or road that no longer exists (read-time prune)', () => {
    const { env, state, west, inside } = ready();
    const withTrips = drive(state, env, [
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: true, sink: true },
      {
        type: 'demandCells',
        odMatrix: [
          {
            originZoneId: west,
            destinationZoneId: inside,
            vehicleClass: 'passenger',
            vehiclesPerHour: 100,
          },
        ],
        edited: [],
      },
      { type: 'zoneUnlinkGateway', zoneId: west, edgeId: 'L' },
    ]).state;
    expect(demandIssues(withTrips).map((i) => i.code)).toEqual(['ZONE_HAS_NO_SOURCE']);
    const deleted = drive(withTrips, env, [{ type: 'zoneDelete', zoneId: west }]).state;
    expect(demandIssues(deleted)).toEqual([]);
    expect(buildBlock(deleted)).not.toBeNull();
  });

  it('builds: create 202, poll to READY, confirm the revision, then succeeded', () => {
    const { env, state, west, inside } = ready();
    const prepared = drive(state, env, [
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: true, sink: true },
      {
        type: 'demandCells',
        odMatrix: [
          {
            originZoneId: west,
            destinationZoneId: inside,
            vehicleClass: 'passenger',
            vehiclesPerHour: 100,
          },
          {
            originZoneId: inside,
            destinationZoneId: west,
            vehicleClass: 'passenger',
            vehiclesPerHour: 100,
          },
        ],
        edited: [],
      },
    ]).state;
    expect(buildBlock(prepared)).toBeNull();
    const started = drive(prepared, env, [{ type: 'demandBuild' }]);
    const create = api(started.effects, 'demandBuilds.create');
    expect(Object.keys(create.body as object).sort()).toEqual([
      'odMatrix',
      'seed',
      'timeProfile',
      'trafficInputs',
      'zoneSetRevisionId',
    ]);
    expect((create.body as { zoneSetRevisionId: string }).zoneSetRevisionId).toBe('zones-0001');
    const build = (status: string, extra: object = {}): unknown => ({
      schemaVersion: '1.0.0',
      demandBuildId: 'dbuild-0001',
      projectId: PROJECT_ID,
      zoneSetRevisionId: 'zones-0001',
      networkRevisionId: 'net-unit-0001',
      inputsS3Key: 'k',
      status,
      synthetic: true,
      dataLabel: 'SYNTHETIC DEMAND',
      createdBy: '11111111-1111-4111-8111-111111111111',
      correlationId: CORRELATION,
      createdAt: '2026-10-30T20:00:00Z',
      ...extra,
    });
    const token = prepared.loadToken;
    const accepted = drive(started.state, env, [
      { type: 'apiResult', tag: 'demandBuildCreate', token, result: ok(build('PENDING'), 202) },
    ]);
    expect(
      accepted.effects.some((e) => e.kind === 'pollSchedule' && e.tag === 'demandBuildPoll'),
    ).toBe(true);
    // the poll
    const polled = drive(accepted.state, env, [{ type: 'demandBuildPollDue' }]);
    expect(api(polled.effects, 'demandBuilds.get').params).toEqual({
      projectId: PROJECT_ID,
      demandBuildId: 'dbuild-0001',
    });
    const ready1 = drive(polled.state, env, [
      {
        type: 'apiResult',
        tag: 'demandBuildPoll',
        token,
        result: ok(build('READY', { demandRevisionId: 'demand-0001' })),
      },
    ]);
    expect(api(ready1.effects, 'demandRevisions.get').params).toEqual({
      projectId: PROJECT_ID,
      demandRevisionId: 'demand-0001',
    });
    // a READY build is not "built" until its revision reads back
    expect(ready1.state.demand.kind === 'ready' && ready1.state.demand.build.kind).toBe('inFlight');
    const finished = drive(ready1.state, env, [
      {
        type: 'apiResult',
        tag: 'demandRevision',
        token,
        result: ok({
          demandRevisionId: 'demand-0001',
          networkRevisionId: 'net-unit-0001',
          zoneSetRevisionId: 'zones-0001',
          synthetic: true,
          dataLabel: 'SYNTHETIC DEMAND',
          createdAt: '2026-10-30T20:01:00Z',
        }),
      },
    ]).state;
    const d = finished.demand;
    expect(d.kind === 'ready' && d.build.kind).toBe('succeeded');
    expect(d.kind === 'ready' && d.revisions.map((r) => r.demandRevisionId)).toEqual([
      'demand-0001',
    ]);
    expect(d.kind === 'ready' && d.selectedRevisionId).toBe('demand-0001');
  });

  it('shows a FAILED build as failed, never as success, and edits are locked while building', () => {
    const { env, state, west, inside } = ready();
    const prepared = drive(state, env, [
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: true, sink: true },
      {
        type: 'demandCells',
        odMatrix: [
          {
            originZoneId: west,
            destinationZoneId: inside,
            vehicleClass: 'passenger',
            vehiclesPerHour: 10,
          },
        ],
        edited: [],
      },
    ]).state;
    const started = drive(prepared, env, [{ type: 'demandBuild' }]);
    const locked = drive(started.state, env, [{ type: 'demandSeed', seed: 9 }]);
    expect(locked.state).toBe(started.state);
    const failed = drive(started.state, env, [
      {
        type: 'apiResult',
        tag: 'demandBuildCreate',
        token: prepared.loadToken,
        result: ok(
          {
            schemaVersion: '1.0.0',
            demandBuildId: 'dbuild-0002',
            projectId: PROJECT_ID,
            zoneSetRevisionId: 'zones-0001',
            networkRevisionId: 'net-unit-0001',
            inputsS3Key: 'k',
            status: 'FAILED',
            synthetic: true,
            dataLabel: 'SYNTHETIC DEMAND',
            createdBy: '11111111-1111-4111-8111-111111111111',
            correlationId: CORRELATION,
            createdAt: '2026-10-30T20:00:00Z',
            failure: { code: 'DEMAND_TRIP_CAP_EXCEEDED', message: 'x', retryable: false },
          },
          202,
        ),
      },
    ]).state;
    const d = failed.demand;
    expect(d.kind === 'ready' && d.build.kind).toBe('failed');
    expect(d.kind === 'ready' && d.revisions).toEqual([]);
  });

  it('blocks Build until places are saved', () => {
    const { env, state } = setup();
    const added = drive(state, env, twoPlaces()).state;
    expect(buildBlock(added)).toBe('noPlaces');
  });

  it('role without demand.edit cannot change flags, cells or build', () => {
    const { env, state, west } = ready();
    const viewer = { ...env, availability: availabilityFor(false) };
    const out = drive(state, viewer, [
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: true, sink: true },
      { type: 'demandSeed', seed: 3 },
      { type: 'demandBuild' },
    ]);
    expect(out.state).toBe(state);
    expect(out.effects).toEqual([]);
  });
});

// --- PR #162 review fixes: request lifecycle of the demand build (findings 1, 2, 7, 8, 14) ---

const BUILD_RECORD = (status: string, extra: object = {}): unknown => ({
  schemaVersion: '1.0.0',
  demandBuildId: 'dbuild-0001',
  projectId: PROJECT_ID,
  zoneSetRevisionId: 'zones-0001',
  networkRevisionId: 'net-unit-0001',
  inputsS3Key: 'k',
  status,
  synthetic: true,
  dataLabel: 'SYNTHETIC DEMAND',
  createdBy: '11111111-1111-4111-8111-111111111111',
  correlationId: CORRELATION,
  createdAt: '2026-10-30T20:00:00Z',
  ...extra,
});

const retryable503 = {
  ok: false as const,
  error: {
    envelope: {
      code: 'SERVICE_UNAVAILABLE' as const,
      message: 'x',
      correlationId: CORRELATION,
      retryable: true,
    },
    status: 503,
    source: 'server' as const,
  },
};

describe('demand build lifecycle (review of PR #162)', () => {
  /** Saved places, one marked road, one trip cell: ready to build. */
  function buildable(): { env: ReturnType<typeof testEnv>; state: EditorState } {
    const env = testEnv();
    let s = areaLoadedState(env);
    s = drive(s, env, twoPlaces()).state;
    const zones = s.zones.kind === 'ready' ? s.zones.draft.zones : [];
    const inside = zones[0]?.zoneId ?? '';
    const west = zones[1]?.zoneId ?? '';
    s = drive(s, env, [{ type: 'zoneLinkGateway', zoneId: west, edgeId: 'L' }]).state;
    s = drive(s, env, [{ type: 'zoneSave' }]).state;
    s = drive(s, env, [
      { type: 'apiResult', tag: 'zoneSetCreate', token: s.loadToken, result: ok(POINTER, 201) },
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: west, source: true, sink: true },
      {
        type: 'demandCells',
        odMatrix: [
          {
            originZoneId: west,
            destinationZoneId: inside,
            vehicleClass: 'passenger',
            vehiclesPerHour: 100,
          },
        ],
        edited: [],
      },
    ]).state;
    expect(buildBlock(s)).toBeNull();
    return { env, state: s };
  }

  /** A build the server accepted (PENDING), with one status read out. */
  function polling(): { env: ReturnType<typeof testEnv>; state: EditorState } {
    const { env, state } = buildable();
    const s = drive(state, env, [
      { type: 'demandBuild' },
      {
        type: 'apiResult',
        tag: 'demandBuildCreate',
        token: state.loadToken,
        result: ok(BUILD_RECORD('PENDING'), 202),
      },
      { type: 'demandBuildPollDue' },
    ]).state;
    return { env, state: s };
  }

  const pollResult = (state: EditorState, result: unknown): EditorEvent => ({
    type: 'apiResult',
    tag: 'demandBuildPoll',
    token: state.loadToken,
    result: result as never,
  });

  it.each([
    ['404 NOT_FOUND', fail('NOT_FOUND', {}, 404)],
    ['403 FORBIDDEN', fail('FORBIDDEN', {}, 403)],
    ['400 VALIDATION_ERROR', fail('VALIDATION_ERROR', {}, 400)],
  ])(
    'a non-retryable status read (%s) stops the poll, shows the error and unlocks editing',
    (_name, result) => {
      const { env, state } = polling();
      const out = drive(state, env, [pollResult(state, result)]);
      expect(out.effects).toContainEqual({ kind: 'pollStop', tag: 'demandBuildPoll' });
      expect(out.effects.some((e) => e.kind === 'pollSchedule')).toBe(false);
      const d = out.state.demand;
      if (d.kind !== 'ready' || d.build.kind !== 'failed') throw new Error('not failed');
      expect(d.build.error.envelope.correlationId).toBe(CORRELATION);
      // Editing is open again and a new build is possible, under a new key.
      expect(buildBlock(out.state)).toBeNull();
      const again = drive(out.state, env, [{ type: 'demandBuild' }]);
      expect(api(again.effects, 'demandBuilds.create').idempotencyKey).not.toBe('key-1');
      const edited = drive(out.state, env, [{ type: 'demandSeed', seed: 7 }]).state;
      expect(edited.demand.kind === 'ready' && edited.demand.draft.seed).toBe(7);
      // The Setup view shows it as failed through the Error_Presenter, never as building.
      expect(out.state.demand.kind === 'ready' && out.state.demand.build.kind === 'failed').toBe(
        true,
      );
    },
  );

  it('retryable status reads keep polling with the error visible, bounded by MAX_FAILED_POLL_READS', () => {
    const start = polling();
    const env = start.env;
    let state = start.state;
    for (let i = 1; i < MAX_FAILED_POLL_READS; i += 1) {
      const out = drive(state, env, [pollResult(state, retryable503)]);
      const d = out.state.demand;
      if (d.kind !== 'ready' || d.build.kind !== 'inFlight') throw new Error(`read ${String(i)}`);
      expect(d.build.readError?.envelope.code).toBe('SERVICE_UNAVAILABLE');
      expect(d.build.failedReads).toBe(i);
      expect(out.effects.some((e) => e.kind === 'pollSchedule')).toBe(true);
      state = drive(out.state, env, [{ type: 'demandBuildPollDue' }]).state;
    }
    const last = drive(state, env, [pollResult(state, retryable503)]);
    expect(last.effects).toContainEqual({ kind: 'pollStop', tag: 'demandBuildPoll' });
    const d = last.state.demand;
    if (d.kind !== 'ready' || d.build.kind !== 'failed') throw new Error('not failed');
    // "Try again" reads the same build again: no new create request, no new key.
    const resumed = drive(last.state, env, [{ type: 'demandBuildRetry' }]);
    expect(
      resumed.effects.some((e) => e.kind === 'api' && e.endpoint === 'demandBuilds.create'),
    ).toBe(false);
    expect(api(resumed.effects, 'demandBuilds.get').params['demandBuildId']).toBe('dbuild-0001');
  });

  it('a good read after a failed one clears the shown read error', () => {
    const { env, state } = polling();
    const failedOnce = drive(state, env, [pollResult(state, retryable503)]).state;
    const good = drive(failedOnce, env, [
      { type: 'demandBuildPollDue' },
      pollResult(failedOnce, ok(BUILD_RECORD('BUILDING'))),
    ]).state;
    const d = good.demand;
    expect(d.kind === 'ready' && d.build.kind === 'inFlight' && d.build.readError).toBeNull();
    expect(d.kind === 'ready' && d.build.kind === 'inFlight' && d.build.failedReads).toBe(0);
  });

  it('READY without demandRevisionId is a failure, not a build that polls forever', () => {
    const { env, state } = polling();
    const out = drive(state, env, [pollResult(state, ok(BUILD_RECORD('READY')))]);
    expect(out.effects).toContainEqual({ kind: 'pollStop', tag: 'demandBuildPoll' });
    expect(out.effects.some((e) => e.kind === 'pollSchedule')).toBe(false);
    expect(out.effects.some((e) => e.kind === 'api')).toBe(false);
    const d = out.state.demand;
    expect(d.kind === 'ready' && d.build.kind).toBe('failed');
    expect(d.kind === 'ready' && d.revisions).toEqual([]);
  });

  it('an edit after a retryable create failure drops the attempt: no retry with the old key', () => {
    const { env, state } = buildable();
    const started = drive(state, env, [{ type: 'demandBuild' }]);
    const key = api(started.effects, 'demandBuilds.create').idempotencyKey;
    const failed = drive(started.state, env, [
      { type: 'apiResult', tag: 'demandBuildCreate', token: state.loadToken, result: retryable503 },
    ]).state;
    // Without an edit, "Try again" reuses the key and the same body.
    const same = drive(failed, env, [{ type: 'demandBuildRetry' }]);
    const resent = api(same.effects, 'demandBuilds.create');
    expect(resent.idempotencyKey).toBe(key);
    expect(resent.body).toEqual(api(started.effects, 'demandBuilds.create').body);
    // Each kind of edit resets `failed` to `idle`; "Try again" then sends nothing.
    const edits: readonly EditorEvent[] = [
      { type: 'demandSeed', seed: 42 },
      {
        type: 'demandTimeProfile',
        timeProfile: {
          timeWindow: { startSeconds: 25_200, endSeconds: 32_400 },
          sliceSeconds: 3600,
          sliceShares: [0.5, 0.5],
        },
      },
      { type: 'demandCells', odMatrix: [], edited: [] },
      { type: 'demandTrafficInput', edgeId: 'L', zoneId: 'x', source: false, sink: false },
    ];
    for (const edit of edits) {
      const after = drive(failed, env, [edit]);
      const d = after.state.demand;
      expect(d.kind === 'ready' && d.build.kind, edit.type).toBe('idle');
      expect(drive(after.state, env, [{ type: 'demandBuildRetry' }]).effects, edit.type).toEqual(
        [],
      );
    }
    // A zone set change (an edited place) drops it too; the next build gets a new key.
    const zoneId = failed.zones.kind === 'ready' ? (failed.zones.draft.zones[0]?.zoneId ?? '') : '';
    const renamed = drive(failed, env, [{ type: 'zoneRename', zoneId, name: 'Centro' }]).state;
    expect(renamed.demand.kind === 'ready' && renamed.demand.build.kind).toBe('idle');
    const seeded = drive(failed, env, [{ type: 'demandSeed', seed: 42 }]).state;
    const rebuilt = drive(seeded, env, [{ type: 'demandBuild' }]);
    expect(api(rebuilt.effects, 'demandBuilds.create').idempotencyKey).not.toBe(key);
  });

  it('places are locked while a build is in flight (R7.3); selecting a place still works', () => {
    const { env, state } = polling();
    const z = state.zones;
    if (z.kind !== 'ready') throw new Error('zones');
    const zoneId = z.draft.zones[0]?.zoneId ?? '';
    const blocked: readonly EditorEvent[] = [
      { type: 'zoneRename', zoneId, name: 'Otro' },
      { type: 'zoneDelete', zoneId },
      { type: 'zoneAdd', name: 'N', kind: 'SURROUNDING', vertices: square(-117.02, 32.5) },
      { type: 'zoneDrawStart' },
      { type: 'zoneSave' },
    ];
    for (const event of blocked) {
      const out = drive(state, env, [event]);
      expect(out.state, event.type).toBe(state);
      expect(out.effects, event.type).toEqual([]);
    }
    const selected = drive(state, env, [{ type: 'zoneSelect', zoneId }]).state;
    expect(selected.zones.kind === 'ready' && selected.zones.selectedZoneId).toBe(zoneId);
  });

  it('build ready is announced once, by the session (the panel skips "Build: done")', () => {
    const { env, state } = polling();
    const ready = drive(state, env, [
      pollResult(state, ok(BUILD_RECORD('READY', { demandRevisionId: 'demand-0001' }))),
    ]).state;
    const done = drive(ready, env, [
      {
        type: 'apiResult',
        tag: 'demandRevision',
        token: ready.loadToken,
        result: ok({
          demandRevisionId: 'demand-0001',
          networkRevisionId: 'net-unit-0001',
          zoneSetRevisionId: 'zones-0001',
          synthetic: true,
          dataLabel: 'SYNTHETIC DEMAND',
          createdAt: '2026-10-30T20:01:00Z',
        }),
      },
    ]);
    expect(done.effects.filter((e) => e.kind === 'announce')).toEqual([
      { kind: 'announce', key: 'editor.setup.build.announce.ready' },
    ]);
    expect(SESSION_ANNOUNCED.has('build:done')).toBe(true);
    expect(SESSION_ANNOUNCED.has('places:done')).toBe(true);
  });
});

describe('Area_Mode unsaved-work guard (review of PR #162, finding 8)', () => {
  it('an unsaved zone draft, an OD draft and built revisions are guarded; an empty session is not', () => {
    const { env, state } = setup();
    expect(guardsUnsavedWork(state)).toBe(false);
    const placed = drive(state, env, twoPlaces());
    expect(hasUnsavedAreaWork(placed.state)).toBe(true);
    expect(guardsUnsavedWork(placed.state)).toBe(true);
    expect(placed.state.beforeUnloadRegistered).toBe(true);
    // Saved places alone are not lost on leaving (they are on the server)...
    const saved = drive(placed.state, env, [{ type: 'zoneSave' }]).state;
    const afterSave = drive(saved, env, [
      { type: 'apiResult', tag: 'zoneSetCreate', token: saved.loadToken, result: ok(POINTER, 201) },
    ]);
    expect(guardsUnsavedWork(afterSave.state)).toBe(false);
    expect(afterSave.effects).toContainEqual({ kind: 'beforeUnload', register: false });
    // ...but a trip draft cannot be read back, so it is guarded.
    const zones = afterSave.state.zones.kind === 'ready' ? afterSave.state.zones.draft.zones : [];
    const withTrips = drive(afterSave.state, env, [
      {
        type: 'demandCells',
        odMatrix: [
          {
            originZoneId: zones[1]?.zoneId ?? '',
            destinationZoneId: zones[0]?.zoneId ?? '',
            vehicleClass: 'passenger',
            vehiclesPerHour: 60,
          },
        ],
        edited: [],
      },
    ]);
    expect(guardsUnsavedWork(withTrips.state)).toBe(true);
    expect(withTrips.effects).toContainEqual({ kind: 'beforeUnload', register: true });
  });

  it('built revisions alone are guarded', () => {
    const { state } = setup();
    if (state.demand.kind !== 'ready') throw new Error('demand');
    const built: EditorState = {
      ...state,
      demand: {
        ...state.demand,
        revisions: [
          {
            demandRevisionId: 'demand-0001',
            createdAt: '2026-10-30T20:01:00Z',
            zoneSetRevisionId: 'zones-0001',
            requestedTrips: 10,
          },
        ],
      },
    };
    expect(hasUnsavedAreaWork(built)).toBe(true);
  });
});
