// Bridge chains (pure). The basemap's vector tiles (OpenMapTiles schema, `transportation` layer)
// carry `brunnel = 'bridge'`, `layer`, `ramp` and `class` per road piece. A bridge reaches us cut
// into pieces: once per tile it crosses (with each tile's buffer overlapping its neighbour), and
// again from a parent tile while children load. This module turns those pieces into bridge chains:
// clipped to their own tile, deduplicated across tiles and zooms, merged end to end when they share
// an endpoint and a layer, simplified and capped. No tile is copied or kept: the input is what
// `querySourceFeatures` returns for the current extent, and the output is geometry in memory only.
import {
  clipPolyline,
  cumulative,
  dist,
  projectOnSegment,
  resample,
  simplify,
  tileBounds,
  toLngLat,
  toXY,
  type LocalFrame,
  type XY,
} from './bridge-geo';

/** Road classes of the OpenMapTiles `transportation` layer that get a deck. Paths and rail do not. */
export const DECK_ROAD_CLASSES: ReadonlySet<string> = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'minor',
  'service',
  'busway',
]);

/** Bounds of the model (hypotheses: the Zona Río extent holds tens of bridges, not hundreds). */
export const BRIDGE_LIMITS = {
  maxFeatures: 6000,
  maxChains: 400,
  maxVerticesPerChain: 400,
  maxTotalVertices: 24_000,
} as const;

/** Two piece ends this close are one joint (metres). */
export const JOINT_SNAP_METERS = 1.5;
/** A sample this close to an accepted piece of the same layer and class is a duplicate (metres). */
export const DUPLICATE_METERS = 1.25;
const DUPLICATE_SAMPLE_METERS = 2;
const MIN_RUN_METERS = 3;
const MIN_DUPLICATE_STRETCH_METERS = 12;

export interface RawBridgeFeature {
  readonly geometry: { readonly type: string; readonly coordinates: unknown };
  readonly properties: Readonly<Record<string, unknown>> | null;
  /** The tile the feature came from (MapLibre's `_z/_x/_y`), when known: pieces are clipped to it. */
  readonly tile?: { readonly z: number; readonly x: number; readonly y: number };
  /**
   * A ground slip road (`ramp = 1`, not a bridge or tunnel) queried as a possible approach: it
   * carries the slope down from a flyover ramp's end (see `bridge-approach.ts`).
   */
  readonly approach?: boolean;
}

export interface BridgePiece {
  readonly layer: number;
  /** A ground ramp piece (an approach candidate), never merged with bridge pieces. */
  readonly approach: boolean;
  readonly cls: string;
  readonly ramp: boolean;
  readonly oneway: boolean;
  readonly name: string | null;
  readonly z: number;
  readonly xy: readonly XY[];
  /** The first or last vertex was made by clipping to the tile: the bridge goes on in the next tile. */
  readonly cutStart: boolean;
  readonly cutEnd: boolean;
}

export interface BridgeChain {
  /** Stable for the same geometry: layer and the rounded WGS84 ends, direction independent. */
  readonly id: string;
  /** OSM `layer`, at least 1. */
  readonly layer: number;
  readonly cls: string;
  readonly ramp: boolean;
  readonly oneway: boolean;
  readonly name: string | null;
  readonly xy: readonly XY[];
  readonly cum: readonly number[];
  readonly length: number;
  /** An end cut by the edge of the loaded tiles (no tile beyond it answered): not a ground joint. */
  readonly openStart: boolean;
  readonly openEnd: boolean;
  /** A ground slip-road approach (solid ramp, no piers), not an OSM bridge. */
  readonly approach: boolean;
}

export interface ChainStats {
  readonly features: number;
  readonly pieces: number;
  readonly duplicatesDropped: number;
  readonly chains: number;
  readonly vertices: number;
  /** True when a limit dropped chains or vertices. */
  readonly capped: boolean;
}

export interface ChainOptions {
  /** Map zoom: below 15 the chains are simplified harder. */
  readonly zoom: number;
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function asLines(geometry: RawBridgeFeature['geometry']): (readonly [number, number])[][] {
  const valid = (line: unknown): line is (readonly [number, number])[] =>
    Array.isArray(line) &&
    line.every((p) => Array.isArray(p) && p.length >= 2 && finite(p[0]) && finite(p[1]));
  if (geometry.type === 'LineString')
    return valid(geometry.coordinates) ? [geometry.coordinates] : [];
  if (geometry.type === 'MultiLineString' && Array.isArray(geometry.coordinates)) {
    return (geometry.coordinates as unknown[]).filter(valid);
  }
  return [];
}

/** OSM `layer` as an integer; bridges without one are level 1. */
export function parseLayer(value: unknown): number {
  const n = typeof value === 'string' ? Number(value) : value;
  return finite(n) ? Math.max(1, Math.round(n)) : 1;
}

/** Pure. Tile features to plane pieces: road classes only, clipped to their own tile. */
export function normalizePieces(
  raw: readonly RawBridgeFeature[],
  frame: LocalFrame,
): BridgePiece[] {
  const out: BridgePiece[] = [];
  for (const f of raw.slice(0, BRIDGE_LIMITS.maxFeatures)) {
    const p = f.properties ?? {};
    const approach = f.approach === true;
    const ramp = p['ramp'] === 1 || p['ramp'] === '1' || p['ramp'] === true;
    if (approach) {
      if (!ramp || p['brunnel'] === 'bridge' || p['brunnel'] === 'tunnel') continue;
    } else if (p['brunnel'] !== undefined && p['brunnel'] !== 'bridge') continue;
    const cls = typeof p['class'] === 'string' ? p['class'] : '';
    if (!DECK_ROAD_CLASSES.has(cls)) continue;
    const name =
      typeof p['name'] === 'string' && p['name'] !== ''
        ? p['name']
        : typeof p['ref'] === 'string' && p['ref'] !== ''
          ? p['ref']
          : null;
    const base = {
      layer: parseLayer(p['layer']),
      approach,
      cls,
      ramp,
      oneway: p['oneway'] === 1 || p['oneway'] === -1 || p['oneway'] === '1',
      name,
      z: f.tile?.z ?? 0,
    };
    let box: { minX: number; minY: number; maxX: number; maxY: number } | null = null;
    if (f.tile !== undefined) {
      const [w, s, e, n] = tileBounds(f.tile.z, f.tile.x, f.tile.y);
      const a = toXY(frame, [w, s]);
      const b = toXY(frame, [e, n]);
      box = { minX: a[0], minY: a[1], maxX: b[0], maxY: b[1] };
    }
    for (const line of asLines(f.geometry)) {
      const xy = line.map((q) => toXY(frame, q));
      const runs = box === null ? [xy] : clipPolyline(xy, box);
      const first = xy[0] as XY;
      const last = xy[xy.length - 1] as XY;
      for (const run of runs) {
        if (run.length >= 2 && (cumulative(run)[run.length - 1] as number) > 0.5) {
          out.push({
            ...base,
            xy: run,
            cutStart: dist(run[0] as XY, first) > 0.05,
            cutEnd: dist(run[run.length - 1] as XY, last) > 0.05,
          });
        }
      }
    }
  }
  return out;
}

/** Uniform grid over segments, keyed by a group string. */
class SegmentGrid {
  private readonly cells = new Map<string, { key: string; a: XY; b: XY }[]>();
  constructor(private readonly cell: number) {}
  private k(ix: number, iy: number): string {
    return `${String(ix)},${String(iy)}`;
  }
  add(key: string, a: XY, b: XY): void {
    const c = this.cell;
    const x0 = Math.floor(Math.min(a[0], b[0]) / c);
    const x1 = Math.floor(Math.max(a[0], b[0]) / c);
    const y0 = Math.floor(Math.min(a[1], b[1]) / c);
    const y1 = Math.floor(Math.max(a[1], b[1]) / c);
    for (let ix = x0; ix <= x1; ix += 1) {
      for (let iy = y0; iy <= y1; iy += 1) {
        const id = this.k(ix, iy);
        let list = this.cells.get(id);
        if (list === undefined) {
          list = [];
          this.cells.set(id, list);
        }
        list.push({ key, a, b });
      }
    }
  }
  near(key: string, p: XY, radius: number): boolean {
    const c = this.cell;
    const r2 = radius * radius;
    for (let ix = Math.floor((p[0] - radius) / c); ix <= Math.floor((p[0] + radius) / c); ix += 1) {
      for (
        let iy = Math.floor((p[1] - radius) / c);
        iy <= Math.floor((p[1] + radius) / c);
        iy += 1
      ) {
        for (const s of this.cells.get(this.k(ix, iy)) ?? []) {
          if (s.key === key && projectOnSegment(p, s.a, s.b).d2 <= r2) return true;
        }
      }
    }
    return false;
  }
}

/**
 * Pure. Drops what another tile already gave: pieces are taken highest zoom first, longest first,
 * and the samples of a piece that lie on an accepted piece of the same layer and class are removed.
 * Whatever is left in runs of at least 3 m is kept.
 */
export function dedupePieces(pieces: readonly BridgePiece[]): {
  pieces: BridgePiece[];
  dropped: number;
} {
  const order = pieces
    .map((p, i) => ({ p, i, len: cumulative(p.xy)[p.xy.length - 1] as number }))
    .sort((a, b) => b.p.z - a.p.z || b.len - a.len || a.i - b.i);
  const grid = new SegmentGrid(8);
  const kept: BridgePiece[] = [];
  let dropped = 0;
  const accept = (piece: BridgePiece): void => {
    kept.push(piece);
    const key = `${String(piece.layer)}|${piece.cls}|${piece.approach ? 'a' : 'b'}`;
    for (let i = 0; i + 1 < piece.xy.length; i += 1) {
      grid.add(key, piece.xy[i] as XY, piece.xy[i + 1] as XY);
    }
  };
  for (const { p, len } of order) {
    const key = `${String(p.layer)}|${p.cls}|${p.approach ? 'a' : 'b'}`;
    const samples = resample(p.xy, DUPLICATE_SAMPLE_METERS, 600);
    const covered = samples.map((s) => grid.near(key, s, DUPLICATE_METERS));
    // A short covered stretch is a joint or a fork, not a copy: only long overlaps are duplicates.
    for (let i = 0; i < samples.length;) {
      if (covered[i] !== true) {
        i += 1;
        continue;
      }
      let j = i;
      while (j + 1 < samples.length && covered[j + 1] === true) j += 1;
      const whole = i === 0 && j === samples.length - 1;
      if (!whole && (j - i) * DUPLICATE_SAMPLE_METERS < MIN_DUPLICATE_STRETCH_METERS) {
        for (let q = i; q <= j; q += 1) covered[q] = false;
      }
      i = j + 1;
    }
    const coveredCount = covered.filter(Boolean).length;
    if (coveredCount === 0) {
      accept(p);
      continue;
    }
    if (coveredCount === samples.length || len < MIN_RUN_METERS) {
      dropped += 1;
      continue;
    }
    // Partly covered: keep the uncovered runs, each reaching one sample into the covered part so
    // the run still touches the piece it continues.
    let start = -1;
    for (let i = 0; i <= samples.length; i += 1) {
      const free = i < samples.length && covered[i] === false;
      if (free && start < 0) start = i;
      if (!free && start >= 0) {
        const from = Math.max(0, start - 1);
        const to = Math.min(samples.length, i + 1);
        const run = samples.slice(from, to);
        if ((cumulative(run)[run.length - 1] as number) >= MIN_RUN_METERS) {
          accept({
            ...p,
            xy: simplify(run, 0.05),
            cutStart: from === 0 && p.cutStart,
            cutEnd: to === samples.length && p.cutEnd,
          });
        }
        start = -1;
      }
    }
  }
  return { pieces: kept, dropped };
}

/** Union-find over piece ends. */
function clusterEnds(points: readonly XY[], snap: number): number[] {
  const parent = points.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] as number;
    let c = i;
    while (parent[c] !== r) {
      const next = parent[c] as number;
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const cells = new Map<string, number[]>();
  const key = (ix: number, iy: number): string => `${String(ix)},${String(iy)}`;
  points.forEach((p, i) => {
    const ix = Math.floor(p[0] / snap);
    const iy = Math.floor(p[1] / snap);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (const j of cells.get(key(ix + dx, iy + dy)) ?? []) {
          if (dist(p, points[j] as XY) <= snap) parent[find(i)] = find(j);
        }
      }
    }
    const k = key(ix, iy);
    const list = cells.get(k);
    if (list === undefined) cells.set(k, [i]);
    else list.push(i);
  });
  return points.map((_, i) => find(i));
}

function roundKey(frame: LocalFrame, p: XY): string {
  const [lng, lat] = toLngLat(frame, p);
  return `${lng.toFixed(5)},${lat.toFixed(5)}`;
}

/** Stable chain id: kind, layer and the rounded WGS84 ends, direction independent. */
export function chainIdOf(
  frame: LocalFrame,
  layer: number,
  approach: boolean,
  line: readonly XY[],
): string {
  const a = roundKey(frame, line[0] as XY);
  const b = roundKey(frame, line[line.length - 1] as XY);
  return `${approach ? 'a' : ''}${String(layer)}:${a < b ? `${a}:${b}` : `${b}:${a}`}`;
}

/**
 * Pure. Merges pieces that meet end to end on the same layer into chains. A joint where more than
 * two pieces of one layer meet (a fork) ends the chains there; pieces of different layers never merge.
 */
export function mergeChains(
  pieces: readonly BridgePiece[],
  frame: LocalFrame,
  o: ChainOptions,
): { chains: BridgeChain[]; capped: boolean } {
  const ends: XY[] = [];
  for (const p of pieces) ends.push(p.xy[0] as XY, p.xy[p.xy.length - 1] as XY);
  const node = clusterEnds(ends, JOINT_SNAP_METERS);
  // For each node and layer, the piece ends there.
  const at = new Map<string, number[]>();
  node.forEach((n, endIndex) => {
    const piece = pieces[endIndex >> 1] as BridgePiece;
    const k = `${String(n)}|${String(piece.layer)}|${piece.approach ? 'a' : 'b'}`;
    const list = at.get(k);
    if (list === undefined) at.set(k, [endIndex]);
    else list.push(endIndex);
  });
  // link[endIndex] = the other piece end this one continues into, or -1.
  const link = new Int32Array(ends.length).fill(-1);
  for (const list of at.values()) {
    if (list.length !== 2) continue;
    const [a, b] = list as [number, number];
    if (a >> 1 === b >> 1) continue;
    link[a] = b;
    link[b] = a;
  }
  const used = new Uint8Array(pieces.length);
  const walk = (startPiece: number, startEnd: number): BridgeChain | null => {
    // Walk from the free end `startEnd` (0 = first vertex) of `startPiece`.
    const parts: { piece: number; reversed: boolean }[] = [];
    let piece = startPiece;
    let entry = startEnd;
    while (used[piece] === 0) {
      used[piece] = 1;
      parts.push({ piece, reversed: entry === 1 });
      const exitEnd = 2 * piece + (entry === 0 ? 1 : 0);
      const next = link[exitEnd] as number;
      if (next < 0) break;
      piece = next >> 1;
      entry = next & 1;
    }
    const xy: XY[] = [];
    let longest = -1;
    let main = pieces[startPiece] as BridgePiece;
    let rampLength = 0;
    let total = 0;
    let oneway = true;
    const firstPart = parts[0] as { piece: number; reversed: boolean };
    const lastPart = parts[parts.length - 1] as { piece: number; reversed: boolean };
    const fp = pieces[firstPart.piece] as BridgePiece;
    const lp = pieces[lastPart.piece] as BridgePiece;
    const openStart = firstPart.reversed ? fp.cutEnd : fp.cutStart;
    const openEnd = lastPart.reversed ? lp.cutStart : lp.cutEnd;
    for (const part of parts) {
      const p = pieces[part.piece] as BridgePiece;
      const line = part.reversed ? [...p.xy].reverse() : p.xy;
      xy.push(...(xy.length === 0 ? line : line.slice(1)));
      const len = cumulative(p.xy)[p.xy.length - 1] as number;
      total += len;
      if (p.ramp) rampLength += len;
      if (!p.oneway) oneway = false;
      if (len > longest) {
        longest = len;
        main = p;
      }
    }
    const tolerance = o.zoom < 14 ? 2 : o.zoom < 16 ? 0.6 : 0.2;
    let line = simplify(xy, tolerance);
    for (let t = tolerance * 2; line.length > BRIDGE_LIMITS.maxVerticesPerChain; t *= 2) {
      line = simplify(xy, t);
    }
    if (line.length < 2) return null;
    const cum = cumulative(line);
    const length = cum[cum.length - 1] as number;
    if (length < 1) return null;
    return {
      id: chainIdOf(frame, main.layer, main.approach, line),
      layer: main.layer,
      approach: main.approach,
      cls: main.cls,
      ramp: rampLength > total / 2,
      oneway,
      name: main.name,
      xy: line,
      cum,
      length,
      openStart,
      openEnd,
    };
  };
  const chains: BridgeChain[] = [];
  // Open chains first (from a free end), then whatever is left is a loop.
  for (let i = 0; i < pieces.length; i += 1) {
    if (used[i] === 1) continue;
    if (link[2 * i] === -1) {
      const c = walk(i, 0);
      if (c !== null) chains.push(c);
    } else if (link[2 * i + 1] === -1) {
      const c = walk(i, 1);
      if (c !== null) chains.push(c);
    }
  }
  for (let i = 0; i < pieces.length; i += 1) {
    if (used[i] === 0) {
      const c = walk(i, 0);
      if (c !== null) chains.push(c);
    }
  }
  // Caps: bridges before approach candidates, then longest first, deterministic on ties.
  chains.sort(
    (x, y) =>
      Number(x.approach) - Number(y.approach) ||
      y.length - x.length ||
      (x.id < y.id ? -1 : x.id > y.id ? 1 : 0),
  );
  const kept: BridgeChain[] = [];
  const seen = new Set<string>();
  let vertices = 0;
  let capped = false;
  for (const c of chains) {
    if (seen.has(c.id)) continue;
    if (
      kept.length >= BRIDGE_LIMITS.maxChains ||
      vertices + c.xy.length > BRIDGE_LIMITS.maxTotalVertices
    ) {
      capped = true;
      continue;
    }
    seen.add(c.id);
    kept.push(c);
    vertices += c.xy.length;
  }
  return { chains: kept, capped };
}

/** Pure. Raw tile features to bridge chains, with the counts the measurement reports. */
export function buildBridgeChains(
  raw: readonly RawBridgeFeature[],
  frame: LocalFrame,
  o: ChainOptions,
): { chains: BridgeChain[]; stats: ChainStats } {
  const pieces = normalizePieces(raw, frame);
  const { pieces: unique, dropped } = dedupePieces(pieces);
  const { chains, capped } = mergeChains(unique, frame, o);
  return {
    chains,
    stats: {
      features: raw.length,
      pieces: pieces.length,
      duplicatesDropped: dropped,
      chains: chains.length,
      vertices: chains.reduce((n, c) => n + c.xy.length, 0),
      capped: capped || raw.length > BRIDGE_LIMITS.maxFeatures,
    },
  };
}

/** Order-independent signature of a chain set: the model is rebuilt only when it changes. */
export function chainSetKey(chains: readonly BridgeChain[]): string {
  return chains
    .map((c) => `${c.id}#${String(c.xy.length)}#${c.length.toFixed(0)}`)
    .sort()
    .join('|');
}
