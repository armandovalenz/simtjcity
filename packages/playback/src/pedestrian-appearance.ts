// Pedestrian appearance (Requirement 25, ADR-014). Which of the shipped people models a figure
// is, which clothes and hair tints it wears, whether it walks a dog and on which side. All of it
// is a pure function of the Pedestrian_Seed and the figure index, drawn from a stream that is
// separate from the path stream of `planPedestrians`, so adding appearance moved no path. This
// module imports no vehicle, clock or summary module (23.8), like `pedestrians.ts`.
import { PEDESTRIAN_DOG_WALKER_FRACTION, PEDESTRIAN_VARIANTS_PER_RUN } from './constants.js';
import { PERSON_DATA } from './pedestrian-people-data.js';

export type PersonClipName = 'Walk' | 'WalkSlow';
export interface PersonClip {
  frames: number;
  durationSeconds: number;
  /** Measured speed of the retargeted clip at scale 1, metres per second. */
  nativeSpeedMps: number;
}
export interface PersonData {
  id: string;
  file: string;
  label: string;
  sex: 'F' | 'M';
  ageYears: number;
  ageGroup: 'child' | 'teen' | 'adult' | 'elder';
  heightM: number;
  /** Primitive order of the GLB. */
  slots: readonly string[];
  facing: '+z' | '-z';
  clips: Partial<Record<PersonClipName, PersonClip>>;
}

export const PEOPLE: readonly PersonData[] = PERSON_DATA;

/** The slots that take a tint. Skin, eyes and brows keep their authored look. */
export const PEDESTRIAN_TINT_SLOTS = ['top', 'bottom', 'shoes', 'hair'] as const;
export type PedestrianTintSlot = (typeof PEDESTRIAN_TINT_SLOTS)[number];

type Hex = `#${string}`;

/** Curated palettes: light to mid colours, so a lerp over a textured garment never goes muddy. */
export const PEDESTRIAN_TINT_PALETTES: Readonly<Record<PedestrianTintSlot, readonly Hex[]>> = {
  top: [
    '#f2efe6',
    '#e9b44c',
    '#e2725b',
    '#6fb1c2',
    '#8fc79a',
    '#b79ad6',
    '#f4a6b8',
    '#d95d5d',
    '#6f9fd8',
    '#f7b267',
    '#a9cf54',
    '#e8e8e8',
  ],
  bottom: ['#4f74a8', '#8795a8', '#a89574', '#788a6c', '#a07878', '#5a6a85', '#c9c0aa', '#6b7280'],
  shoes: ['#3a3a3a', '#7a5a42', '#dcdcdc', '#a84545', '#456a9c', '#c9b79a'],
  hair: ['#1d1611', '#3b2a1d', '#6b4a2f', '#a57b4f', '#d6b982', '#b5532f'],
};
/** Hair of elder figures. */
export const PEDESTRIAN_GREY_HAIR: readonly Hex[] = ['#9a9a9a', '#c4c4c4', '#e0e0e0'];
/** How far each slot moves from its authored colour toward the tint (0..1). */
export const PEDESTRIAN_TINT_STRENGTH: Readonly<Record<PedestrianTintSlot, number>> = {
  top: 0.6,
  bottom: 0.55,
  shoes: 0.7,
  hair: 1,
};

export interface PedestrianAppearance {
  personId: string;
  clip: PersonClipName;
  /** Index into the palette of each tint slot (grey hair palette for elders). */
  tints: Readonly<Record<PedestrianTintSlot, number>>;
  /** Walks a dog on the side away from the road (adult figures only). */
  dogWalker: boolean;
  /** Walking speed of the figure: the clip's own speed times the height scale. */
  speedMps: number;
  /** Distance of one full walk cycle, so the phase follows the distance and the feet do not slide. */
  strideMeters: number;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function mix(seed: number, salt: number): number {
  let h = (seed ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Stream of numbers in [0, 1) for figure `index`, apart from the path stream of the plan. */
function appearanceRandom(seed: number, index: number): () => number {
  let a = mix(seed ^ 0xa5a5a5a5, index);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The people a run uses: `count` of the catalogue, ranked by a seeded hash so the pick does not
 * depend on catalogue order, with at least one adult so a dog walker can exist. Fewer variants than
 * the catalogue keep the draw calls and the downloaded bytes bounded.
 */
export function pickPeopleSubset(
  seed: number,
  count: number = PEDESTRIAN_VARIANTS_PER_RUN,
  people: readonly PersonData[] = PEOPLE,
): readonly PersonData[] {
  const n = Math.max(0, Math.min(people.length, Math.floor(count)));
  const ranked = [...people].sort(
    (a, b) => mix(seed, hashId(a.id)) - mix(seed, hashId(b.id)) || cmp(a.id, b.id),
  );
  const picked = ranked.slice(0, n);
  if (n > 0 && !picked.some((p) => p.ageGroup === 'adult')) {
    const adult = ranked.find((p) => p.ageGroup === 'adult');
    if (adult !== undefined) picked[n - 1] = adult;
  }
  // Catalogue order, so the subset is a set and its order does not depend on the ranking.
  return picked.sort((a, b) => cmp(a.id, b.id));
}

function hashId(id: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * The appearance of figure `index`. `heightScale` is the plan's per-figure height jitter, so the
 * speed and stride follow the drawn size. A clip is `WalkSlow` for half of the figures that have one.
 */
export function appearanceFor(
  seed: number,
  index: number,
  subset: readonly PersonData[],
  heightScale = 1,
): PedestrianAppearance | null {
  if (subset.length === 0) return null;
  const rng = appearanceRandom(seed, index);
  const person = subset[Math.floor(rng() * subset.length)] as PersonData;
  const wantsSlow = rng() < 0.5;
  const clipName: PersonClipName =
    wantsSlow && person.clips.WalkSlow !== undefined ? 'WalkSlow' : 'Walk';
  const clip = person.clips[clipName] as PersonClip;
  const hairPalette =
    person.ageGroup === 'elder' ? PEDESTRIAN_GREY_HAIR : PEDESTRIAN_TINT_PALETTES.hair;
  const pick = (n: number): number => Math.min(n - 1, Math.floor(rng() * n));
  const tints = {
    top: pick(PEDESTRIAN_TINT_PALETTES.top.length),
    bottom: pick(PEDESTRIAN_TINT_PALETTES.bottom.length),
    shoes: pick(PEDESTRIAN_TINT_PALETTES.shoes.length),
    hair: pick(hairPalette.length),
  };
  const dogDraw = rng();
  const dogWalker = person.ageGroup === 'adult' && dogDraw < PEDESTRIAN_DOG_WALKER_FRACTION;
  return {
    personId: person.id,
    clip: clipName,
    tints,
    dogWalker,
    speedMps: clip.nativeSpeedMps * heightScale,
    strideMeters: clip.nativeSpeedMps * clip.durationSeconds * heightScale,
  };
}

/** Hex of a tint slot for an appearance, using the elder grey hair palette where it applies. */
export function tintHex(
  slot: PedestrianTintSlot,
  appearance: PedestrianAppearance,
  person: PersonData,
): Hex {
  const palette =
    slot === 'hair' && person.ageGroup === 'elder'
      ? PEDESTRIAN_GREY_HAIR
      : PEDESTRIAN_TINT_PALETTES[slot];
  return palette[Math.min(palette.length - 1, appearance.tints[slot])] as Hex;
}

// --- dog walkers --------------------------------------------------------------------------------

/** Sideways distance of the dog from its walker, on the side away from the road. */
export const DOG_LATERAL_METERS = 0.75;
/** How far ahead of the walker the dog trots. */
export const DOG_AHEAD_METERS = 0.45;

/**
 * Where the dog is relative to its walker, as `[east, north]` metres. `awaySide` is the side of the
 * path's forward direction that faces away from the road (+1 right, -1 left); `forward` says whether the
 * figure walks the path forward or back. The dog always keeps to the same physical side, so on the way
 * back it is on the other side of the walker's own heading.
 */
export function dogOffsetMeters(
  headingDeg: number,
  awaySide: 1 | -1,
  forward: boolean,
): [east: number, north: number] {
  const rad = (headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hy = Math.cos(rad);
  // Right of the heading in east/north: (cos, -sin).
  const rx = hy;
  const ry = -hx;
  const lateral = (forward ? awaySide : -awaySide) * DOG_LATERAL_METERS;
  return [lateral * rx + DOG_AHEAD_METERS * hx, lateral * ry + DOG_AHEAD_METERS * hy];
}

/** Which side of the path's forward direction faces away from the road (+1 right, -1 left). */
export function awaySideOf(featureId: string, source: string, fallbackSide: 1 | -1): 1 | -1 {
  // `sw:<hostEdgeId>:<L|R>`: a left sidewalk lies left of the host edge, so away from the road is left.
  if (source === 'DERIVED_OFFSET' || source === 'OSM_SIDEWALK_TAG') {
    if (featureId.endsWith(':L')) return -1;
    if (featureId.endsWith(':R')) return 1;
  }
  // A centerline offset to the right of the road has the road on its left, so away is right. A
  // mapped footway has no road side: the seeded side is used.
  return fallbackSide;
}
