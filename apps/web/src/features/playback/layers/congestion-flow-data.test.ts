// Ribbon buffers: width from lanes, inset, direction, class to color, speed to rate.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONGESTION_RAMP,
  DEFAULT_LANE_WIDTH_METERS,
  FLOW_MAX_RATE_MPS,
  FLOW_MIN_RATE_MPS,
  hexToRgb01,
  levelForValue,
  RIBBON_INSET_METERS,
} from '@simtj/playback';
import { parseRoads } from '../session/roads';
import { buildFlowBuffers } from './congestion-flow-data';
import type { EdgeMetrics } from './congestion-layer';

const LAT = 32.53;
const M_PER_DEG_LON = 111_320 * Math.cos((LAT * Math.PI) / 180);
// A due-east edge of 100 m starting at -117.0, 32.53 (the longitude step is metres / metres-per-degree).
const east = (lanes: number | undefined, extra: Record<string, unknown> = {}, id = 'e1') => ({
  id,
  type: 'Feature',
  properties: { kind: 'edge', ...(lanes === undefined ? {} : { laneCount: lanes }), ...extra },
  geometry: {
    type: 'LineString',
    coordinates: [
      [-117.0, LAT],
      [-117.0 + 100 / M_PER_DEG_LON, LAT],
    ],
  },
});
const roadsOf = (...features: unknown[]) => {
  const roads = parseRoads({ features });
  if (roads === null) throw new Error('roads did not parse');
  return roads;
};
const metricsOf = (
  items: Array<{ edgeId: string; meanSpeedMps: number; occupancyPercent: number }>,
): EdgeMetrics => ({
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-x',
  items: items.map((i) => ({ ...i, meanWaitingTimeSeconds: 0 })),
});
/** Northings (metres) of the vertices: the lateral extent of a due-east ribbon. */
const lateralMeters = (b: ReturnType<typeof buildFlowBuffers>): number[] =>
  Array.from(
    { length: b.vertexCount },
    (_, i) => ((b.lngLat[2 * i + 1] as number) - LAT) * 111_320,
  );

describe('ribbon width from lanes', () => {
  it.each([1, 2, 4])('draws %i lane strips, each inset from its lane', (lanes) => {
    const b = buildFlowBuffers(roadsOf(east(lanes)), metricsOf([]));
    expect(b.ribbonCount).toBe(lanes);
    const ys = lateralMeters(b);
    const total = lanes * DEFAULT_LANE_WIDTH_METERS - 2 * RIBBON_INSET_METERS;
    // Outermost strips stop one inset short of the road edge on both sides.
    expect(Math.max(...ys)).toBeCloseTo(total / 2, 1);
    expect(Math.min(...ys)).toBeCloseTo(-total / 2, 1);
    expect(total).toBeLessThan(lanes * DEFAULT_LANE_WIDTH_METERS);
  });
  it('uses one lane when the roads artifact has no lane count', () => {
    expect(buildFlowBuffers(roadsOf(east(undefined)), metricsOf([])).ribbonCount).toBe(1);
  });
});

describe('direction of travel', () => {
  it('has u increasing along the digitised direction of the edge', () => {
    const b = buildFlowBuffers(roadsOf(east(1)), metricsOf([]));
    let tip = 0;
    let tail = 0;
    for (let i = 0; i < b.vertexCount; i += 1) {
      if ((b.lngLat[2 * i] as number) > (b.lngLat[2 * tip] as number)) tip = i;
      if ((b.lngLat[2 * i] as number) < (b.lngLat[2 * tail] as number)) tail = i;
    }
    expect(b.uv[2 * tip] as number).toBeGreaterThan(b.uv[2 * tail] as number);
  });
});

describe('selection of edges', () => {
  it('skips an edge no car may use unless the run measured it', () => {
    const roads = roadsOf(
      east(1, { allowsVehicles: false }, 'foot'),
      east(1, { allowsVehicles: false }, 'measured'),
      east(1, { allowsVehicles: true }, 'road'),
    );
    const b = buildFlowBuffers(
      roads,
      metricsOf([{ edgeId: 'measured', meanSpeedMps: 3, occupancyPercent: 1 }]),
    );
    expect(b.edgeCount).toBe(2);
  });
});

describe('class to color and speed to rate', () => {
  it('keeps the legend colors and thresholds exactly', () => {
    const cases: Array<[number, string]> = [
      [0, '#84D89E'],
      [1.99, '#84D89E'],
      [2, '#E8B84A'],
      [9.99, '#E8B84A'],
      [10, '#EE8F45'],
      [24.99, '#EE8F45'],
      [25, '#D94A4F'],
    ];
    for (const [occupancy, hex] of cases) {
      const b = buildFlowBuffers(
        roadsOf(east(1)),
        metricsOf([{ edgeId: 'e1', meanSpeedMps: 5, occupancyPercent: occupancy }]),
      );
      const [r, g, bl] = hexToRgb01(hex);
      expect(
        [b.color[0], b.color[1], b.color[2]].map((x) => Math.round((x as number) * 255)),
      ).toEqual([r, g, bl].map((x) => Math.round(x * 255)));
    }
  });
  it('Property: every ribbon of an edge carries the ramp color of its occupancy and a clamped, monotone rate', () => {
    const occupancy = fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true });
    const speed = fc.double({ min: 0, max: 40, noNaN: true, noDefaultInfinity: true });
    fc.assert(
      fc.property(occupancy, speed, speed, (occ, sa, sb) => {
        const run = (s: number) =>
          buildFlowBuffers(
            roadsOf(east(1)),
            metricsOf([{ edgeId: 'e1', meanSpeedMps: s, occupancyPercent: occ }]),
          );
        const [slow, fast] = sa <= sb ? [run(sa), run(sb)] : [run(sb), run(sa)];
        const level = levelForValue(DEFAULT_CONGESTION_RAMP, occ) as number;
        const [r] = hexToRgb01(DEFAULT_CONGESTION_RAMP.levels[level]?.color ?? '#000000');
        expect(slow.color[0]).toBeCloseTo(r, 6);
        for (let i = 0; i < slow.vertexCount; i += 1) {
          const rate = slow.flow[4 * i] as number;
          expect(rate).toBeGreaterThanOrEqual(FLOW_MIN_RATE_MPS);
          expect(rate).toBeLessThanOrEqual(FLOW_MAX_RATE_MPS);
        }
        expect(slow.flow[0] as number).toBeLessThanOrEqual(fast.flow[0] as number);
      }),
    );
  });
  it('gives fast sparse streaks when free-flowing and slow dense bands when congested', () => {
    const roads = roadsOf(east(1, {}, 'free'), east(1, {}, 'jam'));
    const b = buildFlowBuffers(
      roads,
      metricsOf([
        { edgeId: 'free', meanSpeedMps: 13, occupancyPercent: 0.5 },
        { edgeId: 'jam', meanSpeedMps: 1.8, occupancyPercent: 30 },
      ]),
    );
    const last = b.vertexCount - 1;
    const free = [...b.flow.slice(0, 4)];
    const jam = [...b.flow.slice(4 * last, 4 * last + 4)];
    expect(free[0]).toBeGreaterThan(jam[0] as number);
    expect(free[1]).toBeGreaterThan(jam[1] as number);
    expect(free[2]).toBe(0);
    expect(jam[2]).toBe(1);
  });
});
