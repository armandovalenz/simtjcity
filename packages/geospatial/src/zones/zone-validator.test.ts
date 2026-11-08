import type { AxisAlignedBox, NetworkIdIndex, Position } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { buildFeatureIndex } from '../testing/index.js';
import { validateZones } from './zone-validator.js';

// Study area: lon -117.00 to -116.99, lat 32.50 to 32.51. Units below are 1e-4 degrees from its south-west corner.
const p = (x: number, y: number): Position => [-117 + x * 1e-4, 32.5 + y * 1e-4];
const studyArea: AxisAlignedBox = {
  type: 'Polygon',
  coordinates: [[p(0, 0), p(100, 0), p(100, 100), p(0, 100), p(0, 0)]],
};
const ring = (...points: Position[]): Position[][] => [[...points, points[0] as Position]];

const featureIndex = buildFeatureIndex(
  'net-test',
  [
    { edgeId: 'inner', allowsVehicles: true, coordinates: [p(20, 20), p(30, 30)] },
    { edgeId: 'west-gate', allowsVehicles: true, coordinates: [p(-10, 50), p(0, 50)] },
    { edgeId: 'far', allowsVehicles: true, coordinates: [p(-80, 50), p(-70, 50)] },
  ],
  [],
  [-117.01, 32.49, -116.98, 32.52],
);
const networkIdIndex: NetworkIdIndex = {
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-test',
  edgeIds: ['inner', 'west-gate', 'far'],
  junctionIds: [],
  signalizedJunctionIds: [],
  transitStopIds: [],
  transitRouteIds: [],
};

const zone = (
  properties: Record<string, unknown>,
  coordinates: Position[][],
  type: string = 'Polygon',
) => ({ type: 'Feature', geometry: { type, coordinates }, properties });
const internal = zone(
  { zoneId: 'z-in', name: 'Centro', kind: 'INTERNAL', gatewayEdgeIds: [] },
  ring(p(10, 10), p(50, 10), p(50, 50), p(10, 50)),
);
const surrounding = zone(
  { zoneId: 'z-out', name: 'Oeste', kind: 'SURROUNDING', gatewayEdgeIds: ['west-gate'] },
  ring(p(-100, 0), p(0, 0), p(0, 100), p(-100, 100)),
);

const run = (features: unknown[], extra: { gatewayToleranceMeters?: number } = {}) =>
  validateZones({
    zones: { type: 'FeatureCollection', features },
    studyArea,
    networkIdIndex,
    featureIndex,
    ...extra,
  });

describe('validateZones (smoke)', () => {
  it('accepts a valid set and derives source and sink edges (26.18)', () => {
    const result = run([internal, surrounding]);
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.zones[0]).toMatchObject({
      sourceEdgeIds: ['inner'],
      sinkEdgeIds: ['inner'],
      gatewayEdgeIds: [],
    });
    expect(result.zones[1]).toMatchObject({
      sourceEdgeIds: ['west-gate'],
      sinkEdgeIds: ['west-gate'],
      gatewayEdgeIds: ['west-gate'],
    });
  });

  it('collects failures of several zones sorted by path, code, edgeId (26.17)', () => {
    const bad = zone(
      { zoneId: 'z-in', name: 'CENTRO', kind: 'SURROUNDING', gatewayEdgeIds: ['ghost', 'far'] },
      ring(p(10, 10), p(50, 10), p(50, 50), p(10, 50)),
    );
    const result = run([internal, bad]);
    expect(result).toEqual({
      ok: false,
      failures: [
        { path: '/zones/features/1', code: 'DUPLICATE_ZONE_ID' },
        { path: '/zones/features/1', code: 'DUPLICATE_ZONE_NAME' },
        { path: '/zones/features/1', code: 'GATEWAY_EDGE_NOT_ON_BOUNDARY', edgeId: 'far' },
        { path: '/zones/features/1', code: 'GATEWAY_EDGE_UNKNOWN', edgeId: 'ghost' },
        { path: '/zones/features/1', code: 'SURROUNDING_ZONE_INSIDE_STUDY_AREA' },
      ],
    });
  });

  it('skips geometric checks after INVALID_POLYGON but still checks identity', () => {
    const open = zone({ zoneId: 'z-in', name: 'Otro', kind: 'INTERNAL', gatewayEdgeIds: [] }, [
      [p(10, 10), p(50, 10), p(50, 50), p(10, 50)],
    ]);
    expect(run([internal, open])).toEqual({
      ok: false,
      failures: [
        { path: '/zones/features/1', code: 'DUPLICATE_ZONE_ID' },
        { path: '/zones/features/1', code: 'INVALID_POLYGON' },
      ],
    });
  });

  it('reports TOO_MANY_ZONES at /zones/features and checks only the first 40', () => {
    const many = Array.from({ length: 41 }, () => internal);
    const result = run(many);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failures).toContainEqual({ path: '/zones/features', code: 'TOO_MANY_ZONES' });
    expect(result.failures.every((f) => f.path !== '/zones/features/40')).toBe(true);
  });
});
