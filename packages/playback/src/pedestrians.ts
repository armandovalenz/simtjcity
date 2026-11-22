// Ambient pedestrians (Requirement 23). Decorative figures walking along the sidewalks artifact
// when the network revision has one (23.5), else along the roads artifact (A-34). They are a pure function of the `runId`, the roads geometry and the
// Pedestrian_Time, and read no traffic data of any kind (23.7, 23.8): this module imports
// no vehicle, clock or summary module, enforced by the isolation lint of `eslint.config.js`.
import {
  MAX_AMBIENT_PEDESTRIANS,
  PEDESTRIANS_PER_KILOMETER,
  PEDESTRIAN_MIN_EDGE_METERS,
  PEDESTRIAN_SIDEWALK_OFFSET_METERS,
  PEDESTRIAN_STRIDE_METERS,
  PEDESTRIAN_WALK_SPEED_MPS,
} from './constants.js';
import type { LngLat } from './height.js';
import {
  appearanceFor,
  awaySideOf,
  pickPeopleSubset,
  type PedestrianAppearance,
  type PersonData,
} from './pedestrian-appearance.js';

/** The part of a road edge a pedestrian path needs. */
export interface PedestrianEdge {
  id: string;
  coords: readonly LngLat[];
}

/**
 * A sidewalk line of the sidewalks artifact (features of kind `sidewalk` only). Crossings are not
 * an input: figures never walk across a road, so nothing here can invent a crossing (23.5).
 */
export interface PedestrianSidewalk {
  id: string;
  coords: readonly LngLat[];
  source: SidewalkLineSource;
}
/** Where a sidewalk line comes from (`SidewalkSource` of the contract, copied to keep this module free of imports). */
export type SidewalkLineSource = 'OSM_FOOTWAY' | 'OSM_SIDEWALK_TAG' | 'DERIVED_OFFSET';
/** What a path was built from. `CENTERLINE_OFFSET` is the A-34 fallback. */
export type PedestrianPathSource = SidewalkLineSource | 'CENTERLINE_OFFSET';
/** Whether the plan walks sidewalk lines or the A-34 centerline fallback. */
export type PedestrianBasis = 'SIDEWALKS' | 'CENTERLINE_FALLBACK';
export interface PedestrianPath {
  /** Index of the seeded figure stream that produced the path. */
  index: number;
  /** The road edge (fallback) or the sidewalk feature the path follows. */
  featureId: string;
  source: PedestrianPathSource;
  /** The walked polyline, `[longitude, latitude]`. */
  points: readonly LngLat[];
  cumulativeMeters: Float64Array;
  lengthMeters: number;
  startMeters: number;
  walkSpeedMps: number;
  heightScale: number;
  /** Distance of one walk cycle in metres: the phase follows the distance walked (25.5). */
  strideMeters: number;
  /** Which side of the forward direction faces away from the road: +1 right, -1 left (25.8). */
  awaySide: 1 | -1;
  /** The people model, tints and dog flag of the figure (25.4, 25.7). */
  appearance: PedestrianAppearance | null;
}

export interface PedestrianPlan {
  seed: number;
  count: number;
  /** `SIDEWALKS` when a usable sidewalk set was given, else the A-34 fallback. */
  basis: PedestrianBasis;
  /**
   * True when any figure walks a line whose position is not a mapped footway: the fallback, or a
   * `DERIVED_OFFSET` or `OSM_SIDEWALK_TAG` sidewalk. The view then says positions are approximate.
   */
  approximate: boolean;
  paths: readonly PedestrianPath[];
  /** The people models this run uses (25.4): load these and no others. */
  people: readonly PersonData[];
  /** Figures that walk a dog, counted apart from the people (25.7). */
  dogCount: number;
}

export interface PedestrianState {
  index: number;
  lon: number;
  lat: number;
  headingDeg: number;
  /** Walk-cycle phase in [0, 1). */
  cycle: number;
  heightScale: number;
  /** True while the figure walks the path forward, false on the way back (25.8). */
  forward: boolean;
  /** Distance walked since time 0 in metres, for the gait phase of a dog (25.9). */
  distanceMeters: number;
}

const M_PER_DEG_LAT = 111_320;

/** 32-bit FNV-1a over the UTF-8 bytes of `runId`. */
export function pedestrianSeed(runId: string): number {
  let h = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(runId)) {
    h ^= byte;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function mixHash(seed: number, index: number): number {
  let h = (seed ^ Math.imul(index + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** A stream of numbers in [0, 1) for figure `index` (mulberry32 over a hash of both). */
export function seededRandom(seed: number, index: number): () => number {
  let a = mixHash(seed, index);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function planeFactors(lat: number): { mLon: number; mLat: number } {
  return { mLon: M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180), mLat: M_PER_DEG_LAT };
}

function dedupe(coords: readonly LngLat[]): LngLat[] {
  const pts: LngLat[] = [];
  for (const c of coords) {
    const last = pts[pts.length - 1];
    if (last === undefined || last[0] !== c[0] || last[1] !== c[1]) pts.push(c);
  }
  return pts;
}
function polylineLength(coords: readonly LngLat[]): number {
  if (coords.length < 2) return 0;
  const { mLon, mLat } = planeFactors((coords[0] as LngLat)[1]);
  let sum = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const a = coords[i - 1] as LngLat;
    const b = coords[i] as LngLat;
    sum += Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
  }
  return sum;
}

/**
 * Offsets a polyline sideways by `offsetMeters` (positive = right of travel) along the
 * averaged vertex normals, with the miter length clamped to twice the offset.
 */
function offsetPolyline(coords: readonly LngLat[], offsetMeters: number): LngLat[] {
  const pts = dedupe(coords);
  if (pts.length < 2) return pts;
  const { mLon, mLat } = planeFactors((pts[0] as LngLat)[1]);
  const x = pts.map((p) => p[0] * mLon);
  const y = pts.map((p) => p[1] * mLat);
  // Right-hand unit normal of each segment.
  const normals: [number, number][] = [];
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const dx = (x[i + 1] as number) - (x[i] as number);
    const dy = (y[i + 1] as number) - (y[i] as number);
    const len = Math.hypot(dx, dy) || 1;
    normals.push([dy / len, -dx / len]);
  }
  const out: LngLat[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    const prev = normals[Math.max(0, i - 1)] as [number, number];
    const next = normals[Math.min(normals.length - 1, i)] as [number, number];
    let nx = prev[0] + next[0];
    let ny = prev[1] + next[1];
    const nl = Math.hypot(nx, ny);
    let scale = 1;
    if (nl < 1e-9) {
      // A reversal: no sensible miter, use the incoming normal.
      nx = prev[0];
      ny = prev[1];
    } else {
      nx /= nl;
      ny /= nl;
      const cos = nx * prev[0] + ny * prev[1];
      scale = Math.min(2, 1 / Math.max(cos, 1e-9));
    }
    out.push([
      ((x[i] as number) + nx * offsetMeters * scale) / mLon,
      ((y[i] as number) + ny * offsetMeters * scale) / mLat,
    ]);
  }
  return out;
}

function cumulative(points: readonly LngLat[]): Float64Array {
  const out = new Float64Array(points.length);
  if (points.length === 0) return out;
  const { mLon, mLat } = planeFactors((points[0] as LngLat)[1]);
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1] as LngLat;
    const b = points[i] as LngLat;
    out[i] = (out[i - 1] as number) + Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat);
  }
  return out;
}

/**
 * Builds the figures of a run (23.3 to 23.6). Figure `i` draws everything from its own
 * seeded stream, so it is the same whatever the cap: a lower cap gives a prefix of the
 * paths of a higher cap.
 *
 * With `sidewalks` holding at least one line long enough, figures walk those lines as given
 * (no offset: the artifact already holds the sidewalk position). Otherwise, because the
 * argument is absent, empty or has no line long enough, they walk the road `edges` shifted
 * sideways by `offsetMeters` (A-34) and the plan says so in `basis`.
 */
export function planPedestrians(i: {
  runId: string;
  edges: readonly PedestrianEdge[];
  sidewalks?: readonly PedestrianSidewalk[];
  maxCount?: number;
  perKilometer?: number;
  offsetMeters?: number;
  walkSpeedMps?: number;
  minEdgeMeters?: number;
}): PedestrianPlan {
  const maxCount = Math.max(
    0,
    Math.min(MAX_AMBIENT_PEDESTRIANS, Math.floor(i.maxCount ?? MAX_AMBIENT_PEDESTRIANS)),
  );
  const perKilometer = i.perKilometer ?? PEDESTRIANS_PER_KILOMETER;
  const offsetMeters = i.offsetMeters ?? PEDESTRIAN_SIDEWALK_OFFSET_METERS;
  const explicitSpeed = i.walkSpeedMps;
  const minEdgeMeters = i.minEdgeMeters ?? PEDESTRIAN_MIN_EDGE_METERS;
  const seed = pedestrianSeed(i.runId);
  const people = pickPeopleSubset(seed);
  interface Line {
    id: string;
    coords: readonly LngLat[];
    source: PedestrianPathSource;
  }
  const eligibleOf = (lines: readonly Line[]): { line: Line; length: number }[] => {
    // Sorted over the feature IDs, so the pick never depends on the input order.
    const sorted = [...lines].sort(
      (a, b) =>
        cmp(a.id, b.id) ||
        a.coords.length - b.coords.length ||
        (a.coords[0]?.[0] ?? 0) - (b.coords[0]?.[0] ?? 0),
    );
    const out: { line: Line; length: number }[] = [];
    const seenIds = new Set<string>();
    for (const line of sorted) {
      if (seenIds.has(line.id)) continue;
      seenIds.add(line.id);
      const length = polylineLength(line.coords);
      if (Number.isFinite(length) && length >= minEdgeMeters) out.push({ line, length });
    }
    return out;
  };
  let basis: PedestrianBasis = 'SIDEWALKS';
  let eligible = eligibleOf(i.sidewalks ?? []);
  if (eligible.length === 0) {
    basis = 'CENTERLINE_FALLBACK';
    eligible = eligibleOf(
      i.edges.map((e) => ({ id: e.id, coords: e.coords, source: 'CENTERLINE_OFFSET' as const })),
    );
  }
  const cumulativeLengths: number[] = [];
  let total = 0;
  for (const e of eligible) {
    total += e.length;
    cumulativeLengths.push(total);
  }
  const target = Math.min(maxCount, Math.floor((total / 1000) * perKilometer));
  const paths: PedestrianPath[] = [];
  const done = (): PedestrianPlan => ({
    seed,
    count: paths.length,
    people,
    dogCount: paths.filter((p) => p.appearance?.dogWalker === true).length,
    basis,
    approximate: basis === 'CENTERLINE_FALLBACK' || paths.some((p) => p.source !== 'OSM_FOOTWAY'),
    paths,
  });
  if (target <= 0 || eligible.length === 0) return done();
  const attemptLimit = target * 4 + 16;
  for (let index = 0; index < attemptLimit && paths.length < target; index += 1) {
    const rng = seededRandom(seed, index);
    // Length-weighted pick by binary search over the cumulative length.
    const pickAt = rng() * total;
    let lo = 0;
    let hi = cumulativeLengths.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((cumulativeLengths[mid] as number) > pickAt) hi = mid;
      else lo = mid + 1;
    }
    const chosen = (eligible[lo] as (typeof eligible)[number]).line;
    // The side stream is drawn in both modes, so the other draws keep their place.
    const side = rng() < 0.5 ? 1 : -1;
    const startFraction = rng();
    const heightScale = 0.92 + 0.16 * rng();
    const points =
      basis === 'SIDEWALKS'
        ? dedupe(chosen.coords)
        : offsetPolyline(chosen.coords, side * offsetMeters);
    const cumulativeMeters = cumulative(points);
    const lengthMeters = cumulativeMeters[cumulativeMeters.length - 1] ?? 0;
    // A path that collapsed below the minimum is skipped; the next stream takes its place.
    if (points.length < 2 || !(lengthMeters >= minEdgeMeters)) continue;
    const appearance = appearanceFor(seed, index, people, heightScale);
    paths.push({
      index,
      featureId: chosen.id,
      source: chosen.source,
      points,
      cumulativeMeters,
      lengthMeters,
      startMeters: startFraction * lengthMeters,
      walkSpeedMps: explicitSpeed ?? appearance?.speedMps ?? PEDESTRIAN_WALK_SPEED_MPS,
      heightScale,
      strideMeters:
        explicitSpeed === undefined
          ? (appearance?.strideMeters ?? PEDESTRIAN_STRIDE_METERS)
          : PEDESTRIAN_STRIDE_METERS,
      awaySide: awaySideOf(chosen.id, chosen.source, side),
      appearance,
    });
  }
  return done();
}
/**
 * Writes the state of every figure at Pedestrian_Time `timeSeconds` into `out` (reusing
 * its objects) and returns the count. The figure walks its path forward and back (a
 * triangle wave over twice the path length). With `reducedMotion` the time is 0 (23.13).
 */
export function pedestrianStateAt(
  plan: PedestrianPlan,
  timeSeconds: number,
  reducedMotion: boolean,
  out: PedestrianState[],
): number {
  const t = reducedMotion || !Number.isFinite(timeSeconds) ? 0 : timeSeconds;
  for (let k = 0; k < plan.paths.length; k += 1) {
    const path = plan.paths[k] as PedestrianPath;
    const L = path.lengthMeters;
    const d = path.startMeters + path.walkSpeedMps * t;
    const period = 2 * L;
    const x = ((d % period) + period) % period;
    const forward = x <= L;
    const s = forward ? x : period - x;
    // Segment containing distance `s`.
    const cum = path.cumulativeMeters;
    let lo = 0;
    let hi = cum.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if ((cum[mid] as number) <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = path.points[lo] as LngLat;
    const b = path.points[lo + 1] as LngLat;
    const segLen = (cum[lo + 1] as number) - (cum[lo] as number);
    const f = segLen > 0 ? Math.min(1, Math.max(0, (s - (cum[lo] as number)) / segLen)) : 0;
    const { mLon, mLat } = planeFactors(a[1]);
    const bearing = (Math.atan2((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat) * 180) / Math.PI;
    const heading = (((forward ? bearing : bearing + 180) % 360) + 360) % 360;
    let slot = out[k];
    if (slot === undefined) {
      slot = {
        index: 0,
        lon: 0,
        lat: 0,
        headingDeg: 0,
        cycle: 0,
        heightScale: 1,
        forward: true,
        distanceMeters: 0,
      };
      out[k] = slot;
    }
    slot.index = path.index;
    slot.lon = a[0] + f * (b[0] - a[0]);
    slot.lat = a[1] + f * (b[1] - a[1]);
    slot.headingDeg = heading >= 360 ? 0 : heading;
    const cycle = (d / path.strideMeters) % 1;
    slot.cycle = cycle < 0 ? cycle + 1 : cycle;
    slot.heightScale = path.heightScale;
    slot.forward = forward;
    slot.distanceMeters = d;
  }
  return plan.paths.length;
}

/**
 * Pedestrian_Time after a playing step (23.25): the simulation delta scaled so figures
 * never walk faster than `maxVisualSpeed` times the wall rate, and never freeze while the
 * clock plays. A paused clock has a delta of 0 and leaves it unchanged.
 */
export function advancePedestrianTime(
  tau: number,
  simDeltaSeconds: number,
  speedMultiplier: number,
  maxVisualSpeed: number,
): number {
  if (!(simDeltaSeconds > 0)) return tau;
  return tau + simDeltaSeconds * Math.min(1, maxVisualSpeed / Math.max(speedMultiplier, 1));
}

/** 0 at or below `fadeStart`, 1 at or above `fadeEnd`, linear between (23.26). */
export function pedestrianOpacity(zoom: number, fadeStart: number, fadeEnd: number): number {
  if (!Number.isFinite(zoom)) return zoom === Infinity ? 1 : 0;
  if (zoom <= fadeStart) return 0;
  if (zoom >= fadeEnd) return 1;
  return (zoom - fadeStart) / (fadeEnd - fadeStart);
}
