// Test fixtures for the editor: a small hand-written network (twin pair E / -E between a and b, a
// lone edge L from b to c, a signal with two 20-second phases at b, two stops, one base route),
// plus scenario, version and study area records around it. Test use only.
import { CURRENT_SCHEMA_VERSION, type ContractOf, type PatchSet } from '@simtj/contracts';
import type { FeatureIndex, RoadsFeatureCollection } from '@simtj/geospatial';
import { buildNetworkContext, type NetworkContext } from '@simtj/scenario-engine';
import { indexOf } from '@simtj/scenario-engine/testing';
import type { ControlAvailability } from '../session/control-permissions';
import { deriveControlAvailability, NO_CONTROLS } from '../session/control-permissions';
import type { AreaContext, Scenario, ScenarioVersion, StudyArea } from '../session/editor-state';
import { initialEditorState, type EditorState } from '../session/editor-state';
import { reduce, type ReducerEnv, type Reduced } from '../session/reduce';
import type { Effect } from '../session/effects';
import type { EditorEvent } from '../session/events';
import { parseEditorRoute } from '../session/route-params';

export const PROJECT_ID = 'prj-test0001';
export const SCENARIO_ID = 'scn-test0001';
export const AREA_ID = 'area-test0001';
export const NET_ID = 'net-unit-0001';
export const DEMAND_ID = 'demand-test0001';
export const USER_SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
export const CORRELATION = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';

type Feature = RoadsFeatureCollection['features'][number];
const point = (n: number): [number, number] => [-117 + n * 0.001, 32.5];

const junction = (id: string, n: number, phases?: number[]): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: point(n) },
  properties:
    phases === undefined
      ? { kind: 'junction', signalized: false }
      : {
          kind: 'junction',
          signalized: true,
          signalPhases: phases.map((d, i) => ({
            phaseId: `phase-${String(i)}`,
            durationSeconds: d,
          })),
        },
});

const edge = (
  id: string,
  from: string,
  to: string,
  a: number,
  b: number,
  extra: { inStudyArea?: boolean; name?: string } = {},
): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'LineString', coordinates: [point(a), point(b)] },
  properties: {
    kind: 'edge',
    fromJunctionId: from,
    toJunctionId: to,
    laneCount: 1,
    allowsVehicles: true,
    allowsBus: true,
    inStudyArea: extra.inStudyArea ?? true,
    speedMps: 8,
    ...(extra.name === undefined ? {} : { name: extra.name }),
  },
});

const stop = (id: string, edgeId: string, n: number): Feature => ({
  type: 'Feature',
  id,
  geometry: { type: 'Point', coordinates: point(n) },
  properties: { kind: 'stop', edgeId },
});

export function smallRoads(): RoadsFeatureCollection {
  return {
    type: 'FeatureCollection',
    schemaVersion: '1.0.0',
    networkRevisionId: NET_ID,
    transitRoutes: [{ routeId: 'osm-route-1', stopIds: ['stop-a', 'stop-b'], headwayMinutes: 10 }],
    features: [
      junction('a', 0),
      junction('b', 1, [20, 20]),
      junction('c', 2),
      junction('d', 3),
      edge('E', 'a', 'b', 0, 1, { name: 'Avenida Revolución' }),
      edge('-E', 'b', 'a', 1, 0),
      edge('L', 'b', 'c', 1, 2, { name: 'Calle Segunda' }),
      edge('F', 'c', 'd', 2, 3, { inStudyArea: false }),
      stop('stop-a', 'E', 0),
      stop('stop-b', 'L', 2),
    ],
  };
}

export function smallContext(roads: RoadsFeatureCollection = smallRoads()): NetworkContext {
  const built = buildNetworkContext(indexOf(roads), roads);
  if (!built.ok) throw new Error('fixture context');
  return built.context;
}

/**
 * A real, schema-valid Feature_Index of the small network: every cell lists every edge and
 * junction, which is a superset of what a builder would put there, so lookups still resolve by
 * distance.
 */
export function smallFeatureIndex(roads: RoadsFeatureCollection = smallRoads()): FeatureIndex {
  const edges = roads.features.flatMap((f) =>
    f.properties.kind === 'edge' && f.geometry.type === 'LineString'
      ? [
          {
            edgeId: f.id,
            allowsVehicles: f.properties.allowsVehicles,
            bbox: [
              Math.min(...f.geometry.coordinates.map((p) => p[0])),
              Math.min(...f.geometry.coordinates.map((p) => p[1])),
              Math.max(...f.geometry.coordinates.map((p) => p[0])),
              Math.max(...f.geometry.coordinates.map((p) => p[1])),
            ] as [number, number, number, number],
            coordinates: f.geometry.coordinates.map((p) => [p[0], p[1]] as [number, number]),
          },
        ]
      : [],
  );
  const junctions = roads.features.flatMap((f) =>
    f.properties.kind === 'junction' && f.geometry.type === 'Point'
      ? [
          {
            junctionId: f.id,
            position: [f.geometry.coordinates[0], f.geometry.coordinates[1]] as [number, number],
          },
        ]
      : [],
  );
  const cols = 8;
  const rows = 3;
  const cells = [];
  for (let col = 0; col < cols; col += 1) {
    for (let row = 0; row < rows; row += 1) {
      cells.push({
        col,
        row,
        edges: edges.map((_, i) => i),
        junctions: junctions.map((_, i) => i),
      });
    }
  }
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.FeatureIndex,
    networkRevisionId: roads.networkRevisionId,
    bboxWgs84: [-117.0005, 32.4995, -116.9965, 32.5005],
    grid: {
      originLon: -117.0005,
      originLat: 32.4995,
      cellLonDeg: 0.000533,
      cellLatDeg: 0.000452,
      cols,
      rows,
      cellSizeMeters: 50,
    },
    edges,
    junctions,
    cells,
  };
}

export const FEATURE_INDEX_STUB: FeatureIndex = smallFeatureIndex();

export function emptyPatchSet(networkRevisionId = NET_ID): PatchSet {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
    baseNetworkRevisionId: networkRevisionId,
    operations: [],
  };
}

export function studyArea(over: Partial<StudyArea> = {}): StudyArea {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.StudyArea,
    areaId: AREA_ID,
    projectId: PROJECT_ID,
    name: 'Zona Río',
    boundary: {
      type: 'Polygon',
      coordinates: [
        [
          [-117.001, 32.499],
          [-116.996, 32.499],
          [-116.996, 32.501],
          [-117.001, 32.501],
          [-117.001, 32.499],
        ],
      ],
    },
    bboxWgs84: [-117.001, 32.499, -116.996, 32.501],
    status: 'READY',
    networkRevisionId: NET_ID,
    createdAt: '2026-10-30T20:00:00Z',
    ...over,
  } as unknown as StudyArea;
}

export function scenario(headVersionId = 'v000001', net = NET_ID): Scenario {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.Scenario,
    scenarioId: SCENARIO_ID,
    projectId: PROJECT_ID,
    areaId: AREA_ID,
    networkRevisionId: net,
    name: 'Base',
    headVersionId,
    createdBy: USER_SUB,
    createdAt: '2026-10-30T20:00:00Z',
  };
}

export function scenarioVersion(
  versionId = 'v000001',
  operationCount = 0,
  net = NET_ID,
): ScenarioVersion {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.ScenarioVersion,
    versionId,
    scenarioId: SCENARIO_ID,
    projectId: PROJECT_ID,
    parentVersionId: versionId === 'v000001' ? null : 'v000001',
    networkRevisionId: net,
    demandRevisionId: DEMAND_ID,
    interventionsS3Key: `projects/${PROJECT_ID}/scenarios/${SCENARIO_ID}/versions/${versionId}/interventions.json`,
    interventionsChecksum: `sha256:${'a'.repeat(64)}`,
    operationCount,
    createdBy: { kind: 'USER', userId: USER_SUB },
    createdAt: '2026-10-30T20:00:00Z',
    status: 'READY',
  };
}

export function areaContext(roads = smallRoads()): AreaContext {
  const context = smallContext(roads);
  return {
    area: studyArea(),
    roads,
    index: indexOf(roads),
    featureIndex: FEATURE_INDEX_STUB,
    context,
  };
}

// --- Reducer driving ---------------------------------------------------------------------------

export function availabilityFor(editing: boolean, runCreate = true): ControlAvailability {
  return deriveControlAvailability((p) => (p === 'run.create' ? runCreate : editing));
}

export interface TestEnv extends ReducerEnv {
  keys: string[];
}

export function testEnv(over: Partial<ReducerEnv> = {}): TestEnv {
  let key = 0;
  let op = 0;
  let correlation = 0;
  const keys: string[] = [];
  return {
    keys,
    newAttemptKey: () => {
      key += 1;
      const value = `key-${String(key)}`;
      keys.push(value);
      return value;
    },
    nextOpId: () => {
      op += 1;
      return `op-${String(op)}`;
    },
    random: () => 0.5,
    now: () => 1_000,
    newCorrelationId: () => {
      correlation += 1;
      return `${CORRELATION.slice(0, -2)}${String(10 + correlation)}`;
    },
    availability: availabilityFor(true),
    ...over,
  };
}

export interface Driven {
  state: EditorState;
  effects: Effect[];
}

/** Applies events in order and collects every effect, like the store does. */
export function drive(state: EditorState, env: ReducerEnv, events: readonly EditorEvent[]): Driven {
  let current = state;
  const effects: Effect[] = [];
  for (const event of events) {
    const out: Reduced = reduce(current, event, env);
    current = out.state;
    effects.push(...out.effects);
  }
  return { state: current, effects };
}

export function ok<T>(
  data: T,
  status = 200,
): { ok: true; status: number; data: T; correlationId: string } {
  return { ok: true, status, data, correlationId: CORRELATION };
}

export function fail(
  code: string,
  extra: Record<string, unknown> = {},
  status = 409,
): { ok: false; error: { envelope: never; status: number; source: 'server' } } {
  return {
    ok: false,
    error: {
      envelope: {
        code,
        message: 'x',
        correlationId: CORRELATION,
        retryable: false,
        ...extra,
      } as never,
      status,
      source: 'server',
    },
  };
}

/** A state that finished loading `version` with `patchSet` on the small network. */
export function loadedState(
  env: ReducerEnv,
  options: {
    patchSet?: PatchSet;
    head?: string;
    versionId?: string;
    roads?: RoadsFeatureCollection;
  } = {},
): EditorState {
  const route = parseEditorRoute(`scenarioId=${SCENARIO_ID}`);
  let { state } = drive(initialEditorState(PROJECT_ID, route), env, [
    { type: 'loadRequested', route, projectId: PROJECT_ID },
  ]);
  const token = state.loadToken;
  const roads = options.roads ?? smallRoads();
  const net = roads.networkRevisionId;
  const versionId = options.versionId ?? options.head ?? 'v000001';
  const patchSet = options.patchSet ?? emptyPatchSet(net);
  const results = drive(state, env, [
    {
      type: 'apiResult',
      tag: 'scenario',
      token,
      result: ok(scenario(options.head ?? versionId, net)),
    },
    { type: 'apiResult', tag: 'version', token, result: ok(scenarioVersion(versionId, 0, net)) },
    { type: 'apiResult', tag: 'area', token, result: ok(studyArea({ networkRevisionId: net })) },
    { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
    {
      type: 'artifactResult',
      role: 'networkIdIndex',
      token,
      outcome: { ok: true, value: indexOf(roads) },
    },
    {
      type: 'artifactResult',
      role: 'featureIndex',
      token,
      outcome: { ok: true, value: { ...FEATURE_INDEX_STUB, networkRevisionId: net } },
    },
    {
      type: 'artifactResult',
      role: 'interventions',
      token,
      outcome: { ok: true, value: patchSet },
    },
  ]);
  state = results.state;
  return state;
}

export type { ContractOf };
export { NO_CONTROLS };

/** Test helper: the value, or a thrown error naming what was missing. Replaces `x!` in tests. */
export function must<T>(value: T | null | undefined, what = 'value'): T {
  if (value === null || value === undefined) throw new Error(`expected ${what}`);
  return value;
}

/** A state that finished loading a READY study area in Area_Mode (no scenario, no patch set). */
export function areaLoadedState(
  env: ReducerEnv,
  roads: RoadsFeatureCollection = smallRoads(),
): EditorState {
  const route = parseEditorRoute(`areaId=${AREA_ID}`);
  const started = drive(initialEditorState(PROJECT_ID, route), env, [
    { type: 'loadRequested', route, projectId: PROJECT_ID },
  ]);
  const token = started.state.loadToken;
  const net = roads.networkRevisionId;
  return drive(started.state, env, [
    { type: 'apiResult', tag: 'area', token, result: ok(studyArea({ networkRevisionId: net })) },
    { type: 'artifactResult', role: 'roads', token, outcome: { ok: true, value: roads } },
    {
      type: 'artifactResult',
      role: 'networkIdIndex',
      token,
      outcome: { ok: true, value: indexOf(roads) },
    },
    {
      type: 'artifactResult',
      role: 'featureIndex',
      token,
      outcome: { ok: true, value: { ...FEATURE_INDEX_STUB, networkRevisionId: net } },
    },
  ]).state;
}
