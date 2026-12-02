// @vitest-environment node
// Bridge model bench over a synthetic Zona Río-sized set (no tile data: geometry is generated here).
// It asserts only structure; timings are printed with BRIDGE_BENCH=1 and are never asserted.
//
// The set, as a hypothesis of what the Río Tijuana and the MEX 1 / 1D / 2 interchange give in
// one extent: 8 river crossings with two one-way carriageways each (16 chains, ~170 m), a 700 m
// layer-1 viaduct crossed by a 600 m layer-2 flyover, 6 curved layer-2 slip-road flyovers each
// continued by a 220 m ground slip road, 4 on-ramps merging into the viaduct span, and 20 short
// secondary overpasses. Every piece is emitted once per z14 tile it touches, and half again from
// the z13 parent, as `querySourceFeatures` returns them; 2,400 ground edges plus one edge per deck.
import { describe, expect, it } from 'vitest';
import type { RawBridgeFeature } from './bridge-chains';
import { localFrame, toLngLat, type XY } from './bridge-geo';
import type { MatchEdge } from './bridge-match';
import { buildBridgeMeshes } from './bridge-mesh';
import { buildBridgeModel, chainBaseline, modelHeightField } from './bridge-model';
import { tileOf } from './testing';

const FRAME = localFrame(-117.015, 32.525);
const lngLat = (xy: readonly XY[]): [number, number][] => xy.map((p) => toLngLat(FRAME, p));

function line(a: XY, b: XY, step = 20): XY[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
  return Array.from({ length: n + 1 }, (_, k): XY => [
    a[0] + ((b[0] - a[0]) * k) / n,
    a[1] + ((b[1] - a[1]) * k) / n,
  ]);
}

function arc(c: XY, r: number, from: number, to: number, n = 16): XY[] {
  return Array.from({ length: n + 1 }, (_, k): XY => {
    const t = from + ((to - from) * k) / n;
    return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)];
  });
}

interface Road {
  xy: XY[];
  props: Record<string, unknown>;
  approach?: boolean;
}

function tilesOf(xy: readonly XY[], z: number): { z: number; x: number; y: number }[] {
  const seen = new Map<string, { z: number; x: number; y: number }>();
  for (const p of xy) {
    const [lng, lat] = toLngLat(FRAME, p);
    const t = tileOf(lng, lat, z);
    seen.set(`${String(t.x)},${String(t.y)}`, t);
  }
  return [...seen.values()];
}

function syntheticSet(): { features: RawBridgeFeature[]; edges: MatchEdge[]; roads: Road[] } {
  const roads: Road[] = [];
  const bridge = (xy: XY[], props: Record<string, unknown>): void => {
    roads.push({
      xy,
      props: { brunnel: 'bridge', oneway: 1, class: 'primary', layer: 1, ...props },
    });
  };
  // River crossings: the channel runs along y = 0.4 x; bridges cross it every 220 m.
  for (let i = 0; i < 8; i += 1) {
    const cx = -800 + i * 220;
    const cy = 0.4 * cx;
    for (const side of [-6, 6]) {
      bridge(line([cx + side - 30, cy + 80], [cx + side + 30, cy - 80]), {
        class: i % 3 === 0 ? 'trunk' : 'primary',
      });
    }
  }
  // Interchange: viaduct (layer 1) crossed by a flyover (layer 2).
  const ix: XY = [900, 500];
  bridge(line([ix[0] - 350, ix[1]], [ix[0] + 350, ix[1]]), { class: 'motorway', oneway: 0 });
  bridge(line([ix[0], ix[1] - 300], [ix[0], ix[1] + 300]), {
    class: 'motorway',
    layer: 2,
    oneway: 0,
  });
  // Slip-road flyovers (layer 2, ramp) landing on ground slip roads.
  for (let q = 0; q < 6; q += 1) {
    const a0 = (q * Math.PI) / 3;
    const c: XY = [ix[0] + 140 * Math.cos(a0 + 0.6), ix[1] + 140 * Math.sin(a0 + 0.6)];
    const flyover = arc(c, 90, a0, a0 + Math.PI / 2);
    bridge(flyover, { class: 'motorway', layer: 2, ramp: 1 });
    const end = flyover[flyover.length - 1] as XY;
    const prev = flyover[flyover.length - 2] as XY;
    const d = Math.hypot(end[0] - prev[0], end[1] - prev[1]);
    const dir: XY = [(end[0] - prev[0]) / d, (end[1] - prev[1]) / d];
    roads.push({
      xy: line(end, [end[0] + dir[0] * 220, end[1] + dir[1] * 220]),
      props: { class: 'motorway', ramp: 1, oneway: 1 },
      approach: true,
    });
  }
  // On-ramps merging into the viaduct span at a shallow angle.
  for (let q = 0; q < 4; q += 1) {
    const x = ix[0] - 300 + q * 60;
    roads.push({
      xy: line([x - 180, ix[1] - 24], [x, ix[1]]),
      props: { class: 'motorway', ramp: 1, oneway: 1 },
      approach: true,
    });
  }
  // Short overpasses.
  for (let i = 0; i < 20; i += 1) {
    const x = -900 + (i % 10) * 180;
    const y = -700 + Math.floor(i / 10) * 1400;
    bridge(line([x, y - 20], [x, y + 20], 10), { class: 'secondary', oneway: 0 });
  }
  // Tile pieces: one per z14 tile touched, and half of them again from the z13 parent.
  const features: RawBridgeFeature[] = [];
  roads.forEach((r, i) => {
    const geometry = { type: 'LineString', coordinates: lngLat(r.xy) };
    const extra = r.approach === true ? { approach: true } : {};
    for (const tile of tilesOf(r.xy, 14)) {
      features.push({ geometry, properties: r.props, tile, ...extra });
    }
    if (i % 2 === 0) {
      for (const tile of tilesOf(r.xy, 13)) {
        features.push({ geometry, properties: r.props, tile, ...extra });
      }
    }
  });
  // Bridges first, as the controller queries them.
  features.sort((a, b) => Number(a.approach === true) - Number(b.approach === true));
  // Ground network: a 2 km grid of 2-lane edges (60 x 40), plus one edge along each road above.
  const edges: MatchEdge[] = [];
  for (let gx = 0; gx < 60; gx += 1) {
    for (let gy = 0; gy < 40; gy += 1) {
      const x = -1000 + gx * 34;
      const y = -1000 + gy * 50;
      edges.push({
        id: `g${String(gx)}_${String(gy)}`,
        coords: lngLat([
          [x, y],
          [x + 34, y],
        ]),
        laneCount: 2,
      });
    }
  }
  roads.forEach((r, i) => {
    edges.push({ id: `deck${String(i)}`, coords: lngLat(r.xy), laneCount: 2 });
  });
  return { features, edges, roads };
}

function timeIt(fn: () => void, runs: number): number {
  const times: number[] = [];
  for (let k = 0; k < runs; k += 1) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)] as number;
}

describe('bridge bench (synthetic Zona Río set)', () => {
  it('builds the model, the meshes and a cheap height lookup', () => {
    const { features, edges, roads } = syntheticSet();
    const build = () => buildBridgeModel({ features, edges, frame: FRAME, zoom: 16 });
    const model = build();
    const baseline = chainBaseline(model, null);
    const meshInput = {
      frame: FRAME,
      decks: model.decks,
      profiles: model.profiles,
      lifts: [...model.lifts.values()],
      baseline,
      chainIndex: model.decks.map((_, i) => i),
      ground: () => 0,
      isWater: (p: XY) => Math.abs(p[1] - 0.4 * p[0]) < 55,
      step: 3,
      sun: [-0.29, -0.5, 0.82] as const,
    };
    const meshes = buildBridgeMeshes(meshInput);
    const field = modelHeightField(model, baseline, 1);

    // Structure: every bridge road is one chain (duplicates and tile cuts merged), every slip road
    // that joins a bridge is an approach.
    const bridges = roads.filter((r) => r.approach !== true).length;
    expect(model.chains.length - model.stats.approaches).toBe(bridges);
    expect(model.stats.approaches).toBe(10);
    expect(model.stats.capped).toBe(false);
    // Every deck edge is lifted (and the grid edges that lie on the y = 500 viaduct too).
    expect(roads.every((_, i) => model.lifts.has(`deck${String(i)}`))).toBe(true);

    // Vehicles: 2,000 positions, half on decks, half on the ground grid.
    const probes: { p: [number, number]; h: number }[] = [];
    for (let k = 0; k < 2000; k += 1) {
      if (k % 2 === 0) {
        const r = roads[k % roads.length] as Road;
        const q = r.xy[Math.floor(r.xy.length / 2)] as XY;
        const n = r.xy[Math.floor(r.xy.length / 2) + 1] ?? q;
        probes.push({
          p: toLngLat(FRAME, q),
          h: (Math.atan2(n[0] - q[0], n[1] - q[1]) * 180) / Math.PI,
        });
      } else {
        probes.push({
          p: toLngLat(FRAME, [-1000 + (k % 60) * 34 + 17, -1000 + (k % 40) * 50]),
          h: 90,
        });
      }
    }
    let lifted = 0;
    for (const v of probes) if (field.zAt(v.p, v.h, 0) > 0) lifted += 1;
    expect(lifted).toBeGreaterThan(500);

    if (process.env['BRIDGE_BENCH'] === '1') {
      const modelMs = timeIt(build, 9);
      const meshMs = timeIt(() => buildBridgeMeshes(meshInput), 9);
      const calls = 200;
      let sink = 0;
      const frameMs = timeIt(() => {
        for (let c = 0; c < calls; c += 1) {
          for (const v of probes) sink += field.zAt(v.p, v.h, 0);
        }
      }, 5);
      const nsPerCall = (frameMs * 1e6) / (calls * probes.length);
      // eslint-disable-next-line no-console -- opt-in bench output (BRIDGE_BENCH=1), never asserted
      console.info(
        JSON.stringify({
          features: features.length,
          edges: edges.length,
          chains: model.chains.length,
          approaches: model.stats.approaches,
          duplicatesDropped: model.stats.duplicatesDropped,
          matchedEdges: model.lifts.size,
          piers: meshes.stats.piers,
          triangles: meshes.stats.triangles,
          vertices: meshes.stats.vertices,
          modelMsMedian: Number(modelMs.toFixed(2)),
          meshMsMedian: Number(meshMs.toFixed(2)),
          zAtNsPerCall: Number(nsPerCall.toFixed(1)),
          zAtMsPer2000Vehicles: Number(((nsPerCall * 2000) / 1e6).toFixed(3)),
          liftedProbes: lifted,
          sink: sink > 0,
        }),
      );
    }
  });
});
