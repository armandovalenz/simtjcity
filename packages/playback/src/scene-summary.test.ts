import { describe, expect, it } from 'vitest';
import { groupVehicles } from './grouper.js';
import { buildSceneSummary, formatSimTime } from './scene-summary.js';

const groups = groupVehicles([
  { vehicleType: 'bus' },
  { vehicleType: 'passenger' },
  { vehicleType: 'rickshaw' },
  { vehicleType: 'passenger' },
]);
const base = {
  groups,
  totalCount: 10,
  timeSeconds: 3725,
  durationSeconds: 86_400,
  mode: 'REPLAY' as const,
  selected: null,
  terrainOn: false,
};

describe('formatSimTime', () => {
  it('formats HH:MM:SS, floored, up to 24:00:00 (10.3)', () => {
    expect(formatSimTime(3725)).toBe('01:02:05');
    expect(formatSimTime(0)).toBe('00:00:00');
    expect(formatSimTime(86_400)).toBe('24:00:00');
    expect(formatSimTime(59.99)).toBe('00:00:59');
    expect(formatSimTime(Number.NaN)).toBe('00:00:00');
    expect(formatSimTime(1e9)).toBe('24:00:00');
  });
});

describe('buildSceneSummary', () => {
  it('lists groups in contract order with Other last, and sums the shown count (10.9)', () => {
    const s = buildSceneSummary(base);
    expect(s.perGroup).toEqual([
      { key: 'passenger', count: 2 },
      { key: 'bus', count: 1 },
      { key: '__generic', count: 1 },
    ]);
    expect(s.shownCount).toBe(4);
    expect(s.totalCount).toBe(10);
    expect(s.timeText).toBe('01:02:05');
    expect(s.durationText).toBe('24:00:00');
  });
  it('sets the terrain note when terrain is on (14.16)', () => {
    expect(buildSceneSummary({ ...base, terrainOn: true }).terrainNote).toBe(true);
    expect(buildSceneSummary(base).terrainNote).toBe(false);
  });
  it('keeps a selection whose metrics are unavailable (10.6)', () => {
    const selected = {
      kind: 'edge' as const,
      id: 'e1',
      name: null,
      metrics: 'unavailable' as const,
    };
    expect(buildSceneSummary({ ...base, selected }).selected).toEqual(selected);
  });
});

describe('buildSceneSummary scene facts (3d-sumo-scene 17.1)', () => {
  it('carries the scene facts through and leaves the model unchanged without them', () => {
    const base = {
      groups: groupVehicles([]),
      totalCount: 0,
      timeSeconds: 0,
      durationSeconds: 60,
      mode: 'REPLAY' as const,
      selected: null,
      terrainOn: false,
    };
    expect('scene' in buildSceneSummary(base)).toBe(false);
    const scene = {
      mode: 'STATES' as const,
      lanes: 12,
      junctions: 3,
      signalizedJunctions: 2,
      signalCounts: { red: 1, yellow: 0, green: 2, off: 0, unknown: 0 },
      transit: 'noTransitLines' as const,
    };
    expect(buildSceneSummary({ ...base, scene }).scene).toEqual(scene);
  });
});
