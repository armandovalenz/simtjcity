import { Geodesic } from 'geographiclib-geodesic';
import { describe, expect, it } from 'vitest';
import { GeoValidationError } from './errors.js';
import { distanceMeters, localFrame, pointToSegmentDistanceMeters } from './metric.js';

describe('metric (GP-13)', () => {
  // Reference values from the standard series expansion (111132.95 - 559.82cos2φ + 1.175cos4φ; 111412.84cosφ - 93.5cos3φ + 0.118cos5φ).
  it('localFrame at Tijuana gives known metres per degree', () => {
    const f = localFrame(32.5);
    expect(f.metersPerDegreeLat).toBeCloseTo(110_896, -1);
    expect(f.metersPerDegreeLon).toBeCloseTo(93_976, -1);
  });

  it('rejects a non-finite or out-of-range latitude with VALIDATION_ERROR', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 91]) {
      expect(() => localFrame(bad)).toThrow(GeoValidationError);
    }
  });

  it('distance agrees with geographiclib Inverse within 1 cm up to 10 km at Tijuana latitudes', () => {
    const lats = [32.27, 32.4, 32.5, 32.58];
    const bearingsDeg = [0, 33, 90, 147, 225, 300];
    for (const lat of lats) {
      for (const bearing of bearingsDeg) {
        for (const meters of [10, 500, 5_000, 10_000]) {
          const dir = Geodesic.WGS84.Direct(lat, -117, bearing, meters);
          const geodesic = Geodesic.WGS84.Inverse(lat, -117, dir.lat2 ?? 0, dir.lon2 ?? 0)
            .s12 as number;
          const local = distanceMeters([-117, lat], [dir.lon2 ?? 0, dir.lat2 ?? 0]);
          expect(Math.abs(local - geodesic)).toBeLessThan(0.01);
        }
      }
    }
  });

  it('point-to-segment distance: interior, endpoint clamp and zero-length segment', () => {
    const f = localFrame(32.5);
    const a: [number, number] = [-117, 32.5];
    const b: [number, number] = [-117 + 100 / f.metersPerDegreeLon, 32.5];
    const above: [number, number] = [
      -117 + 50 / f.metersPerDegreeLon,
      32.5 + 20 / f.metersPerDegreeLat,
    ];
    expect(pointToSegmentDistanceMeters(above, a, b)).toBeCloseTo(20, 2);
    const beyond: [number, number] = [-117 + 130 / f.metersPerDegreeLon, 32.5];
    expect(pointToSegmentDistanceMeters(beyond, a, b)).toBeCloseTo(30, 2);
    expect(pointToSegmentDistanceMeters(above, a, a)).toBeCloseTo(Math.hypot(50, 20), 2);
  });

  it('rejects NaN positions with VALIDATION_ERROR', () => {
    expect(() => distanceMeters([Number.NaN, 32.5], [-117, 32.5])).toThrow(GeoValidationError);
    expect(() =>
      pointToSegmentDistanceMeters([-117, 32.5], [-117, Number.NaN], [-117, 32.5]),
    ).toThrow(GeoValidationError);
  });
});
