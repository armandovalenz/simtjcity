import { describe, expect, it } from 'vitest';
import { laneOf } from '../testing/scene-arbitraries.js';
import type { NetworkConnection } from './geometry-types.js';
import { localFrame, toLocal, type Pos } from './local-meters.js';
import { buildSignalHeads } from './signal-heads.js';

const f = localFrame(-117, 32.5);
const at = (east: number, north: number): Pos => [
  -117 + east / f.metersPerDegLon,
  32.5 + north / f.metersPerDegLat,
];
// A northbound lane 3.2 m wide ending at (0, 100).
const lane = laneOf('E1', 0, [at(0, 0), at(0, 100)], 3.2);
const connection = (id: string, tlsId: string | null, index: number | null): NetworkConnection => ({
  id,
  fromLaneId: lane.laneId,
  toLaneId: 'E2_0',
  viaLaneId: id,
  junctionId: 'j',
  shape: {
    type: 'LineString',
    coordinates: [
      [-117, 32.5],
      [-117, 32.5001],
    ],
  },
  direction: 's',
  state: 'O',
  tlsId,
  tlsLinkIndex: index,
});

describe('Signal_Head_Builder', () => {
  it('puts a head 0.8 m right of the lane edge at the stop line (9.1)', () => {
    const [head] = buildSignalHeads({ lanes: [lane], connections: [connection('c0', 'J', 0)] });
    expect(head?.headId).toBe('J:0');
    const [x, y] = toLocal(f, head?.position as Pos);
    expect(x).toBeCloseTo(1.6 + 0.8, 3);
    expect(y).toBeCloseTo(100, 3);
    expect(head?.bearingDeg).toBeCloseTo(0, 6);
  });

  it('spaces two heads of one lane 1.5 m apart along the lane (9.2)', () => {
    const heads = buildSignalHeads({
      lanes: [lane],
      connections: [connection('c1', 'J', 3), connection('c0', 'J', 1)],
    });
    const byId = new Map(heads.map((h) => [h.headId, toLocal(f, h.position)]));
    expect(byId.get('J:1')?.[1]).toBeCloseTo(100, 3);
    expect(byId.get('J:3')?.[1]).toBeCloseTo(98.5, 3);
  });

  it('keeps one head per (tlsId, tlsLinkIndex) and skips connections without a signal', () => {
    const heads = buildSignalHeads({
      lanes: [lane],
      connections: [
        connection('c0', 'J', 0),
        connection('c1', 'J', 0),
        connection('c2', null, null),
      ],
    });
    expect(heads.map((h) => h.headId)).toEqual(['J:0']);
  });

  it('returns no head for a geometry without traffic-light connections', () => {
    expect(
      buildSignalHeads({ lanes: [lane], connections: [connection('c0', null, null)] }),
    ).toEqual([]);
  });
});
