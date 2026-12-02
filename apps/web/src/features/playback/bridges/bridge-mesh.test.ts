// @vitest-environment node
// Bridge mesh buffers: consistent sizes, deck at the profile height, piers closer over water.
import { describe, expect, it } from 'vitest';
import { buildBridgeMeshes, type MeshInput } from './bridge-mesh';
import { buildBridgeModel, chainBaseline, type BridgeModel } from './bridge-model';
import { bridgeFeature, FRAME, lngLatLine } from './testing';

function input(m: BridgeModel, isWater: MeshInput['isWater'] = () => false): MeshInput {
  return {
    frame: FRAME,
    decks: m.decks,
    profiles: m.profiles,
    lifts: [...m.lifts.values()],
    baseline: chainBaseline(m, null),
    chainIndex: m.decks.map((_, i) => i),
    ground: () => 0,
    isWater,
    step: 4,
    sun: [-0.29, -0.5, 0.82],
  };
}

const m = buildBridgeModel({
  features: [
    bridgeFeature([
      [0, 0],
      [400, 0],
    ]),
  ],
  edges: [
    {
      id: 'e1',
      coords: lngLatLine([
        [-50, 0],
        [450, 0],
      ]),
      laneCount: 3,
    },
  ],
  frame: FRAME,
  zoom: 16,
});

describe('buildBridgeMeshes', () => {
  it('builds consistent, finite buffers for decks and lifted lanes', () => {
    const out = buildBridgeMeshes(input(m));
    const { concrete, road, shadow } = out;
    expect(concrete.position.length / 3).toBe(concrete.normal.length / 3);
    expect(concrete.color.length).toBe(concrete.normal.length);
    expect(road.uv.length / 2).toBe(road.position.length / 3);
    expect(road.road.length / 4).toBe(road.position.length / 3);
    expect(shadow.alpha.length).toBe(shadow.position.length / 3);
    for (const b of [concrete, road, shadow]) {
      expect(b.index.length % 3).toBe(0);
      expect(Math.max(...b.index)).toBeLessThan(b.position.length / 3);
      expect(b.position.every(Number.isFinite)).toBe(true);
    }
    expect(out.stats.liftedEdges).toBe(1);
    expect(out.stats.triangles).toBeGreaterThan(1000);
    // Width from the matched edge: 3 lanes of 3.2 m.
    expect(m.decks[0]?.roadWidth).toBeCloseTo(9.6, 6);
    // The deck top reaches the layer height mid-span.
    const heights = Array.from(
      { length: road.position.length / 3 },
      (_, i) => road.position[3 * i + 2] ?? 0,
    );
    expect(Math.max(...heights)).toBeCloseTo(6.5, 6);
    expect(Math.min(...heights)).toBeCloseTo(0, 6);
  });

  it('puts more piers over water than over land', () => {
    const land = buildBridgeMeshes(input(m)).stats.piers;
    const water = buildBridgeMeshes(input(m, () => true)).stats.piers;
    expect(land).toBeGreaterThan(0);
    expect(water).toBeGreaterThan(land);
  });

  it('puts no pier under a short, low deck', () => {
    const short = buildBridgeModel({
      features: [
        bridgeFeature([
          [0, 0],
          [25, 0],
        ]),
      ],
      edges: [],
      frame: FRAME,
      zoom: 16,
    });
    expect(buildBridgeMeshes(input(short)).stats.piers).toBe(0);
  });
});
