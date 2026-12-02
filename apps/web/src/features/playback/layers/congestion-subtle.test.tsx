// Subtle congestion overlay: default-on state, the legend/map color match, internal junction
// edges, and the opacity and band bounds. The shader itself is covered by the browser tests.
import { act, renderHook } from '@testing-library/react';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONGESTION_RAMP,
  FLOW_BAND_MAX_ALPHA,
  FLOW_FAR_BODY_ALPHA,
  FLOW_DENSE_SPACING_METERS,
  FLOW_SPARSE_SPACING_METERS,
  flowRateForSpeed,
  flowStyleFor,
  hexToRgb01,
  isInternalEdgeId,
  levelForValue,
  relativeLuminance,
} from '@simtj/playback';
import { parseRoads } from '../session/roads';
import { buildFlowBuffers } from './congestion-flow-data';
import { FLOW_FRAGMENT_SHADER, FLOW_VERTEX_SHADER } from './congestion-flow-layer';
import { resolveCongestionOn, useCongestionOn } from './congestion-default';
import type { EdgeMetrics } from './congestion-layer';

const METRICS: EdgeMetrics = {
  schemaVersion: '1.0.0',
  networkRevisionId: 'net-x',
  items: [
    { edgeId: 'e1', meanSpeedMps: 5, occupancyPercent: 12, meanWaitingTimeSeconds: 0 },
    { edgeId: ':J1_0', meanSpeedMps: 5, occupancyPercent: 30, meanWaitingTimeSeconds: 0 },
  ],
};
const LAT = 32.53;
const edge = (id: string) => ({
  id,
  type: 'Feature',
  properties: { kind: 'edge', laneCount: 1 },
  geometry: {
    type: 'LineString',
    coordinates: [
      [-117.0, LAT],
      [-117.0 + 100 / (111_320 * Math.cos((LAT * Math.PI) / 180)), LAT],
    ],
  },
});

describe('default-on congestion overlay', () => {
  it('is on with metrics and off without, by default', () => {
    expect(resolveCongestionOn(null, METRICS)).toBe(true);
    expect(resolveCongestionOn(null, null)).toBe(false);
  });
  it('Property: no metrics is always off; with metrics the explicit choice wins, else on', () => {
    fc.assert(
      fc.property(fc.constantFrom(null, true, false), fc.boolean(), (choice, has) => {
        const on = resolveCongestionOn(choice, has ? METRICS : null);
        expect(on).toBe(has ? (choice ?? true) : false);
      }),
    );
  });
  it('keeps the user turning it off for the session, across metric reloads', () => {
    const { result, rerender } = renderHook(
      ({ m }: { m: EdgeMetrics | null }) => useCongestionOn(m),
      { initialProps: { m: null as EdgeMetrics | null } },
    );
    expect(result.current[0]).toBe(false);
    rerender({ m: METRICS });
    expect(result.current[0]).toBe(true); // the metrics arrived: on without a click
    act(() => {
      result.current[1](false);
    });
    expect(result.current[0]).toBe(false);
    rerender({ m: { ...METRICS } });
    expect(result.current[0]).toBe(false); // still off: the choice persists
    act(() => {
      result.current[1](true);
    });
    expect(result.current[0]).toBe(true);
  });
});

describe('flow look', () => {
  it('draws the legend color exactly, at a body opacity of 0.35 to 0.55 rising with severity', () => {
    const opacities = DEFAULT_CONGESTION_RAMP.levels.map((l) => l.opacity);
    for (const o of opacities) {
      expect(o).toBeGreaterThanOrEqual(0.35);
      expect(o).toBeLessThanOrEqual(0.55);
      expect(o).toBeLessThan(FLOW_FAR_BODY_ALPHA);
    }
    expect([...opacities].sort((a, b) => a - b)).toEqual(opacities);
    const lum = DEFAULT_CONGESTION_RAMP.levels.map((l) => relativeLuminance(l.color));
    for (let i = 0; i + 1 < lum.length; i += 1)
      expect(lum[i]).toBeGreaterThan(lum[i + 1] as number);
    // Map colors and opacities come from the same ramp the legend swatches read.
    DEFAULT_CONGESTION_RAMP.levels.forEach((l) => {
      const b = buildFlowBuffers(
        parseRoads({ features: [edge('e1')] }) as NonNullable<ReturnType<typeof parseRoads>>,
        {
          ...METRICS,
          items: [{ ...(METRICS.items[0] as object), occupancyPercent: l.from } as never],
        },
      );
      const [r, g, bl] = hexToRgb01(l.color);
      expect(b.color[0]).toBeCloseTo(r, 6);
      expect(b.color[1]).toBeCloseTo(g, 6);
      expect(b.color[2]).toBeCloseTo(bl, 6);
      expect(b.color[3]).toBeCloseTo(l.opacity, 6);
    });
  });
  it('keeps the highlight band thin and bounded', () => {
    expect(FLOW_BAND_MAX_ALPHA).toBeLessThanOrEqual(0.5);
    expect(FLOW_FRAGMENT_SHADER).toContain(`${FLOW_BAND_MAX_ALPHA.toFixed(2)} * band`);
    expect(FLOW_FRAGMENT_SHADER).not.toContain('halo');
  });
  it('emphasises ribbons with data at overview zoom, never "No data"', () => {
    expect(FLOW_FRAGMENT_SHADER).toContain('uniform float uEmphasis');
    expect(FLOW_FRAGMENT_SHADER).toContain(
      `vFlow.w > 0.5 ? mix(vColor.a, ${FLOW_FAR_BODY_ALPHA.toFixed(2)}, uEmphasis) : vColor.a`,
    );
    expect(FLOW_VERTEX_SHADER).toContain('p.xy += aSpread * uWiden');
    const b = buildFlowBuffers(
      parseRoads({ features: [edge('e1')] }) as NonNullable<ReturnType<typeof parseRoads>>,
      METRICS,
    );
    expect(b.spread.length).toBe(2 * b.vertexCount);
  });
  it('excludes internal junction edges and keeps the others', () => {
    expect(isInternalEdgeId(':J1_0')).toBe(true);
    expect(isInternalEdgeId('e1')).toBe(false);
    const roads = parseRoads({ features: [edge('e1'), edge(':J1_0')] });
    const b = buildFlowBuffers(roads as NonNullable<typeof roads>, METRICS);
    expect(b.edgeCount).toBe(1);
    const only = buildFlowBuffers(
      parseRoads({ features: [edge('e1')] }) as NonNullable<typeof roads>,
      METRICS,
    );
    expect(b.vertexCount).toBe(only.vertexCount);
  });
  it('Property: speed to rate is unchanged and band spacing differs by class (non-color cue)', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 40, noNaN: true, noDefaultInfinity: true }), (v) => {
        expect(flowRateForSpeed(v)).toBe(Math.min(16, Math.max(1.5, v)));
        const spacing = [0, 1, 2, 3].map((i) => flowStyleFor(i, 4, v).spacingMeters);
        for (let i = 0; i + 1 < spacing.length; i += 1)
          expect(spacing[i]).toBeGreaterThan(spacing[i + 1] as number);
        expect(spacing[0]).toBe(FLOW_SPARSE_SPACING_METERS);
        expect(spacing[3]).toBe(FLOW_DENSE_SPACING_METERS);
        expect(levelForValue(DEFAULT_CONGESTION_RAMP, 0)).toBe(0);
      }),
    );
  });
});
