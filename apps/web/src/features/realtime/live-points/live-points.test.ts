import { MAX_TELEMETRY_VEHICLES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RunStateSnapshot } from '../../../shared/events/run-state-snapshot';
import { emptyLivePoints, foldLivePoints } from './live-points';

const RUN = 'run-001';
type Veh = { vehicleId: string; position: [number, number]; speedMps: number; headingDeg: number };

const veh = (id: string, lon = -117, lat = 32): Veh => ({
  vehicleId: id,
  position: [lon, lat],
  speedMps: 5,
  headingDeg: 90,
});

function snap(
  seq: number | null,
  vehicles: Veh[] | null,
  o: { status?: 'RUNNING' | 'SUCCEEDED'; phase?: 'live' | 'final'; simTime?: number } = {},
): RunStateSnapshot {
  return {
    runId: RUN,
    connection: { kind: 'connected' },
    displayedState: {
      status: o.status ?? 'RUNNING',
      progressPercent: null,
      warnings: [],
      lastEventsSequence: null,
      lastTelemetrySequence: seq,
      latestTelemetry: vehicles === null ? null : { simTimeSeconds: o.simTime ?? 1, vehicles },
      lastEventAt: 0,
      phase: o.phase ?? 'live',
      stale: false,
      outcome: null,
      error: null,
    },
  };
}

const ids = (s: ReturnType<typeof foldLivePoints>) =>
  s.value.points.features.map((f) => f.properties.vehicleId).sort();

describe('foldLivePoints', () => {
  it('maps a sample to WGS84 [lon, lat] points', () => {
    const s = foldLivePoints(emptyLivePoints(RUN), snap(1, [veh('a', -117.02, 32.52)]));
    expect(s.value.points.features[0]?.geometry.coordinates).toEqual([-117.02, 32.52]);
    expect(s.value.vehicleCount).toBe(1);
    expect(s.value.isLive).toBe(true);
  });

  it('drops vehicles absent from the latest sample', () => {
    let s = foldLivePoints(emptyLivePoints(RUN), snap(1, [veh('a'), veh('b')]));
    s = foldLivePoints(s, snap(2, [veh('b')]));
    expect(ids(s)).toEqual(['b']);
  });

  it('is not live once the run is terminal', () => {
    let s = foldLivePoints(emptyLivePoints(RUN), snap(1, [veh('a')]));
    s = foldLivePoints(s, snap(1, [veh('a')], { status: 'SUCCEEDED', phase: 'final' }));
    expect(s.value.isLive).toBe(false);
  });

  it('ignores a snapshot for another run', () => {
    const other = { ...snap(5, [veh('z')]), runId: 'run-002' };
    const s = emptyLivePoints(RUN);
    expect(foldLivePoints(s, other)).toBe(s);
  });

  const vehicleArb = fc.record({
    vehicleId: fc.stringMatching(/^[a-z]{1,4}$/),
    position: fc.tuple(
      fc.double({ min: -180, max: 180, noNaN: true }),
      fc.double({ min: -90, max: 90, noNaN: true }),
    ),
    speedMps: fc.double({ min: 0, max: 100, noNaN: true }),
    headingDeg: fc.double({ min: 0, max: 359.99, noNaN: true }),
  }) as fc.Arbitrary<Veh>;
  const samplesArb = fc.array(
    fc.record({
      seq: fc.integer({ min: 0, max: 50 }),
      vehicles: fc.array(vehicleArb, { maxLength: 30 }),
    }),
    { minLength: 1, maxLength: 15 },
  );

  it('Property: the result equals the highest-sequence sample; out-of-order samples are ignored', () => {
    fc.assert(
      fc.property(samplesArb, (samples) => {
        let s = emptyLivePoints(RUN);
        let best: { seq: number; vehicles: Veh[] } | null = null;
        for (const x of samples) {
          s = foldLivePoints(s, snap(x.seq, x.vehicles));
          if (best === null || x.seq > best.seq) best = x;
        }
        const expected = new Map<string, Veh>();
        for (const v of best?.vehicles ?? []) expected.set(v.vehicleId, v);
        expect(ids(s)).toEqual([...expected.keys()].sort());
        for (const f of s.value.points.features) {
          expect(f.geometry.coordinates).toEqual(expected.get(f.properties.vehicleId)?.position);
        }
        expect(s.value.vehicleCount).toBe(expected.size);
      }),
    );
  });

  it('Property: one point per vehicleId, bounded by MAX_TELEMETRY_VEHICLES', () => {
    fc.assert(
      fc.property(fc.array(vehicleArb, { maxLength: MAX_TELEMETRY_VEHICLES }), (vehicles) => {
        const s = foldLivePoints(emptyLivePoints(RUN), snap(1, vehicles));
        const got = s.value.points.features.map((f) => f.properties.vehicleId);
        expect(new Set(got).size).toBe(got.length);
        expect(got.length).toBeLessThanOrEqual(MAX_TELEMETRY_VEHICLES);
      }),
    );
  });
});
