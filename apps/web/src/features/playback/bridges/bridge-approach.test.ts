// @vitest-environment node
// Interchange stacking: flyovers by layer, ground slip-road approaches that carry a bridge ramp down,
// merges into a span, and the cases that must stay on the ground.
import { describe, expect, it } from 'vitest';
import { APPROACH_MAX_METERS, slicePolyline } from './bridge-approach';
import type { RawBridgeFeature } from './bridge-chains';
import type { XY } from './bridge-geo';
import { buildBridgeMeshes } from './bridge-mesh';
import {
  buildBridgeModel,
  chainBaseline,
  modelHeightField,
  type BridgeModel,
} from './bridge-model';
import { profileHeight } from './bridge-profile';
import { bridgeFeature, FRAME, lngLatLine } from './testing';

function groundRamp(xy: readonly XY[], props: Record<string, unknown> = {}): RawBridgeFeature {
  return {
    geometry: { type: 'LineString', coordinates: lngLatLine(xy) },
    properties: { class: 'motorway', ramp: 1, oneway: 1, ...props },
    approach: true,
  };
}

function build(features: RawBridgeFeature[]): BridgeModel {
  return buildBridgeModel({ features, edges: [], frame: FRAME, zoom: 16 });
}

/** Height of chain `i` at the end nearest to `p`, and at its other end. */
function endHeights(m: BridgeModel, i: number, p: XY): { near: number; far: number } {
  const c = m.chains[i];
  const profile = m.profiles[i];
  if (c === undefined || profile === undefined) throw new Error('missing chain');
  const first = c.xy[0] as XY;
  const atStart = Math.hypot(first[0] - p[0], first[1] - p[1]) < 2;
  return {
    near: profileHeight(profile, atStart ? 0 : c.length),
    far: profileHeight(profile, atStart ? c.length : 0),
  };
}

// A layer-2 flyover slip road from (0,0) to (200,0), continued on the ground to (500,0).
const flyover = bridgeFeature(
  [
    [0, 0],
    [200, 0],
  ],
  { layer: 2, ramp: 1, class: 'motorway' },
);
const landing = groundRamp([
  [200, 0],
  [500, 0],
]);

describe('stackApproaches', () => {
  it('carries a flyover ramp down on its ground continuation, trimmed to 90 m', () => {
    const m = build([flyover, landing]);
    expect(m.stats.approaches).toBe(1);
    const a = m.chains.findIndex((c) => c.approach);
    const b = m.chains.findIndex((c) => !c.approach);
    expect(m.chains[a]?.length).toBeCloseTo(APPROACH_MAX_METERS, 6);
    expect(m.chains[a]?.layer).toBe(2);
    // The flyover keeps 13 m to the joint, and the approach eases from 13 m to the ground.
    expect(endHeights(m, b, [200, 0]).near).toBeCloseTo(13, 6);
    expect(endHeights(m, a, [200, 0]).near).toBeCloseTo(13, 6);
    expect(endHeights(m, a, [200, 0]).far).toBeCloseTo(0, 6);
    // Its deck is a solid ramp: no piers.
    expect(m.decks[a]?.solid).toBe(true);
  });

  it('is continuous and monotonic across the joint for a vehicle driving down', () => {
    const m = build([flyover, landing]);
    const edges = [
      {
        id: 'ramp',
        coords: lngLatLine([
          [-20, 0.5],
          [480, 0.5],
        ]),
        laneCount: 1,
      },
    ];
    const withEdge = buildBridgeModel({
      features: [flyover, landing],
      edges,
      frame: FRAME,
      zoom: 16,
    });
    const field = modelHeightField(withEdge, chainBaseline(withEdge, null), 1);
    let last = Infinity;
    let peak = 0;
    for (let x = 100; x <= 400; x += 2) {
      const z = field.zOnEdge('ramp', x + 20, 0);
      if (x >= 200) {
        expect(z).toBeLessThanOrEqual(last + 1e-6);
        expect(last - z).toBeLessThan(1.2);
      }
      last = z;
      peak = Math.max(peak, z);
    }
    expect(peak).toBeCloseTo(13, 6);
    expect(field.zOnEdge('ramp', 420, 0)).toBe(0);
    expect(m.chains.length).toBe(2);
  });

  it('does not keep a plain bridge high where a slip road leaves its end', () => {
    // MEX 1D-style: a non-ramp bridge ends on the ground; a slip road at the same node is no approach.
    const main = bridgeFeature(
      [
        [0, 0],
        [200, 0],
      ],
      { layer: 1, ramp: 0, class: 'motorway' },
    );
    const m = build([main, landing]);
    expect(m.stats.approaches).toBe(0);
    expect(endHeights(m, 0, [200, 0]).near).toBeCloseTo(0, 6);
  });

  it('drops ground ramps that join no bridge, and a continuation turning away', () => {
    const elsewhere = groundRamp([
      [1000, 1000],
      [1200, 1000],
    ]);
    const turning = groundRamp([
      [200, 0],
      [200, 300],
    ]);
    const m = build([flyover, elsewhere, turning]);
    expect(m.stats.approaches).toBe(0);
    expect(m.chains).toHaveLength(1);
  });

  it('merges a slip road into a span at the span height', () => {
    const viaduct = bridgeFeature(
      [
        [0, 0],
        [600, 0],
      ],
      { layer: 1, class: 'trunk' },
    );
    // Merges at x = 300 at a shallow angle from the south-west.
    const onRamp = groundRamp([
      [100, -30],
      [300, 0],
    ]);
    const m = build([viaduct, onRamp]);
    expect(m.stats.approaches).toBe(1);
    const a = m.chains.findIndex((c) => c.approach);
    const h = endHeights(m, a, [300, 0]);
    expect(h.near).toBeCloseTo(6.5, 6);
    expect(h.far).toBeCloseTo(0, 6);
  });

  it('stacks flyovers by layer at a crossing', () => {
    const low = bridgeFeature(
      [
        [0, 0],
        [400, 0],
      ],
      { layer: 1 },
    );
    const high = bridgeFeature(
      [
        [200, -200],
        [200, 200],
      ],
      { layer: 3, class: 'motorway' },
    );
    const m = build([low, high]);
    const heights = m.chains.map((c, i) => profileHeight(m.profiles[i] as never, c.length / 2));
    expect([...heights].sort((x, y) => x - y)).toEqual([6.5, 19.5]);
  });

  it('builds walls to the ground and no piers for an approach deck', () => {
    const m = build([flyover, landing]);
    const a = m.decks.findIndex((d) => d.solid === true);
    const deck = m.decks[a];
    if (deck === undefined) throw new Error('missing approach deck');
    const meshes = buildBridgeMeshes({
      frame: FRAME,
      decks: [deck],
      profiles: m.profiles,
      lifts: [],
      baseline: chainBaseline(m, null),
      chainIndex: [a],
      ground: () => 0,
      isWater: () => false,
      step: 4,
      sun: [-0.29, -0.5, 0.82],
    });
    expect(meshes.stats.piers).toBe(0);
    const z = Array.from(
      { length: meshes.concrete.position.length / 3 },
      (_, i) => meshes.concrete.position[3 * i + 2] ?? 0,
    );
    expect(Math.min(...z)).toBeCloseTo(-0.3, 6);
  });

  it('slices a polyline by arc length', () => {
    const line: XY[] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ];
    expect(slicePolyline(line, 5, 15)).toEqual([
      [5, 0],
      [10, 0],
      [10, 5],
    ]);
  });
});
