import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as contracts from '../index.js';
import {
  RENDERED_VEHICLE_TYPES,
  VEHICLE_CLASSES,
  VTYPE_DEFAULTS,
  type VehicleClass,
} from './vehicle-class.js';

const snapshot = JSON.parse(
  readFileSync(new URL('../../fixtures/vtype-defaults.snapshot.json', import.meta.url), 'utf8'),
) as Record<string, unknown> & { version: string };

describe('VEHICLE_CLASSES and RENDERED_VEHICLE_TYPES', () => {
  it('VEHICLE_CLASSES is in Requirement 24.2 order and excludes bus', () => {
    expect(VEHICLE_CLASSES).toEqual([
      'passenger',
      'taxi',
      'motorcycle',
      'delivery',
      'truck',
      'trailer',
      'coach',
      'bicycle',
    ]);
    expect(VEHICLE_CLASSES).not.toContain('bus');
  });

  it('RENDERED_VEHICLE_TYPES is VEHICLE_CLASSES followed by bus (12.9)', () => {
    expect(RENDERED_VEHICLE_TYPES).toEqual([...VEHICLE_CLASSES, 'bus']);
  });

  it('is exported from the package entry point', () => {
    expect(contracts.RENDERED_VEHICLE_TYPES).toBe(RENDERED_VEHICLE_TYPES);
    expect(contracts.VTYPE_DEFAULTS).toBe(VTYPE_DEFAULTS);
  });
});

describe('VTYPE_DEFAULTS (24.23)', () => {
  it('has a MAJOR.MINOR.PATCH version and exactly one entry per VehicleClass', () => {
    expect(VTYPE_DEFAULTS.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Object.keys(VTYPE_DEFAULTS).sort()).toEqual(['version', ...VEHICLE_CLASSES].sort());
  });

  it('has no bus key (24.55)', () => {
    expect(Object.hasOwn(VTYPE_DEFAULTS, 'bus')).toBe(false);
    expect(Object.hasOwn(snapshot, 'bus')).toBe(false);
  });

  it.each(VEHICLE_CLASSES)(
    '%s maps to its SUMO vClass with valid parameters',
    (c: VehicleClass) => {
      const p = VTYPE_DEFAULTS[c];
      expect(Object.keys(p).sort()).toEqual(
        ['accel', 'decel', 'length', 'maxSpeed', 'sigma', 'vClass'].sort(),
      );
      expect(p.vClass).toBe(c);
      for (const v of [p.length, p.maxSpeed, p.accel, p.decel]) {
        expect(Number.isFinite(v) && v > 0).toBe(true);
      }
      expect(p.sigma).toBeGreaterThanOrEqual(0);
      expect(p.sigma).toBeLessThanOrEqual(1);
    },
  );

  it('is deeply frozen', () => {
    expect(Object.isFrozen(VTYPE_DEFAULTS)).toBe(true);
    for (const c of VEHICLE_CLASSES) expect(Object.isFrozen(VTYPE_DEFAULTS[c])).toBe(true);
  });
});

describe('VTYPE_DEFAULTS snapshot (24.24)', () => {
  it('matches the snapshot while version is unchanged', () => {
    // A version bump must refresh the snapshot in the same PR.
    expect(
      VTYPE_DEFAULTS.version,
      'VTYPE_DEFAULTS.version changed: refresh fixtures/vtype-defaults.snapshot.json',
    ).toBe(snapshot.version);
    expect(
      JSON.parse(JSON.stringify(VTYPE_DEFAULTS)),
      'A VTYPE_DEFAULTS value changed without a version bump',
    ).toEqual(snapshot);
  });
});
