// fast-check arbitraries for the 3d-sumo-scene core (task 7.2). Shared shapes come from
// `@simtj/contracts`; lane shapes are generated as gentle walks (turns of at most 60 degrees,
// segments of 5 to 60 m) because the Lane_Surface_Builder promises width and containment for
// plausible lanes, not for self-crossing zigzags that no network contains.
import fc from 'fast-check';
import { CURRENT_SCHEMA_VERSION, type NetworkGeometry } from '@simtj/contracts';
import { arbLat, arbLon, arbVehicleTypes } from './arbitraries.js';
import { METERS_PER_DEGREE_LAT } from '../scene/constants.js';
import type { NetworkLane } from '../scene/geometry-types.js';

export type Pos2 = readonly [number, number];

/** Start points inside the Tijuana service-region latitude range, kept off the box edges. */
const arbStart: fc.Arbitrary<Pos2> = fc.tuple(
  arbLon.map((v) => Math.min(Math.max(v, -117.1), -116.9)),
  arbLat.map((v) => Math.min(Math.max(v, 32.4), 32.55)),
);

/** A gently turning walk of 2 to `maxPositions` positions. */
export function arbLaneShape(maxPositions = 100): fc.Arbitrary<readonly Pos2[]> {
  return fc
    .tuple(
      arbStart,
      fc.double({ min: 0, max: 359.9, noNaN: true }),
      fc.array(
        fc.record({
          turn: fc.double({ min: -60, max: 60, noNaN: true }),
          length: fc.double({ min: 5, max: 60, noNaN: true }),
        }),
        { minLength: 1, maxLength: maxPositions - 1 },
      ),
    )
    .map(([start, bearing0, steps]) => {
      const out: Pos2[] = [start];
      let bearing = bearing0;
      let cur = start;
      const cosLat = Math.cos((start[1] * Math.PI) / 180);
      for (const s of steps) {
        bearing += s.turn;
        const rad = (bearing * Math.PI) / 180;
        cur = [
          cur[0] + (Math.sin(rad) * s.length) / (METERS_PER_DEGREE_LAT * cosLat),
          cur[1] + (Math.cos(rad) * s.length) / METERS_PER_DEGREE_LAT,
        ];
        out.push(cur);
      }
      return out;
    });
}

export const arbLaneWidth = fc.double({ min: 1, max: 6, noNaN: true, noDefaultInfinity: true });

export function laneOf(
  edgeId: string,
  index: number,
  shape: readonly Pos2[],
  widthMeters: number,
  allow: NetworkLane['allow'] = ['passenger'],
): NetworkLane {
  return {
    laneId: `${edgeId}_${String(index)}`,
    edgeId,
    index,
    shape: { type: 'LineString', coordinates: shape.map((p): [number, number] => [p[0], p[1]]) },
    widthMeters,
    speedMps: 13.89,
    allow: [...allow],
    lengthMeters: 100,
  };
}

export const arbNetworkLane: fc.Arbitrary<NetworkLane> = fc
  .tuple(arbLaneShape(), arbLaneWidth)
  .map(([shape, width]) => laneOf('E0', 0, shape, width));

/** One edge with 1 to 6 lanes: `motor` flags choose motor or pedestrian-only lanes. */
export const arbEdgeLanes: fc.Arbitrary<{ lanes: NetworkLane[]; motorCount: number }> = fc
  .array(fc.tuple(arbLaneShape(6), arbLaneWidth, fc.boolean()), { minLength: 1, maxLength: 6 })
  .map((specs) => ({
    lanes: specs.map(([shape, width, motor], index) =>
      laneOf('E0', index, shape, width, motor ? ['passenger', 'bus'] : ['pedestrian']),
    ),
    motorCount: specs.filter(([, , motor]) => motor).length,
  }));

const SIGNAL_CHARS = ['r', 'G', 'g', 'y', 'u', 'o'] as const;
export const arbSignalState = (linkCount: number): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...SIGNAL_CHARS), { minLength: linkCount, maxLength: linkCount })
    .map((cs) => cs.join(''));

/** A NetworkGeometry with traffic-light connections, some sharing a (tlsId, tlsLinkIndex). */
export const arbSignalGeometry: fc.Arbitrary<Pick<NetworkGeometry, 'lanes' | 'connections'>> = fc
  .tuple(
    fc.array(fc.tuple(arbLaneShape(5), arbLaneWidth), { minLength: 1, maxLength: 6 }),
    fc.array(
      fc.record({
        from: fc.nat({ max: 5 }),
        tls: fc.option(
          fc.record({ id: fc.constantFrom('J1', 'J2', 'J3'), index: fc.nat({ max: 9 }) }),
          {
            nil: null,
          },
        ),
      }),
      { minLength: 0, maxLength: 14 },
    ),
  )
  .map(([laneSpecs, connSpecs]) => {
    const lanes = laneSpecs.map(([shape, width], i) => laneOf(`E${String(i)}`, 0, shape, width));
    const connections: NetworkGeometry['connections'] = connSpecs.map((c, i) => {
      const from = lanes[c.from % lanes.length] as NetworkLane;
      return {
        id: `:c${String(i)}_0`,
        fromLaneId: from.laneId,
        toLaneId: from.laneId,
        viaLaneId: `:c${String(i)}_0`,
        junctionId: 'J1',
        shape: from.shape,
        direction: 's',
        state: 'M',
        tlsLinkIndex: c.tls === null ? null : c.tls.index,
        tlsId: c.tls === null ? null : c.tls.id,
      };
    });
    return { lanes, connections };
  });

export interface SignalRows {
  readonly tlsId: string;
  readonly linkCount: number;
  /** State at second `k` (k = 0 .. rows.length - 1). */
  readonly rows: readonly string[];
}

/** One signal over 1 to 120 whole seconds, plus the raw chunk built by dropping repeated states. */
export const arbSignalRows: fc.Arbitrary<SignalRows> = fc
  .tuple(fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 120 }))
  .chain(([linkCount, seconds]) =>
    fc
      .array(fc.tuple(fc.boolean(), arbSignalState(linkCount)), {
        minLength: seconds,
        maxLength: seconds,
      })
      .map((cells) => {
        // `boolean` decides whether a second repeats the previous state, so runs are common.
        const rows: string[] = [];
        cells.forEach(([repeat, state], k) => {
          rows.push(k > 0 && repeat ? (rows[k - 1] as string) : state);
        });
        return { tlsId: 'J1', linkCount, rows };
      }),
  );

/** The reference step function: the state in force at time `t` is the row of second `floor(t)`. */
export function referenceState(s: SignalRows, t: number): string {
  return s.rows[Math.min(s.rows.length - 1, Math.max(0, Math.floor(t)))] as string;
}

/** Raw (contract-shaped) SignalStateChunk for `s`, covering [0, rows.length]. */
export function chunkFromRows(
  s: SignalRows,
  ids: { runId: string; networkRevisionId: string },
): unknown {
  const changes: { t: number; state: string }[] = [];
  s.rows.forEach((state, k) => {
    if (k > 0 && state !== s.rows[k - 1]) changes.push({ t: k, state });
  });
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION.SignalStateChunk,
    runId: ids.runId,
    networkRevisionId: ids.networkRevisionId,
    chunkIndex: 1,
    startSeconds: 0,
    endSeconds: s.rows.length,
    signals: [{ tlsId: s.tlsId, linkCount: s.linkCount, initial: s.rows[0] as string, changes }],
  };
}

export const arbVisibleVehicles: fc.Arbitrary<{ vehicleType: string }[]> = fc.array(
  fc.record({ vehicleType: arbVehicleTypes }),
  { maxLength: 80 },
);
