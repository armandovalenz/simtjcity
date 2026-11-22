// @vitest-environment node
// Requirement 26: the lane, connection and junction-shape sources built from a NetworkGeometry, the
// lane classes, and the selection state over lanes and connections. The document is the real
// producer sample when `/tmp/simtj-netdiag/after/network-geometry.json` exists (geo-agent's
// output, 390 lanes), else the contracts fixture; both parse through `parseContract`.
import { existsSync, readFileSync } from 'node:fs';
import { parseContract, type NetworkGeometry } from '@simtj/contracts';
import { RoadsFeatureCollectionSchema } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';
import { smallContext, smallRoads, must } from '../testing/fixtures';
import { smallGeometry } from '../testing/geometry';
import { desiredFeatureState } from './feature-state';
import { SRC } from './layer-ids';
import {
  connectionSourceData,
  geometryLatitude,
  indexGeometry,
  junctionShapeSourceData,
  laneClassOf,
  laneSourceData,
  mpsToKmh,
} from './network-geometry';

const SAMPLE_DIR = '/tmp/simtj-netdiag/after';
const hasSample = existsSync(`${SAMPLE_DIR}/network-geometry.json`);
const FIXTURE = `${process.cwd()}/../../packages/contracts/fixtures/valid/network-geometry/1.0.0/signalized-junction.json`;

function load(): { geometry: NetworkGeometry; source: string } {
  const path = hasSample ? `${SAMPLE_DIR}/network-geometry.json` : FIXTURE;
  const parsed = parseContract(
    'NetworkGeometry',
    JSON.parse(readFileSync(path, 'utf8')) as unknown,
  );
  if (!parsed.ok) throw new Error('the geometry sample does not parse');
  return { geometry: parsed.value, source: hasSample ? 'producer sample' : 'contracts fixture' };
}

describe('Feature: 2d-editor NetworkGeometry sources (Requirement 26.2)', () => {
  const { geometry, source } = load();
  const roads = hasSample
    ? RoadsFeatureCollectionSchema.parse(
        JSON.parse(readFileSync(`${SAMPLE_DIR}/roads.geojson`, 'utf8')) as unknown,
      )
    : smallRoads();

  it(`${source}: one lane feature per lane, with width, speed in km/h, allow and class`, () => {
    const lanes = laneSourceData(geometry, roads);
    expect(lanes.features).toHaveLength(geometry.counts.lanes);
    expect(lanes.features).toHaveLength(geometry.lanes.length);
    for (const [i, feature] of lanes.features.entries()) {
      const lane = must(geometry.lanes[i]);
      expect(feature.id).toBe(lane.laneId);
      expect(feature.properties['fid']).toBe(lane.laneId);
      expect(feature.properties['widthMeters']).toBe(lane.widthMeters);
      expect(feature.properties['speedKmh']).toBe(mpsToKmh(lane.speedMps));
      expect(feature.properties['allow']).toBe(lane.allow.join(','));
      expect(feature.properties['laneClass']).toBe(laneClassOf(lane.allow));
      expect(feature.geometry.type).toBe('LineString');
    }
  });

  it(`${source}: one feature per connection, tls-marked exactly when tlsId is set`, () => {
    const connections = connectionSourceData(geometry);
    expect(connections.features).toHaveLength(geometry.counts.connections);
    const marked = connections.features.filter((f) => f.properties['tls'] === true).length;
    expect(marked).toBe(geometry.connections.filter((c) => c.tlsId !== null).length);
  });

  it(`${source}: junction polygons only for junctions that have a shape (null shape stays a point)`, () => {
    const shapes = junctionShapeSourceData(geometry);
    expect(shapes.features).toHaveLength(geometry.junctions.filter((j) => j.shape !== null).length);
    for (const feature of shapes.features) expect(feature.geometry.type).toBe('Polygon');
  });

  it('uses the middle of the bounding box as the latitude of the width expression', () => {
    const [, south, , north] = geometry.bboxWgs84;
    expect(geometryLatitude(geometry)).toBe((south + north) / 2);
  });

  it('indexes lanes by edge in lane order and connections by junction', () => {
    const index = indexGeometry(geometry);
    expect(index).toBe(indexGeometry(geometry));
    let lanes = 0;
    for (const list of index.lanesByEdge.values()) {
      lanes += list.length;
      expect(list.map((l) => l.index)).toEqual([...list.map((l) => l.index)].sort((a, b) => a - b));
    }
    expect(lanes).toBe(geometry.counts.lanes);
  });
});

describe('Feature: 2d-editor lane classes (Requirement 26.3)', () => {
  it.each([
    [['passenger', 'bus', 'truck'], 'vehicle'],
    [['bus'], 'bus'],
    [['bus', 'coach'], 'bus'],
    [['bus', 'emergency'], 'bus'],
    [['bus', 'passenger'], 'vehicle'],
    [[], 'closed'],
    [['pedestrian'], 'nonVehicle'],
    [['bicycle', 'pedestrian'], 'nonVehicle'],
    [['tram'], 'nonVehicle'],
  ] as const)('%j is %s', (allow, expected) => {
    expect(laneClassOf(allow)).toBe(expected);
  });
});

describe('Feature: 2d-editor selection over lanes and junctions (Requirement 26.5)', () => {
  const geometry = smallGeometry();
  const index = indexGeometry(geometry);
  const ctx = smallContext(smallRoads());

  it('selecting an edge marks every lane of the edge and of its twin', () => {
    const state = desiredFeatureState(ctx, { kind: 'edge', id: 'E' }, [], index);
    expect(state.get(`${SRC.edges}|E`)?.selected).toBe(true);
    expect(state.get(`${SRC.lanes}|E_0`)?.selected).toBe(true);
    expect(state.get(`${SRC.lanes}|E_1`)?.selected).toBe(true);
    expect(state.get(`${SRC.lanes}|-E_0`)?.selected).toBe(true);
    expect(state.has(`${SRC.lanes}|L_0`)).toBe(false);
  });

  it('selecting a junction marks its polygon and its turn movements', () => {
    const state = desiredFeatureState(ctx, { kind: 'junction', id: 'b' }, [], index);
    expect(state.get(`${SRC.junctions}|b`)?.selected).toBe(true);
    expect(state.get(`${SRC.junctionShapes}|b`)?.selected).toBe(true);
    expect(state.get(`${SRC.connections}|:b_0`)?.selected).toBe(true);
    expect(state.get(`${SRC.connections}|:b_1`)?.selected).toBe(true);
  });

  it('a junction without a polygon marks only its point', () => {
    const state = desiredFeatureState(ctx, { kind: 'junction', id: 'c' }, [], index);
    expect(state.has(`${SRC.junctionShapes}|c`)).toBe(false);
    expect(state.get(`${SRC.junctions}|c`)?.selected).toBe(true);
  });

  it('an issue highlight marks lanes as issue, not selected', () => {
    const state = desiredFeatureState(ctx, null, ['L'], index);
    expect(state.get(`${SRC.lanes}|L_0`)).toMatchObject({ issue: true, selected: false });
  });

  it('without geometry the state is the one of the simplified view', () => {
    const state = desiredFeatureState(ctx, { kind: 'edge', id: 'E' }, [], null);
    expect([...state.keys()].every((k) => k.startsWith(`${SRC.edges}|`))).toBe(true);
  });
});
