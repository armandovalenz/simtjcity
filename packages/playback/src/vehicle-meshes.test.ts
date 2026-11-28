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
  it('rests every silhouette on the ground: the lowest part base is z = 0 (no hovering bodies)', () => {
    for (const k of KEYS) {
      expect(Math.min(...VEHICLE_MESH_SPECS[k].parts.map((p) => p.offsetUp))).toBe(0);
    }
  });
  it('anchors the front bumper at the origin: the foremost part ends at y = 0 and the rearmost at -length', () => {
    for (const k of KEYS) {
      const spec = VEHICLE_MESH_SPECS[k];
      const front = Math.max(...spec.parts.map((p) => p.offsetForward + p.length / 2));
      const rear = Math.min(...spec.parts.map((p) => p.offsetForward - p.length / 2));
      expect(front).toBeCloseTo(0, 9);
      expect(rear).toBeGreaterThanOrEqual(-spec.lengthMeters - 1e-9);
      expect(rear).toBeLessThan(-spec.lengthMeters * 0.5);
    }
  });
  it('scales the parts along the vehicle length and keeps them on the ground plane', () => {
    for (const k of KEYS) {
      const spec = VEHICLE_MESH_SPECS[k];
      for (const p of spec.parts) {
        // Origin is the front bumper: every part lies within [-length, 0] along y.
        expect(p.offsetForward + p.length / 2).toBeLessThanOrEqual(1e-9);
        expect(p.offsetForward - p.length / 2).toBeGreaterThanOrEqual(-spec.lengthMeters - 1e-9);
        expect(p.offsetUp).toBeGreaterThanOrEqual(0);
      }
      expect(spec.labelKey).toBe(`playback.vehicleType.${k}`);
    }
  });
});
