// @vitest-environment node
// Edge matching and the vehicle height lookup.
import { describe, expect, it } from 'vitest';
import { buildBridgeChains } from './bridge-chains';
import { toLngLat, type XY } from './bridge-geo';
import { EMPTY_FIELD, matchEdges, type MatchEdge } from './bridge-match';
import { buildBridgeModel, chainBaseline, modelHeightField } from './bridge-model';
import { resolveProfiles } from './bridge-profile';
import { bridgeFeature, FRAME, lngLatLine } from './testing';

const bridge = bridgeFeature([
  [0, 0],
  [300, 0],
]);
const edge = (id: string, xy: readonly XY[], laneCount = 2): MatchEdge => ({
  id,
  coords: lngLatLine(xy),
  laneCount,
});
const at = (x: number, y: number): [number, number] => toLngLat(FRAME, [x, y]);

function model(edges: MatchEdge[]) {
  return buildBridgeModel({ features: [bridge], edges, frame: FRAME, zoom: 16 });
}

describe('matchEdges', () => {
  it('matches a parallel edge a few metres off the chain centreline', () => {
    const m = model([
      edge('e1', [
        [0, 1.6],
        [300, 1.6],
      ]),
    ]);
    expect([...m.lifts.keys()]).toEqual(['e1']);
    const field = modelHeightField(m, chainBaseline(m, null), 1);
    expect(field.zOnEdge('e1', 150, 0)).toBeCloseTo(6.5, 6);
    expect(field.zOnEdge('e1', 0, 0)).toBeCloseTo(0, 6);
    expect(field.edgeIds.has('e1')).toBe(true);
  });

  it('does not match a road crossing under the bridge', () => {
    const m = model([
      edge('under', [
        [150, -100],
        [150, 100],
      ]),
    ]);
    expect(m.lifts.size).toBe(0);
  });

  it('does not match a parallel road well off to the side', () => {
    const m = model([
      edge('frontage', [
        [0, 25],
        [300, 25],
      ]),
    ]);
    expect(m.lifts.size).toBe(0);
  });

  it('lifts only the overlapping part of an edge that runs past the bridge', () => {
    const m = model([
      edge('long', [
        [-200, 0.5],
        [500, 0.5],
      ]),
    ]);
    const field = modelHeightField(m, chainBaseline(m, null), 1);
    // 100 m before the bridge: ground. Mid-span (200 m along the bridge, 400 m along the edge): deck.
    expect(field.zOnEdge('long', 100, 0)).toBe(0);
    expect(field.zOnEdge('long', 350, 0)).toBeCloseTo(6.5, 3);
    expect(field.zOnEdge('long', 650, 0)).toBe(0);
    // The approach climbs monotonically from the bridge start.
    let last = -1;
    for (let s = 200; s <= 240; s += 2) {
      const z = field.zOnEdge('long', s, 0);
      expect(z).toBeGreaterThanOrEqual(last - 1e-6);
      last = z;
    }
  });

  it('counts the lanes of both directions on a two-way chain', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature(
          [
            [0, 0],
            [300, 0],
          ],
          { oneway: 0 },
        ),
      ],
      FRAME,
      { zoom: 16 },
    );
    const r = matchEdges(
      [
        edge(
          'east',
          [
            [0, -3],
            [300, -3],
          ],
          2,
        ),
        edge(
          'west',
          [
            [300, 3],
            [0, 3],
          ],
          3,
        ),
      ],
      chains,
      FRAME,
    );
    expect(r.lifts.size).toBe(2);
    expect(r.chainLanes[0]).toBe(5);
    expect(resolveProfiles(chains)).toHaveLength(1);
  });
});

describe('BridgeHeightField.zAt (vehicles)', () => {
  const m = model([
    edge('e1', [
      [-100, 0],
      [400, 0],
    ]),
  ]);
  const field = modelHeightField(m, chainBaseline(m, null), 1);

  it('lifts a vehicle driving along the matched edge to the deck', () => {
    expect(field.zAt(at(150, 0.5), 90, 0)).toBeCloseTo(6.5, 3);
    expect(field.zAt(at(150, 0.5), 270, 0)).toBeCloseTo(6.5, 3);
    // Climbing the approach: between ground and deck.
    const z = field.zAt(at(20, 0), 90, 0);
    expect(z).toBeGreaterThan(0);
    expect(z).toBeLessThan(6.5);
  });

  it('leaves a vehicle crossing under the bridge, or beside it, on the ground', () => {
    expect(field.zAt(at(150, 0), 0, 0)).toBe(0);
    expect(field.zAt(at(150, 30), 90, 0)).toBe(0);
    expect(field.zAt(at(-80, 0), 90, 2)).toBe(2);
  });

  it('never returns less than the ground and is a no-op when empty', () => {
    expect(field.zAt(at(150, 0), 90, 50)).toBe(50);
    expect(field.zOnEdge('unknown', 10, 3)).toBe(3);
    expect(EMPTY_FIELD.zAt(at(150, 0), 90, 1)).toBe(1);
  });

  it('adds the straight terrain baseline between the chain ends when terrain is on', () => {
    const baseline = chainBaseline(m, (p) => (p[0] < -117.0134 ? 20 : 24));
    const lifted = modelHeightField(m, baseline, 2);
    const mid = lifted.zAt(at(150, 0), 90, 0);
    expect(mid).toBeGreaterThan(6.5 + 20);
    expect(mid).toBeLessThan(6.5 + 24);
  });
});
