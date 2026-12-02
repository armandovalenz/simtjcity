// @vitest-environment node
// Bridge chains: merging split ways, tile and zoom dedupe, layers kept apart, bounds.
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_LIMITS,
  buildBridgeChains,
  chainSetKey,
  parseLayer,
  type RawBridgeFeature,
} from './bridge-chains';
import { tileBounds, toXY } from './bridge-geo';
import { bridgeFeature, FRAME, tileOf } from './testing';

const Z = { zoom: 16 };

describe('buildBridgeChains', () => {
  it('merges a way split in two pieces into one chain', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature([
          [0, 0],
          [100, 0],
        ]),
        bridgeFeature([
          [100, 0],
          [180, 20],
        ]),
      ],
      FRAME,
      Z,
    );
    expect(chains).toHaveLength(1);
    expect(chains[0]?.length).toBeCloseTo(100 + Math.hypot(80, 20), 0);
  });

  it('merges pieces drawn in opposite directions', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature([
          [0, 0],
          [100, 0],
        ]),
        bridgeFeature([
          [200, 0],
          [100, 0.5],
        ]),
      ],
      FRAME,
      Z,
    );
    expect(chains).toHaveLength(1);
    expect(chains[0]?.length).toBeCloseTo(200, 0);
  });

  it('dedupes the same way returned by two neighbouring tiles with overlapping buffers', () => {
    // A line crossing the east edge of a z14 tile; both tiles return all of it (buffer).
    const t = tileOf(-117.015, 32.525, 14);
    const [, , east] = tileBounds(t.z, t.x, t.y);
    const edgeX = toXY(FRAME, [east, 32.525])[0];
    const line: [number, number][] = [
      [edgeX - 120, 5],
      [edgeX + 90, 5],
    ];
    const right = { ...t, x: t.x + 1 };
    const { chains, stats } = buildBridgeChains(
      [bridgeFeature(line, {}, t), bridgeFeature(line, {}, right)],
      FRAME,
      Z,
    );
    expect(stats.pieces).toBe(2);
    expect(chains).toHaveLength(1);
    expect(chains[0]?.length).toBeCloseTo(210, 0);
  });

  it('drops the copy a parent tile still holds while its children load', () => {
    const t = tileOf(-117.015, 32.525, 14);
    const parent = { z: 13, x: t.x >> 1, y: t.y >> 1 };
    const line: [number, number][] = [
      [0, 0],
      [60, 0],
    ];
    const { chains, stats } = buildBridgeChains(
      [bridgeFeature(line, {}, parent), bridgeFeature(line, {}, t)],
      FRAME,
      Z,
    );
    expect(chains).toHaveLength(1);
    expect(stats.duplicatesDropped).toBe(1);
  });

  it('keeps an exact duplicate without tile info out', () => {
    const line: [number, number][] = [
      [0, 0],
      [80, 0],
    ];
    const { chains } = buildBridgeChains([bridgeFeature(line), bridgeFeature(line)], FRAME, Z);
    expect(chains).toHaveLength(1);
  });

  it('never merges pieces of different layers', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature(
          [
            [0, 0],
            [100, 0],
          ],
          { layer: 1 },
        ),
        bridgeFeature(
          [
            [100, 0],
            [200, 0],
          ],
          { layer: 2 },
        ),
      ],
      FRAME,
      Z,
    );
    expect(chains.map((c) => c.layer).sort()).toEqual([1, 2]);
  });

  it('ends chains at a fork of three pieces on one layer', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature([
          [0, 0],
          [100, 0],
        ]),
        bridgeFeature([
          [100, 0],
          [200, 10],
        ]),
        bridgeFeature([
          [100, 0],
          [200, -40],
        ]),
      ],
      FRAME,
      Z,
    );
    expect(chains).toHaveLength(3);
  });

  it('ignores paths, rail and non-bridges, and parses the layer', () => {
    const { chains } = buildBridgeChains(
      [
        bridgeFeature(
          [
            [0, 0],
            [50, 0],
          ],
          { class: 'path' },
        ),
        bridgeFeature(
          [
            [0, 30],
            [50, 30],
          ],
          { class: 'rail' },
        ),
        bridgeFeature(
          [
            [0, 60],
            [50, 60],
          ],
          { brunnel: 'tunnel' },
        ),
        { geometry: { type: 'Point', coordinates: [0, 0] }, properties: { brunnel: 'bridge' } },
      ],
      FRAME,
      Z,
    );
    expect(chains).toEqual([]);
    expect(parseLayer('2')).toBe(2);
    expect(parseLayer(undefined)).toBe(1);
    expect(parseLayer(-1)).toBe(1);
  });

  it('is bounded: at most maxChains chains, flagged as capped', () => {
    const many: RawBridgeFeature[] = Array.from({ length: BRIDGE_LIMITS.maxChains + 30 }, (_, i) =>
      bridgeFeature([
        [i * 30, 0],
        [i * 30 + 10, 0],
      ]),
    );
    const { chains, stats } = buildBridgeChains(many, FRAME, Z);
    expect(chains.length).toBe(BRIDGE_LIMITS.maxChains);
    expect(stats.capped).toBe(true);
  });

  it('simplifies harder at low zoom', () => {
    const wiggle: [number, number][] = Array.from({ length: 60 }, (_, i) => [i * 5, (i % 2) * 1]);
    const near = buildBridgeChains([bridgeFeature(wiggle)], FRAME, { zoom: 17 }).chains[0];
    const far = buildBridgeChains([bridgeFeature(wiggle)], FRAME, { zoom: 12 }).chains[0];
    expect(far?.xy.length ?? 0).toBeLessThan(near?.xy.length ?? 0);
  });

  it('has a set key independent of feature order', () => {
    const a = bridgeFeature([
      [0, 0],
      [90, 0],
    ]);
    const b = bridgeFeature([
      [0, 50],
      [90, 50],
    ]);
    const k1 = chainSetKey(buildBridgeChains([a, b], FRAME, Z).chains);
    const k2 = chainSetKey(buildBridgeChains([b, a], FRAME, Z).chains);
    expect(k1).toBe(k2);
    expect(k1).not.toBe('');
  });
});
