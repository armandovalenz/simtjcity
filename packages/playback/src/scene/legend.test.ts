import { TRANSIT_BUS_LENGTH_METERS, VTYPE_DEFAULTS } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { groupVehicles } from '../grouper.js';
import { VEHICLE_MESH_SPECS, meshSignature } from '../vehicle-meshes.js';
import { buildLegend } from './legend.js';

describe('buildLegend', () => {
  it('lists only present types in contract order, generic last (11.6, 11.7)', () => {
    const groups = groupVehicles([
      { vehicleType: 'truck' },
      { vehicleType: 'passenger' },
      { vehicleType: 'passenger' },
      { vehicleType: 'hovercraft' },
    ]);
    const rows = buildLegend(groups);
    expect(rows.map((r) => [r.key, r.count])).toEqual([
      ['passenger', 2],
      ['truck', 1],
      ['__generic', 1],
    ]);
    expect(rows[0]?.labelKey).toBe('playback.vehicleType.passenger');
    expect(rows[0]?.color).toBe(VEHICLE_MESH_SPECS.passenger.color);
  });

  it('returns no row for no vehicles', () => {
    expect(buildLegend(groupVehicles([]))).toEqual([]);
  });
});

describe('the four main vehicle classes (11.1, 11.2)', () => {
  const four = ['passenger', 'motorcycle', 'bus', 'truck'] as const;
  const widthOf = (k: (typeof four)[number]): number =>
    Math.max(...VEHICLE_MESH_SPECS[k].parts.map((p) => p.width));

  it('have pairwise distinct mesh signatures', () => {
    const signatures = four.map((k) => meshSignature(VEHICLE_MESH_SPECS[k]));
    expect(new Set(signatures).size).toBe(4);
  });

  it('take their lengths from the contract', () => {
    expect(VEHICLE_MESH_SPECS.passenger.lengthMeters).toBe(VTYPE_DEFAULTS.passenger.length);
    expect(VEHICLE_MESH_SPECS.motorcycle.lengthMeters).toBe(VTYPE_DEFAULTS.motorcycle.length);
    expect(VEHICLE_MESH_SPECS.truck.lengthMeters).toBe(VTYPE_DEFAULTS.truck.length);
    expect(VEHICLE_MESH_SPECS.bus.lengthMeters).toBe(TRANSIT_BUS_LENGTH_METERS);
  });

  it('order widths motorcycle < passenger < truck <= bus', () => {
    expect(widthOf('motorcycle')).toBeLessThan(widthOf('passenger'));
    expect(widthOf('passenger')).toBeLessThan(widthOf('truck'));
    expect(widthOf('truck')).toBeLessThanOrEqual(widthOf('bus'));
  });

  it('differ in silhouette beyond width: part counts and heights are not all alike', () => {
    const heights = four.map((k) =>
      Math.max(...VEHICLE_MESH_SPECS[k].parts.map((p) => p.offsetUp + p.height)),
    );
    expect(new Set(heights.map((h) => h.toFixed(2))).size).toBe(4);
  });
});
