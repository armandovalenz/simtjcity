// Bridge mesh data (pure CPU buffers, no Three.js). Three merged categories, one draw call each:
// - concrete: deck fascia, underside, parapets and piers, lit, with vertex colours;
// - road: the deck top and the lifted lanes of matched network edges, drawn by the road shader;
// - shadow: a soft strip on the ground, offset away from the sun.
// Positions are WGS84 longitude, latitude and a height in metres; the layer converts them to scene
// metres once per build. Normals are east, north, up.
import type { BridgeChain } from './bridge-chains';
import { cumulative, pointAt, resample, toLngLat, type LocalFrame, type XY } from './bridge-geo';
import { LANE_WIDTH_METERS, liftOnEdge, type ChainBaseline, type EdgeLift } from './bridge-match';
import { profileHeight, type Profile } from './bridge-profile';

export const SHOULDER_METERS = 0.6;
export const PARAPET_THICKNESS_METERS = 0.35;
export const PARAPET_HEIGHT_METERS = 1.0;
/** Pier spacing over land and over water (hypotheses, visual only). */
export const PIER_SPACING_LAND_METERS = 32;
export const PIER_SPACING_WATER_METERS = 18;
/** Parapets reach full height once the deck is this high above the ground (metres). */
export const PARAPET_FADE_METERS = 1.5;
/** No pier where the clearance under the deck is below this. */
const PIER_MIN_CLEARANCE_METERS = 2.2;

// Concrete palette, tuned to the Building_Layer's warm light grey (#D9D4CC at ground level).
export const BRIDGE_COLORS = {
  parapet: '#DEDAD2',
  fasciaTop: '#CFCAC1',
  fasciaBottom: '#A7A299',
  underside: '#7E7A73',
  pierTop: '#BEB9AF',
  pierBottom: '#99948B',
} as const;

export interface DeckSpec {
  readonly chain: BridgeChain;
  readonly profile: Profile;
  /** Width of the carriageway on the deck (lanes from matched edges, else from the class). */
  readonly roadWidth: number;
  readonly lanes: number;
  /** A ground approach ramp: walls down to the ground, no piers. */
  readonly solid?: boolean;
}

export interface MeshInput {
  readonly frame: LocalFrame;
  readonly decks: readonly DeckSpec[];
  /** Chain profiles indexed like the chains the lifts point to. */
  readonly profiles: readonly Profile[];
  readonly lifts: readonly EdgeLift[];
  readonly baseline: ChainBaseline;
  /** Index of each deck's chain in `profiles` (the chain index). */
  readonly chainIndex: readonly number[];
  /** Ground height (terrain, exaggerated) at a position; 0 without terrain. */
  readonly ground: (lngLat: readonly [number, number]) => number;
  readonly isWater: (xy: XY) => boolean;
  /** Sample spacing along decks and lanes (metres); coarser at low zoom. */
  readonly step: number;
  /** Unit vector toward the sun (east, north, up). */
  readonly sun: readonly [number, number, number];
}

export interface LitBuffers {
  /** lng, lat, height per vertex. */
  readonly position: Float64Array;
  readonly normal: Float32Array;
  readonly color: Float32Array;
  readonly index: Uint32Array;
}

export interface RoadBuffers {
  readonly position: Float64Array;
  /** u metres along, v metres across (signed, left positive). */
  readonly uv: Float32Array;
  /** half road width, lanes, kind (0 deck top, 1 lifted lane), two-way (0 or 1). */
  readonly road: Float32Array;
  readonly index: Uint32Array;
}

export interface ShadowBuffers {
  readonly position: Float64Array;
  readonly alpha: Float32Array;
  readonly index: Uint32Array;
}

export interface BridgeMeshes {
  readonly concrete: LitBuffers;
  readonly road: RoadBuffers;
  readonly shadow: ShadowBuffers;
  readonly stats: {
    readonly decks: number;
    readonly piers: number;
    readonly liftedEdges: number;
    readonly triangles: number;
    readonly vertices: number;
  };
}

function hex(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

class Lit {
  readonly position: number[] = [];
  readonly normal: number[] = [];
  readonly color: number[] = [];
  readonly index: number[] = [];
  vertex(lng: number, lat: number, z: number, n: readonly number[], c: readonly number[]): number {
    this.position.push(lng, lat, z);
    this.normal.push(n[0] as number, n[1] as number, n[2] as number);
    this.color.push(c[0] as number, c[1] as number, c[2] as number);
    return this.position.length / 3 - 1;
  }
  quad(a: number, b: number, c: number, d: number): void {
    // a-b along one sample, c-d along the next: two triangles.
    this.index.push(a, b, c, b, d, c);
  }
}

export function deckHalfWidth(roadWidth: number): number {
  return roadWidth / 2 + SHOULDER_METERS + PARAPET_THICKNESS_METERS;
}

export function deckDepth(roadWidth: number): number {
  return 1.1 + 0.025 * roadWidth;
}

/** Pure. The three merged buffers for the given decks and lifted edges. */
export function buildBridgeMeshes(input: MeshInput): BridgeMeshes {
  const { frame } = input;
  const lit = new Lit();
  const roadPos: number[] = [];
  const roadUv: number[] = [];
  const roadAttr: number[] = [];
  const roadIdx: number[] = [];
  const shPos: number[] = [];
  const shAlpha: number[] = [];
  const shIdx: number[] = [];
  const cParapet = hex(BRIDGE_COLORS.parapet);
  const cTop = hex(BRIDGE_COLORS.fasciaTop);
  const cBottom = hex(BRIDGE_COLORS.fasciaBottom);
  const cUnder = hex(BRIDGE_COLORS.underside);
  const cPierTop = hex(BRIDGE_COLORS.pierTop);
  const cPierBottom = hex(BRIDGE_COLORS.pierBottom);
  const up = [0, 0, 1];
  const down = [0, 0, -1];
  const sunXY: [number, number] = [input.sun[0], input.sun[1]];
  const sunZ = Math.max(0.2, input.sun[2]);
  let piers = 0;

  input.decks.forEach((deck, d) => {
    const chainIdx = input.chainIndex[d] as number;
    const chain = deck.chain;
    const pts = resample(chain.xy, input.step, 400);
    if (pts.length < 2) return;
    const cum = cumulative(pts);
    const half = deckHalfWidth(deck.roadWidth);
    const inner = half - PARAPET_THICKNESS_METERS;
    const depth = deckDepth(deck.roadWidth);
    const twoWay = chain.oneway ? 0 : 1;
    const base = { lit: -1, road: roadPos.length / 3, shadow: shPos.length / 3 };
    const litStart = lit.position.length / 3;
    for (let k = 0; k < pts.length; k += 1) {
      const p = pts[k] as XY;
      const a = pts[Math.max(0, k - 1)] as XY;
      const b = pts[Math.min(pts.length - 1, k + 1)] as XY;
      const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const t: [number, number] = [(b[0] - a[0]) / tl, (b[1] - a[1]) / tl];
      const nrm: [number, number] = [-t[1], t[0]];
      const s = cum[k] as number;
      const g = input.ground(toLngLat(frame, p));
      const h = input.baseline(chainIdx, s) + profileHeight(deck.profile, s);
      const rise = Math.max(0, h - g);
      // Parapets grow out of the ground with the deck instead of standing on it at a ground joint.
      const top = h + PARAPET_HEIGHT_METERS * Math.min(1, rise / PARAPET_FADE_METERS);
      const bottom = deck.solid === true ? g - 0.3 : Math.max(h - depth, g);
      const at = (off: number): [number, number] =>
        toLngLat(frame, [p[0] + nrm[0] * off, p[1] + nrm[1] * off]);
      for (const side of [1, -1] as const) {
        const nIn = [-nrm[0] * side, -nrm[1] * side, 0];
        const nOut = [nrm[0] * side, nrm[1] * side, 0];
        const pi = at(inner * side);
        const po = at(half * side);
        lit.vertex(pi[0], pi[1], h, nIn, cParapet);
        lit.vertex(pi[0], pi[1], top, nIn, cParapet);
        lit.vertex(pi[0], pi[1], top, up, cParapet);
        lit.vertex(po[0], po[1], top, up, cParapet);
        lit.vertex(po[0], po[1], top, nOut, cTop);
        lit.vertex(po[0], po[1], bottom, nOut, cBottom);
      }
      const ul = at(half);
      const ur = at(-half);
      lit.vertex(ul[0], ul[1], bottom, down, cUnder);
      lit.vertex(ur[0], ur[1], bottom, down, cUnder);
      // Deck top: the road shader paints the carriageway and the concrete shoulders.
      const rl = at(inner);
      const rr = at(-inner);
      roadPos.push(rl[0], rl[1], h, rr[0], rr[1], h);
      roadUv.push(s, inner, s, -inner);
      roadAttr.push(
        deck.roadWidth / 2,
        deck.lanes,
        0,
        twoWay,
        deck.roadWidth / 2,
        deck.lanes,
        0,
        twoWay,
      );
      // Shadow: offset away from the sun by the height, fading with height.
      const shift = (rise * 0.6) / sunZ;
      const cx = p[0] - sunXY[0] * shift;
      const cy = p[1] - sunXY[1] * shift;
      const alpha = 0.3 * Math.min(1, rise / 3) * (1 / (1 + rise / 40));
      for (const off of [half + 1.4, half * 0.6, -half * 0.6, -(half + 1.4)]) {
        const q = toLngLat(frame, [cx + nrm[0] * off, cy + nrm[1] * off]);
        shPos.push(q[0], q[1], g + 0.12);
        shAlpha.push(Math.abs(off) > half ? 0 : alpha);
      }
    }
    base.lit = litStart;
    const PER = 14;
    for (let k = 0; k + 1 < pts.length; k += 1) {
      const v0 = base.lit + k * PER;
      const v1 = v0 + PER;
      for (const off of [0, 6]) {
        lit.quad(v0 + off, v0 + off + 1, v1 + off, v1 + off + 1); // inner face
        lit.quad(v0 + off + 2, v0 + off + 3, v1 + off + 2, v1 + off + 3); // parapet top
        lit.quad(v0 + off + 4, v0 + off + 5, v1 + off + 4, v1 + off + 5); // fascia
      }
      lit.quad(v0 + 12, v0 + 13, v1 + 12, v1 + 13); // underside
      const r0 = base.road + 2 * k;
      roadIdx.push(r0, r0 + 1, r0 + 2, r0 + 1, r0 + 3, r0 + 2);
      const s0 = base.shadow + 4 * k;
      for (let q = 0; q < 3; q += 1) {
        shIdx.push(s0 + q, s0 + q + 1, s0 + q + 4, s0 + q + 1, s0 + q + 5, s0 + q + 4);
      }
    }
    // Piers at regular spacing, closer over water, only where there is clearance under the deck.
    const pierHalfAcross = Math.max(1, half - 1.6);
    const pierHalfAlong = 0.6;
    let s = 0;
    const total = cum[cum.length - 1] as number;
    while (deck.solid !== true && s < total) {
      const { p, t } = pointAt(pts, cum, s);
      const water = input.isWater(p);
      const spacing = water ? PIER_SPACING_WATER_METERS : PIER_SPACING_LAND_METERS;
      if (s === 0) {
        s = spacing / 2;
        continue;
      }
      const g = input.ground(toLngLat(frame, p));
      const h = input.baseline(chainIdx, s) + profileHeight(deck.profile, s);
      const z1 = h - depth;
      if (z1 - g >= PIER_MIN_CLEARANCE_METERS && total - s > 4) {
        piers += 1;
        const n: [number, number] = [-t[1], t[0]];
        const corner = (ka: number, kn: number): [number, number] =>
          toLngLat(frame, [
            p[0] + t[0] * ka * pierHalfAlong + n[0] * kn * pierHalfAcross,
            p[1] + t[1] * ka * pierHalfAlong + n[1] * kn * pierHalfAcross,
          ]);
        const faces: [[number, number], [number, number], number[]][] = [
          [
            [1, 1],
            [1, -1],
            [t[0], t[1], 0],
          ],
          [
            [-1, -1],
            [-1, 1],
            [-t[0], -t[1], 0],
          ],
          [
            [-1, 1],
            [1, 1],
            [n[0], n[1], 0],
          ],
          [
            [1, -1],
            [-1, -1],
            [-n[0], -n[1], 0],
          ],
        ];
        for (const [ca, cb, normal] of faces) {
          const a = corner(ca[0], ca[1]);
          const b = corner(cb[0], cb[1]);
          const i0 = lit.vertex(a[0], a[1], z1, normal, cPierTop);
          lit.vertex(b[0], b[1], z1, normal, cPierTop);
          lit.vertex(a[0], a[1], g - 0.3, normal, cPierBottom);
          lit.vertex(b[0], b[1], g - 0.3, normal, cPierBottom);
          lit.quad(i0, i0 + 1, i0 + 2, i0 + 3);
        }
      }
      s += spacing;
    }
  });

  // Lifted lanes: every matched edge, whole, so its approaches stay continuous with the deck.
  for (const lift of input.lifts) {
    const n = lift.xy.length;
    if (n < 2) continue;
    const half = (lift.laneCount * LANE_WIDTH_METERS) / 2;
    const base = roadPos.length / 3;
    for (let k = 0; k < n; k += 1) {
      const p = lift.xy[k] as XY;
      const a = lift.xy[Math.max(0, k - 1)] as XY;
      const b = lift.xy[Math.min(n - 1, k + 1)] as XY;
      const tl = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nrm: [number, number] = [-(b[1] - a[1]) / tl, (b[0] - a[0]) / tl];
      const along = lift.cum[k] as number;
      const g = input.ground(toLngLat(frame, p));
      const z = liftOnEdge(lift, along, input.profiles, input.baseline);
      const h = z === null ? g : Math.max(g, z);
      const l = toLngLat(frame, [p[0] + nrm[0] * half, p[1] + nrm[1] * half]);
      const r = toLngLat(frame, [p[0] - nrm[0] * half, p[1] - nrm[1] * half]);
      roadPos.push(l[0], l[1], h, r[0], r[1], h);
      roadUv.push(along, half, along, -half);
      roadAttr.push(half, lift.laneCount, 1, 0, half, lift.laneCount, 1, 0);
    }
    for (let k = 0; k + 1 < n; k += 1) {
      const r0 = base + 2 * k;
      roadIdx.push(r0, r0 + 1, r0 + 2, r0 + 1, r0 + 3, r0 + 2);
    }
  }

  const triangles = (lit.index.length + roadIdx.length + shIdx.length) / 3;
  const vertices = (lit.position.length + roadPos.length + shPos.length) / 3;
  return {
    concrete: {
      position: Float64Array.from(lit.position),
      normal: Float32Array.from(lit.normal),
      color: Float32Array.from(lit.color),
      index: Uint32Array.from(lit.index),
    },
    road: {
      position: Float64Array.from(roadPos),
      uv: Float32Array.from(roadUv),
      road: Float32Array.from(roadAttr),
      index: Uint32Array.from(roadIdx),
    },
    shadow: {
      position: Float64Array.from(shPos),
      alpha: Float32Array.from(shAlpha),
      index: Uint32Array.from(shIdx),
    },
    stats: {
      decks: input.decks.length,
      piers,
      liftedEdges: input.lifts.length,
      triangles,
      vertices,
    },
  };
}
