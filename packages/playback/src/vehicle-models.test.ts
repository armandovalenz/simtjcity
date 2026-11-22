import { VEHICLE_CLASSES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { GENERIC_GROUP } from './grouper.js';
import {
  PAINT_PALETTES,
  VEHICLE_HEIGHT_RANGE_METERS,
  VEHICLE_MODELS,
  VEHICLE_TARGET_WIDTH_METERS,
  applyForwardBasis,
  bodyColourFor,
  classSizeSignature,
  forwardBasis,
  modelLengthMeters,
  modelScale,
  modelsForGroup,
  scaledSize,
  variantIndexFor,
  type ModelForward,
  type ModelVehicleClass,
} from './vehicle-models.js';

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('expected a value');
  return value;
}

const CLASSES = Object.keys(VEHICLE_TARGET_WIDTH_METERS) as ModelVehicleClass[];

describe('VEHICLE_MODELS catalogue', () => {
  it('has at least one model for every rendered class and none for the generic group', () => {
    for (const key of CLASSES) expect(modelsForGroup(key).length).toBeGreaterThan(0);
    expect(modelsForGroup(GENERIC_GROUP)).toEqual([]);
    expect(CLASSES.sort()).toEqual([...VEHICLE_CLASSES, 'bus'].sort());
  });
  it('gives every model a unique id and finite positive native size', () => {
    expect(new Set(VEHICLE_MODELS.map((m) => m.id)).size).toBe(VEHICLE_MODELS.length);
    for (const m of VEHICLE_MODELS) {
      for (const n of [m.width, m.height, m.length]) expect(n).toBeGreaterThan(0);
    }
  });
  it('lists only CC0 shipped files (29 files, one reused for coach and city bus)', () => {
    const files = new Set(VEHICLE_MODELS.map((m) => m.file));
    expect(files.size).toBe(VEHICLE_MODELS.length - 1);
    expect(
      VEHICLE_MODELS.filter((m) => m.file === 'rgsdev-bus.glb')
        .map((m) => m.vehicleClass)
        .sort(),
    ).toEqual(['bus', 'coach']);
  });
  it('keeps taxis in their authored colours and recolours only paint it can name', () => {
    for (const m of modelsForGroup('taxi')) expect(m.paintMaterials).toEqual([]);
    expect(PAINT_PALETTES.taxi).toEqual([]);
    for (const m of VEHICLE_MODELS) {
      if (m.paintKey !== null) expect(m.paintNode).not.toBeNull();
    }
  });
});

describe('forward axis', () => {
  const axes: ModelForward[] = ['+x', '-x', '+z', '-z'];
  it('maps the declared forward axis to +y, glTF up to +z, and is a proper rotation', () => {
    const forwardVector = {
      '+x': [1, 0, 0],
      '-x': [-1, 0, 0],
      '+z': [0, 0, 1],
      '-z': [0, 0, -1],
    } as const;
    for (const axis of axes) {
      expect(applyForwardBasis(axis, forwardVector[axis])).toEqual([0, 1, 0]);
      expect(applyForwardBasis(axis, [0, 1, 0])).toEqual([0, 0, 1]);
      const m = forwardBasis(axis) as number[];
      const at = (i: number): number => m[i] as number;
      const det =
        at(0) * (at(4) * at(8) - at(5) * at(7)) -
        at(1) * (at(3) * at(8) - at(5) * at(6)) +
        at(2) * (at(3) * at(7) - at(4) * at(6));
      expect(det).toBe(1);
    }
  });
  it('puts the right-hand side of a +z model at glTF -x', () => {
    expect(applyForwardBasis('+z', [-1, 0, 0])).toEqual([1, 0, 0]);
  });
});

describe('modelScale', () => {
  it('draws every model at exactly the SUMO length of its class', () => {
    for (const m of VEHICLE_MODELS) {
      const length = modelLengthMeters(m.vehicleClass);
      expect(scaledSize(m, length).length).toBeCloseTo(length, 9);
    }
  });
  it('lands passenger widths near the targets and keeps heights in the class range', () => {
    for (const m of VEHICLE_MODELS) {
      const size = scaledSize(m, modelLengthMeters(m.vehicleClass));
      const [lo, hi] = VEHICLE_HEIGHT_RANGE_METERS[m.vehicleClass];
      expect(size.height).toBeGreaterThanOrEqual(lo - 1e-9);
      expect(size.height).toBeLessThanOrEqual(hi + 1e-9);
      if (m.vehicleClass === 'passenger') {
        expect(size.width).toBeGreaterThan(1.7);
        expect(size.width).toBeLessThan(2.1);
      }
    }
  });
  it('gives each class a distinct size signature (2.9)', () => {
    const signatures = CLASSES.map((k) => classSizeSignature(k));
    expect(new Set(signatures).size).toBe(CLASSES.length);
  });
});

describe('deterministic variant and colour', () => {
  it('returns the same variant and colour for the same vehicle ID', () => {
    expect(variantIndexFor('veh-17', 5)).toBe(variantIndexFor('veh-17', 5));
    expect(bodyColourFor('veh-17', 'passenger')).toBe(bodyColourFor('veh-17', 'passenger'));
  });
  it('spreads 1000 vehicles over every variant and several colours', () => {
    const variants = new Set<number>();
    const colours = new Set<string | null>();
    for (let i = 0; i < 1000; i += 1) {
      variants.add(variantIndexFor(`veh-${String(i)}`, 9));
      colours.add(bodyColourFor(`veh-${String(i)}`, 'passenger'));
    }
    expect(variants.size).toBe(9);
    expect(colours.size).toBe(PAINT_PALETTES.passenger.length);
  });
  it('returns no colour for a class that keeps its authored paint', () => {
    expect(bodyColourFor('veh-1', 'taxi')).toBeNull();
  });
  it('treats a non-positive variant count as the first variant', () => {
    expect(variantIndexFor('x', 0)).toBe(0);
  });
});

describe('modelScale bounds', () => {
  it('never widens a thin model past 1.6 times its uniform scale', () => {
    const moto = must(modelsForGroup('motorcycle')[0]);
    const s = modelScale(moto, modelLengthMeters('motorcycle'));
    expect(s.sx / s.sy).toBeLessThanOrEqual(1.6 + 1e-9);
  });
});
