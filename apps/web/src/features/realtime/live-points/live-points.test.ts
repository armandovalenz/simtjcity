import { MAX_TELEMETRY_PARTS, MAX_TELEMETRY_VEHICLES_PER_PART } from '@simtj/contracts';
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
      latestTelemetry:
        vehicles === null
          ? null
          : { simTimeSeconds: o.simTime ?? 1, part: 1, partCount: 1, vehicles },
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

  it('Property: one point per vehicleId, and no cap on the vehicle count (ADR-013)', () => {
    fc.assert(
      fc.property(
        fc.array(vehicleArb, { maxLength: 2 * MAX_TELEMETRY_VEHICLES_PER_PART }),
        (vehicles) => {
          const s = foldLivePoints(emptyLivePoints(RUN), snap(1, vehicles));
          const got = s.value.points.features.map((f) => f.properties.vehicleId);
          expect(new Set(got).size).toBe(got.length);
          expect(got.length).toBe(new Set(vehicles.map((v) => v.vehicleId)).size);
        },
      ),
    );
  });
  it('keeps every vehicle of a sample larger than one part', () => {
    const n = MAX_TELEMETRY_PARTS * MAX_TELEMETRY_VEHICLES_PER_PART;
    const all = Array.from({ length: n }, (_, i) => veh('v' + String(i)));
    const s = foldLivePoints(emptyLivePoints(RUN), snap(1, all));
    expect(s.value.vehicleCount).toBe(n);
  });
  it('carries vehicleType only when present', () => {
    const typed = { ...veh('a'), vehicleType: 'bus' };
    const s = foldLivePoints(emptyLivePoints(RUN), snap(1, [typed, veh('b')]));
    const byId = new Map(
      s.value.points.features.map((f) => [f.properties.vehicleId, f.properties]),
    );
    expect(byId.get('a')?.vehicleType).toBe('bus');
    expect(byId.get('b')).not.toHaveProperty('vehicleType');
  });
  it('first sample has no prev properties and default interval; timing comes from the clock', () => {
    const s = foldLivePoints(emptyLivePoints(RUN), snap(1, [veh('a')]), 1000);
    const p = s.value.points.features[0]?.properties;
    expect(p).not.toHaveProperty('prevLon');
    expect(p).not.toHaveProperty('prevLat');
    expect(p).not.toHaveProperty('prevHeadingDeg');
    expect(s.value.sampleReceivedAtMs).toBe(1000);
    expect(s.value.sampleIntervalMs).toBe(2000);
  });
  it('measures the wall gap between the last two samples', () => {
    let s = foldLivePoints(emptyLivePoints(RUN), snap(1, [veh('a')]), 1000);
    s = foldLivePoints(s, snap(2, [veh('a')]), 3500);
    expect(s.value.sampleReceivedAtMs).toBe(3500);
    expect(s.value.sampleIntervalMs).toBe(2500);
  });
  it('a repeated snapshot of the same sample does not move the timing', () => {
    let s = foldLivePoints(emptyLivePoints(RUN), snap(1, [veh('a')]), 1000);
    const again = foldLivePoints(s, snap(1, [veh('a')]), 9000);
    expect(again.value.sampleReceivedAtMs).toBe(1000);
    s = again;
  });
  it('Property: prev properties equal the position in the previous sample; new vehicles have none', () => {
    fc.assert(
      fc.property(
        fc.array(vehicleArb, { maxLength: 20 }),
        fc.array(vehicleArb, { maxLength: 20 }),
        (first, second) => {
          let s = foldLivePoints(emptyLivePoints(RUN), snap(1, first), 0);
          s = foldLivePoints(s, snap(2, second), 10);
          const before = new Map<string, Veh>();
          for (const v of first) before.set(v.vehicleId, v);
          for (const f of s.value.points.features) {
            const old = before.get(f.properties.vehicleId);
            if (old === undefined) {
              expect(f.properties).not.toHaveProperty('prevLon');
            } else {
              expect(f.properties.prevLon).toBe(old.position[0]);
              expect(f.properties.prevLat).toBe(old.position[1]);
              expect(f.properties.prevHeadingDeg).toBe(old.headingDeg);
            }
          }
        },
      ),
    );
  });
});
