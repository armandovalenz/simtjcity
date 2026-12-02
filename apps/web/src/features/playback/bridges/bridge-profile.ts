// Bridge height profile (pure). A chain's deck sits at `max(layer, 1) * 6.5 m`; each end eases to
// the height of what it connects to: 0 for a ground road, the meeting chain's height for a bridge
// of another layer. Visual only: OSM `layer` is a stacking order, not a measured clearance, so these
// heights are a drawing convention, never a survey value.
import { continuesRamp, projectOnChain, spanJoin } from './bridge-approach';
import { JOINT_SNAP_METERS, type BridgeChain } from './bridge-chains';
import { dist, type XY } from './bridge-geo';

export { projectOnChain } from './bridge-approach';

export const DECK_METERS_PER_LEVEL = 6.5;
export const EASE_MIN_METERS = 40;
export const EASE_MAX_METERS = 80;
/** Ease length per metre of height change: one level (6.5 m) over 40 m, two levels over 80 m. */
const EASE_PER_METER = EASE_MIN_METERS / DECK_METERS_PER_LEVEL;
/** An end this close to the edge of the queried extent is cut by it, not a joint: it keeps its height. */
export const OPEN_END_METERS = 6;

export function deckHeightForLayer(layer: number): number {
  return Math.max(1, Math.round(Number.isFinite(layer) ? layer : 1)) * DECK_METERS_PER_LEVEL;
}

/** Length over which a height change of `delta` metres eases (0 for no change, at most 80 m). */
export function easeLength(delta: number): number {
  return Math.min(EASE_MAX_METERS, Math.abs(delta) * EASE_PER_METER);
}

export interface Profile {
  readonly length: number;
  /** Nominal deck height of the chain's layer. */
  readonly nominal: number;
  /** Mid-span height actually drawn: the nominal one, lowered on a chain too short to reach it. */
  readonly deck: number;
  readonly start: number;
  readonly end: number;
  readonly easeStart: number;
  readonly easeEnd: number;
}

const smooth = (x: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/**
 * Pure. The profile of a chain of `length` metres with nominal deck height `nominal` whose ends sit
 * at `start` and `end`. A chain shorter than its two eases gets a lower mid-span height, the
 * highest one whose eases still fit (found by bisection), so the approaches never get steeper than
 * the nominal 6.5 m per 40 m.
 */
export function makeProfile(length: number, nominal: number, start: number, end: number): Profile {
  const len = Math.max(0, length);
  const fits = (h: number): boolean => easeLength(h - start) + easeLength(h - end) <= len + 1e-9;
  let deck = nominal;
  if (!fits(nominal)) {
    // The lowest-effort height: the closest one to `nominal` between the two end heights.
    const base = Math.min(Math.max(nominal, Math.min(start, end)), Math.max(start, end));
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 40; k += 1) {
      const mid = (lo + hi) / 2;
      if (fits(base + (nominal - base) * mid)) lo = mid;
      else hi = mid;
    }
    deck = base + (nominal - base) * lo;
    // Two end heights far apart on a very short chain: no mid-span height fits, so scale the eases.
    if (!fits(deck)) deck = base;
  }
  let easeStart = easeLength(deck - start);
  let easeEnd = easeLength(deck - end);
  const sum = easeStart + easeEnd;
  if (sum > len && sum > 0) {
    easeStart *= len / sum;
    easeEnd *= len / sum;
  }
  return { length: len, nominal, deck, start, end, easeStart, easeEnd };
}

/** Pure. Height of the profile `s` metres along the chain (clamped to the chain). */
export function profileHeight(p: Profile, s: number): number {
  const at = Math.min(Math.max(s, 0), p.length);
  let h = p.deck;
  if (p.easeStart > 0) h += (p.start - p.deck) * (1 - smooth(at / p.easeStart));
  else if (at <= 0) h = p.start;
  if (p.easeEnd > 0) h += (p.end - p.deck) * (1 - smooth((p.length - at) / p.easeEnd));
  else if (at >= p.length) h = p.end;
  return h;
}

export type EndKind = 'ground' | 'joint' | 'open';

export interface ChainProfile extends Profile {
  readonly startKind: EndKind;
  readonly endKind: EndKind;
}

export interface ProfileOptions {
  /** The queried extent in the model plane; ends near its edge are cut, not grounded. */
  readonly bounds?: { minX: number; minY: number; maxX: number; maxY: number } | undefined;
}

function nearBounds(p: XY, b: ProfileOptions['bounds']): boolean {
  if (b === undefined) return false;
  return (
    p[0] - b.minX < OPEN_END_METERS ||
    b.maxX - p[0] < OPEN_END_METERS ||
    p[1] - b.minY < OPEN_END_METERS ||
    b.maxY - p[1] < OPEN_END_METERS
  );
}

/**
 * Whether end `k` of chain `a` and end `m` of chain `b` (already within the joint snap) are one
 * joint: two bridges always are; a ground approach only where it continues a bridge slip road; two
 * approaches never are (their far ends are on the ground).
 */
function joins(a: BridgeChain, k: 0 | 1, b: BridgeChain, m: 0 | 1): boolean {
  if (!a.approach && !b.approach) return true;
  if (a.approach && b.approach) return false;
  return a.approach ? continuesRamp(a, k, b, m) : continuesRamp(b, m, a, k);
}

/**
 * Pure. One profile per chain. Ends are resolved in two passes:
 * 1. End to end: chains of different layers meeting at a joint meet at the lower deck height (the
 *    higher one eases down); chains of the same layer meet at that layer's height. An end near the
 *    extent edge keeps its height. Any other end is a ground joint (0).
 * 2. A ground end that lands on another chain's span (a ramp joining mid-span) takes that chain's
 *    pass-1 height there.
 */
export function resolveProfiles(
  chains: readonly BridgeChain[],
  o: ProfileOptions = {},
): ChainProfile[] {
  const nominal = chains.map((c) => deckHeightForLayer(c.layer));
  const endsOf = (c: BridgeChain): [XY, XY] => [c.xy[0] as XY, c.xy[c.xy.length - 1] as XY];
  type End = { h: number; kind: EndKind };
  const ends: [End, End][] = chains.map((c, i) => {
    const own = nominal[i] as number;
    return endsOf(c).map((p, k): End => {
      let joint = Infinity;
      for (let j = 0; j < chains.length; j += 1) {
        const other = chains[j] as BridgeChain;
        if (j === i) continue;
        for (const [m, q] of endsOf(other).entries()) {
          if (dist(p, q) <= JOINT_SNAP_METERS && joins(c, k as 0 | 1, other, m as 0 | 1)) {
            joint = Math.min(joint, own, nominal[j] as number);
          }
        }
      }
      if (joint !== Infinity) return { h: joint, kind: 'joint' };
      const cut = k === 0 ? c.openStart : c.openEnd;
      if (cut || nearBounds(p, o.bounds)) return { h: own, kind: 'open' };
      return { h: 0, kind: 'ground' };
    }) as [End, End];
  });
  const pass1 = chains.map((c, i) => {
    const [a, b] = ends[i] as [End, End];
    return makeProfile(c.length, nominal[i] as number, a.h, b.h);
  });
  return chains.map((c, i) => {
    const [a, b] = (ends[i] as [End, End]).map((e, k): End => {
      if (e.kind !== 'ground') return e;
      const p = endsOf(c)[k] as XY;
      let bestH = 0;
      let bestD = Infinity;
      for (let j = 0; j < chains.length; j += 1) {
        const other = chains[j] as BridgeChain;
        // Nothing lands on an approach's span: it is a ground road, not a deck.
        if (j === i || other.approach) continue;
        // An approach joins a span only as a shallow merge into a bridge's side.
        if (c.approach && spanJoin(c, k as 0 | 1, other) === null) continue;
        const { s, d } = projectOnChain(other, p);
        if (d <= JOINT_SNAP_METERS + 0.5 && d < bestD) {
          bestH = profileHeight(pass1[j] as Profile, s);
          bestD = d;
        }
      }
      return bestD === Infinity ? e : { h: bestH, kind: 'joint' };
    }) as [End, End];
    // An approach never climbs above its joints: its "deck" is the higher joint.
    const top = c.approach ? Math.max(a.h, b.h) : (nominal[i] as number);
    return {
      ...makeProfile(c.length, top, a.h, b.h),
      startKind: a.kind,
      endKind: b.kind,
    };
  });
}
