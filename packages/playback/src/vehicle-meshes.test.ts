import {
  RENDERED_VEHICLE_TYPES,
  TRANSIT_BUS_LENGTH_METERS,
  VTYPE_DEFAULTS,
  VEHICLE_CLASSES,
} from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { GENERIC_GROUP, type GroupKey } from './grouper.js';
import { VEHICLE_MESH_SPECS, meshSignature } from './vehicle-meshes.js';

const KEYS = Object.keys(VEHICLE_MESH_SPECS) as GroupKey[];

describe('VEHICLE_MESH_SPECS', () => {
  it('has a key for every rendered type plus the generic mesh', () => {
    expect([...KEYS].sort()).toEqual([...RENDERED_VEHICLE_TYPES, GENERIC_GROUP].sort());
    expect(KEYS).toHaveLength(10);
  });
  it('gives every pair of specs a distinct meshSignature (2.9)', () => {
    const signatures = KEYS.map((k) => meshSignature(VEHICLE_MESH_SPECS[k]));
    expect(new Set(signatures).size).toBe(KEYS.length);
  });
  it('takes lengths from the contract (2.8)', () => {
    for (const c of VEHICLE_CLASSES)
      expect(VEHICLE_MESH_SPECS[c].lengthMeters).toBe(VTYPE_DEFAULTS[c].length);
    expect(VEHICLE_MESH_SPECS.bus.lengthMeters).toBe(TRANSIT_BUS_LENGTH_METERS);
  });
  it('scales the parts along the vehicle length and keeps them on the ground plane', () => {
    for (const k of KEYS) {
      const spec = VEHICLE_MESH_SPECS[k];
      for (const p of spec.parts) {
        expect(Math.abs(p.offsetForward) + p.length / 2).toBeLessThanOrEqual(
          spec.lengthMeters / 2 + 1e-9,
        );
        expect(p.offsetUp).toBeGreaterThanOrEqual(0);
      }
      expect(spec.labelKey).toBe(`playback.vehicleType.${k}`);
    }
  });
});
