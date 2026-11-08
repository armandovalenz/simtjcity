// Task 4.5: unit tests for the Zone_Validator, one example per failure code (Requirements 26.7 to 26.17).
import type { AxisAlignedBox, NetworkIdIndex, Position } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { localFrame } from '../metric.js';
import { buildFeatureIndex } from '../testing/index.js';
import { validateZones, type ZoneFailure } from './zone-validator.js';

// Study area: lon -117.00 to -116.99, lat 32.50 to 32.51. Units are 1e-4 degrees from its south-west corner.
const p = (x: number, y: number): Position => [-117 + x * 1e-4, 32.5 + y * 1e-4];
const studyArea: AxisAlignedBox = {
  type: 'Polygon',
  coordinates: [[p(0, 0), p(100, 0), p(100, 100), p(0, 100), p(0, 0)]],
};
const ring = (...points: Position[]): Position[][] => [[...points, points[0] as Position]];
const BBOX: [number, number, number, number] = [-117.01, 32.49, -116.98, 32.52];

const edges = [
  { edgeId: 'inner', allowsVehicles: true, coordinates: [p(20, 20), p(30, 30)] },
  { edgeId: 'west-gate', allowsVehicles: true, coordinates: [p(-10, 50), p(0, 50)] },
  { edgeId: 'far', allowsVehicles: true, coordinates: [p(-80, 50), p(-70, 50)] },
];
const featureIndex = buildFeatureIndex('net-test', edges, [], BBOX);
const networkIdIndex: NetworkIdIndex = {
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-test',
  edgeIds: edges.map((e) => e.edgeId),
  junctionIds: [],
  signalizedJunctionIds: [],
  transitStopIds: [],
  transitRouteIds: [],
};

type Kind = 'INTERNAL' | 'SURROUNDING';
const zone = (
  zoneId: string,
  name: string,
  kind: Kind,
  coordinates: Position[][],
  gatewayEdgeIds: string[] = [],
) => ({
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates },
  properties: { zoneId, name, kind, gatewayEdgeIds },
});
const internalZone = (coordinates = ring(p(10, 10), p(50, 10), p(50, 50), p(10, 50))) =>
  zone('z-in', 'Centro', 'INTERNAL', coordinates);
const westRing = ring(p(-100, 0), p(0, 0), p(0, 100), p(-100, 100));
const surroundingZone = (
  zoneId = 'z-out',
  name = 'Oeste',
  gatewayEdgeIds: string[] = ['west-gate'],
  coordinates = westRing,
) => zone(zoneId, name, 'SURROUNDING', coordinates, gatewayEdgeIds);

const run = (
  features: unknown[],
  options: Partial<{ index: typeof featureIndex; gatewayToleranceMeters: number }> = {},
) =>
  validateZones({
    zones: { type: 'FeatureCollection', features },
    studyArea,
    networkIdIndex,
    featureIndex: options.index ?? featureIndex,
    ...(options.gatewayToleranceMeters === undefined
      ? {}
      : { gatewayToleranceMeters: options.gatewayToleranceMeters }),
  });

function failuresOf(features: unknown[]): ZoneFailure[] {
  const result = run(features);
  expect(result.ok).toBe(false);
  return result.ok ? [] : result.failures;
}

const at = (index: number) => `/zones/features/${String(index)}`;

describe('validateZones failure codes (Requirements 26.7 to 26.16)', () => {
  it('accepts the baseline zone set', () => {
    expect(run([internalZone(), surroundingZone()]).ok).toBe(true);
  });

  it('26.7 INVALID_POLYGON: a ring with fewer than 4 positions', () => {
    const open = internalZone([[p(10, 10), p(50, 10), p(50, 50)]]);
    expect(failuresOf([open, surroundingZone()])).toEqual([
      { path: at(0), code: 'INVALID_POLYGON' },
    ]);
  });

  it('26.7 INVALID_POLYGON: an unclosed ring', () => {
    const open = internalZone([[p(10, 10), p(50, 10), p(50, 50), p(10, 50)]]);
    expect(failuresOf([surroundingZone(), open])).toEqual([
      { path: at(1), code: 'INVALID_POLYGON' },
    ]);
  });

  it('26.8 SELF_INTERSECTING: a bow-tie ring', () => {
    const bowTie = internalZone([[p(10, 10), p(50, 50), p(50, 10), p(10, 50), p(10, 10)]]);
    expect(failuresOf([bowTie, surroundingZone()])).toContainEqual({
      path: at(0),
      code: 'SELF_INTERSECTING',
    });
  });

  it('26.9 OUTSIDE_SERVICE_REGION: a position west of the service region', () => {
    const outside = surroundingZone(
      'z-out',
      'Oeste',
      ['west-gate'],
      ring(p(-1500, 0), p(0, 0), p(0, 100), p(-1500, 100)),
    );
    expect(failuresOf([internalZone(), outside])).toEqual([
      { path: at(1), code: 'OUTSIDE_SERVICE_REGION' },
    ]);
  });

  it('26.10 INTERNAL_ZONE_OUTSIDE_STUDY_AREA: a vertex east of the box', () => {
    const wide = internalZone(ring(p(10, 10), p(150, 10), p(150, 50), p(10, 50)));
    expect(failuresOf([wide, surroundingZone()])).toEqual([
      { path: at(0), code: 'INTERNAL_ZONE_OUTSIDE_STUDY_AREA' },
    ]);
  });

  it('26.11 SURROUNDING_ZONE_INSIDE_STUDY_AREA: interior overlap with the box', () => {
    const overlap = surroundingZone(
      'z-out',
      'Oeste',
      ['west-gate'],
      ring(p(-50, 0), p(50, 0), p(50, 100), p(-50, 100)),
    );
    expect(failuresOf([internalZone(), overlap])).toEqual([
      { path: at(1), code: 'SURROUNDING_ZONE_INSIDE_STUDY_AREA' },
    ]);
  });

  it('26.12 GATEWAY_EDGE_UNKNOWN carries the edgeId', () => {
    expect(failuresOf([internalZone(), surroundingZone('z-out', 'Oeste', ['ghost'])])).toEqual([
      { path: at(1), code: 'GATEWAY_EDGE_UNKNOWN', edgeId: 'ghost' },
    ]);
  });

  it('26.13 GATEWAY_EDGE_NOT_ON_BOUNDARY carries the edgeId', () => {
    expect(failuresOf([internalZone(), surroundingZone('z-out', 'Oeste', ['far'])])).toEqual([
      { path: at(1), code: 'GATEWAY_EDGE_NOT_ON_BOUNDARY', edgeId: 'far' },
    ]);
  });

  it('26.14 DUPLICATE_ZONE_ID is reported on the second occurrence', () => {
    const duplicate = surroundingZone('z-in', 'Oeste');
    expect(failuresOf([internalZone(), duplicate])).toEqual([
      { path: at(1), code: 'DUPLICATE_ZONE_ID' },
    ]);
  });

  it.each([
    ['case', 'CENTRO'],
    ['NFC form', 'Río'],
  ])('26.15 DUPLICATE_ZONE_NAME differing only in %s', (_label, second) => {
    const first = zone(
      'z-in',
      second === 'Río' ? 'R\u00edo' : 'Centro',
      'INTERNAL',
      ring(p(10, 10), p(50, 10), p(50, 50), p(10, 50)),
    );
    const duplicate = surroundingZone('z-out', second === 'Río' ? 'Ri\u0301o' : second);
    expect(failuresOf([first, duplicate])).toEqual([{ path: at(1), code: 'DUPLICATE_ZONE_NAME' }]);
  });

  it('26.16 TOO_MANY_ZONES is reported at /zones/features', () => {
    const many = Array.from({ length: 41 }, (_, i) =>
      surroundingZone(`z-${String(i)}`, `Zona ${String(i)}`),
    );
    expect(failuresOf(many)).toEqual([{ path: '/zones/features', code: 'TOO_MANY_ZONES' }]);
  });

  it('26.16 ZONE_HAS_NO_EDGES: an Internal_Zone that contains no edge', () => {
    const empty = internalZone(ring(p(60, 60), p(90, 60), p(90, 90), p(60, 90)));
    expect(failuresOf([empty, surroundingZone()])).toEqual([
      { path: at(0), code: 'ZONE_HAS_NO_EDGES' },
    ]);
  });

  it('26.16 ZONE_HAS_NO_EDGES: a Surrounding_Zone without gateway edges', () => {
    expect(failuresOf([internalZone(), surroundingZone('z-out', 'Oeste', [])])).toEqual([
      { path: at(1), code: 'ZONE_HAS_NO_EDGES' },
    ]);
  });
});

describe('validateZones ordering and boundaries (Requirement 26.17)', () => {
  it('reports defects of two zones sorted by path, not by criterion order', () => {
    const noEdges = internalZone(ring(p(60, 60), p(90, 60), p(90, 90), p(60, 90))); // criterion 16
    const open = surroundingZone(
      'z-out',
      'Oeste',
      ['west-gate'],
      [[p(-100, 0), p(0, 0), p(0, 100)]],
    ); // criterion 7
    expect(failuresOf([noEdges, open])).toEqual([
      { path: at(0), code: 'ZONE_HAS_NO_EDGES' },
      { path: at(1), code: 'INVALID_POLYGON' },
    ]);
  });

  it('sorts failures of one zone by code then edgeId', () => {
    const failures = failuresOf([
      internalZone(),
      surroundingZone('z-out', 'Oeste', ['ghost', 'far', 'aaa-unknown']),
    ]);
    expect(failures).toEqual([
      { path: at(1), code: 'GATEWAY_EDGE_NOT_ON_BOUNDARY', edgeId: 'far' },
      { path: at(1), code: 'GATEWAY_EDGE_UNKNOWN', edgeId: 'aaa-unknown' },
      { path: at(1), code: 'GATEWAY_EDGE_UNKNOWN', edgeId: 'ghost' },
    ]);
  });

  it('accepts a gateway edge exactly at the tolerance and rejects it just beyond', () => {
    const edgeLon = -117.0005;
    const gate = {
      edgeId: 'gate',
      allowsVehicles: true,
      coordinates: [
        [edgeLon, 32.5],
        [edgeLon, 32.4995],
      ] as Position[],
    };
    const index = buildFeatureIndex('net-test', [...edges, gate], [], BBOX);
    const extended: NetworkIdIndex = {
      ...networkIdIndex,
      edgeIds: [...networkIdIndex.edgeIds, 'gate'],
    };
    // Distance to the west side's south-west corner, in the validator's local frame at the box centre latitude.
    const exact = Math.abs(edgeLon - -117) * localFrame(32.505).metersPerDegreeLon;
    const features = [internalZone(), surroundingZone('z-out', 'Oeste', ['gate'])];
    const validate = (tolerance: number) =>
      validateZones({
        zones: { type: 'FeatureCollection', features },
        studyArea,
        networkIdIndex: extended,
        featureIndex: index,
        gatewayToleranceMeters: tolerance,
      });
    expect(validate(exact).ok).toBe(true);
    expect(validate(exact * (1 - 1e-9))).toEqual({
      ok: false,
      failures: [{ path: at(1), code: 'GATEWAY_EDGE_NOT_ON_BOUNDARY', edgeId: 'gate' }],
    });
  });

  it('accepts a Surrounding_Zone that touches the box along a side', () => {
    // Shares the whole west side (x = 0, y 0 to 100) with the box and touches no interior.
    const touching = surroundingZone(
      'z-out',
      'Oeste',
      ['west-gate'],
      ring(p(-100, 0), p(0, 0), p(0, 100), p(-100, 100)),
    );
    expect(run([internalZone(), touching]).ok).toBe(true);
  });
});
