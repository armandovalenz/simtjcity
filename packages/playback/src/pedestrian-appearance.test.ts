import { describe, expect, it } from 'vitest';
import { PEDESTRIAN_DOG_WALKER_FRACTION, PEDESTRIAN_VARIANTS_PER_RUN } from './constants.js';
import {
  DOG_AHEAD_METERS,
  DOG_LATERAL_METERS,
  PEDESTRIAN_GREY_HAIR,
  PEDESTRIAN_TINT_PALETTES,
  PEOPLE,
  appearanceFor,
  awaySideOf,
  dogOffsetMeters,
  pickPeopleSubset,
  tintHex,
} from './pedestrian-appearance.js';
import { MAX_AMBIENT_PEDESTRIANS } from './constants.js';
import {
  planPedestrians,
  pedestrianSeed,
  pedestrianStateAt,
  type PedestrianState,
} from './pedestrians.js';

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('expected a value');
  return value;
}

describe('people catalogue', () => {
  it('holds the 28 approved MakeHuman people with a Walk clip and +z facing', () => {
    expect(PEOPLE).toHaveLength(28);
    for (const p of PEOPLE) {
      expect(p.clips.Walk?.nativeSpeedMps).toBeGreaterThan(0);
      expect(p.facing).toBe('+z');
      expect(p.slots.slice(0, 3)).toEqual(['skin', 'eyes', 'brows']);
      for (const slot of ['top', 'shoes']) expect(p.slots).toContain(slot);
    }
  });
  it('caps one run at the variant budget and includes an adult', () => {
    const subset = pickPeopleSubset(pedestrianSeed('run-a'));
    expect(subset).toHaveLength(PEDESTRIAN_VARIANTS_PER_RUN);
    expect(subset.some((p) => p.ageGroup === 'adult')).toBe(true);
  });
});

describe('appearanceFor', () => {
  const seed = pedestrianSeed('run-appearance');
  const subset = pickPeopleSubset(seed);
  it('is deterministic and gives speed and stride from the measured clip', () => {
    const a = must(appearanceFor(seed, 3, subset, 1.05));
    expect(a).toEqual(appearanceFor(seed, 3, subset, 1.05));
    const person = must(PEOPLE.find((p) => p.id === a.personId));
    const clip = must(person.clips[a.clip]);
    expect(a.speedMps).toBeCloseTo(clip.nativeSpeedMps * 1.05, 9);
    expect(a.strideMeters).toBeCloseTo(clip.nativeSpeedMps * clip.durationSeconds * 1.05, 9);
  });
  it('picks tint indexes inside the palettes and grey hair for elders', () => {
    for (let i = 0; i < 300; i += 1) {
      const a = must(appearanceFor(seed, i, subset));
      const person = must(PEOPLE.find((p) => p.id === a.personId));
      expect(tintHex('top', a, person)).toMatch(/^#[0-9a-f]{6}$/);
      const palette =
        person.ageGroup === 'elder' ? PEDESTRIAN_GREY_HAIR : PEDESTRIAN_TINT_PALETTES.hair;
      expect(palette).toContain(tintHex('hair', a, person));
    }
  });
  it('makes about 8% of adult figures dog walkers and none of the others', () => {
    let adults = 0;
    let walkers = 0;
    for (let i = 0; i < 4000; i += 1) {
      const a = must(appearanceFor(seed, i, subset));
      const person = must(PEOPLE.find((p) => p.id === a.personId));
      if (person.ageGroup === 'adult') adults += 1;
      else expect(a.dogWalker).toBe(false);
      if (a.dogWalker) walkers += 1;
    }
    expect(walkers / adults).toBeGreaterThan(PEDESTRIAN_DOG_WALKER_FRACTION * 0.7);
    expect(walkers / adults).toBeLessThan(PEDESTRIAN_DOG_WALKER_FRACTION * 1.3);
  });
  it('returns null for an empty subset', () => {
    expect(appearanceFor(1, 0, [])).toBeNull();
  });
});

describe('awaySideOf', () => {
  it('reads the side letter of a derived sidewalk and uses the given side otherwise', () => {
    expect(awaySideOf('sw:e1:L', 'DERIVED_OFFSET', 1)).toBe(-1);
    expect(awaySideOf('sw:e1:R', 'OSM_SIDEWALK_TAG', -1)).toBe(1);
    expect(awaySideOf('fw:1:0', 'OSM_FOOTWAY', -1)).toBe(-1);
    expect(awaySideOf('e1', 'CENTERLINE_OFFSET', 1)).toBe(1);
  });
});

describe('dogOffsetMeters', () => {
  it('puts the dog beside and ahead of a walker heading north', () => {
    const [east, north] = dogOffsetMeters(0, 1, true);
    expect(east).toBeCloseTo(DOG_LATERAL_METERS, 9);
    expect(north).toBeCloseTo(DOG_AHEAD_METERS, 9);
  });
  it('keeps the same physical side when the walker turns round', () => {
    const forward = dogOffsetMeters(90, 1, true);
    const back = dogOffsetMeters(270, 1, false);
    // Heading east, away side right = south; heading west on the way back, away side = south as well.
    expect(forward[1]).toBeLessThan(0);
    expect(back[1]).toBeLessThan(0);
  });
});

describe('plan with appearance', () => {
  const edges = [
    {
      id: 'e1',
      coords: [
        [-117, 32.5],
        [-116.99, 32.5],
      ] as const,
    },
    {
      id: 'e2',
      coords: [
        [-117, 32.51],
        [-116.99, 32.51],
      ] as const,
    },
  ];
  it('caps at 600 figures, keeps dogs apart from people and is deterministic', () => {
    expect(MAX_AMBIENT_PEDESTRIANS).toBe(600);
    const long = Array.from({ length: 60 }, (_, i) => ({
      id: `e${String(i)}`,
      coords: [
        [-117, 32.4 + i * 0.001],
        [-116.9, 32.4 + i * 0.001],
      ] as const,
    }));
    const plan = planPedestrians({ runId: 'run-x', edges: long, maxCount: 900 });
    expect(plan.count).toBeLessThanOrEqual(600);
    expect(plan.dogCount).toBe(plan.paths.filter((p) => p.appearance?.dogWalker).length);
    expect(planPedestrians({ runId: 'run-x', edges: long, maxCount: 900 })).toEqual(plan);
    expect(plan.people.length).toBe(PEDESTRIAN_VARIANTS_PER_RUN);
  });
  it('walks each figure at the speed of its clip and reports the leg', () => {
    const plan = planPedestrians({ runId: 'run-y', edges });
    const out: PedestrianState[] = [];
    const count = pedestrianStateAt(plan, 5, false, out);
    expect(count).toBe(plan.count);
    for (const p of plan.paths) expect(p.walkSpeedMps).toBeCloseTo(must(p.appearance).speedMps, 9);
    expect(out.every((s) => typeof s.forward === 'boolean')).toBe(true);
  });
});
