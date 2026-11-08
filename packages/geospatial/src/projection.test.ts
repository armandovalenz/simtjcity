import { SERVICE_REGION_BBOX_WGS84 } from '@simtj/contracts';
import fc from 'fast-check';
import { Geodesic } from 'geographiclib-geodesic';
import { describe, expect, it } from 'vitest';
import { GeoValidationError } from './errors.js';
import { createProjection, EPSG_32611_PROJ } from './projection.js';

const [MIN_LON, MIN_LAT, MAX_LON, MAX_LAT] = SERVICE_REGION_BBOX_WGS84;

describe('projection', () => {
  it('keeps the manifest string unchanged', () => {
    expect(createProjection(EPSG_32611_PROJ).projection).toBe(EPSG_32611_PROJ);
  });

  it('converts a Zona Río point on the UTM 11 central meridian to known EPSG:32611 x/y', () => {
    const [x, y] = createProjection(EPSG_32611_PROJ).toLocal([-117, 32.5]);
    // On the central meridian x is the false easting and y is k0 times the meridian arc.
    expect(x).toBeCloseTo(500_000, 6);
    const arc = Geodesic.WGS84.Inverse(0, -117, 32.5, -117).s12 as number;
    expect(Math.abs(y - 0.9996 * arc)).toBeLessThan(0.001);
  });

  it('rejects an empty and a garbage projection string with VALIDATION_ERROR', () => {
    for (const bad of ['', '   ', 'not a projection', '+proj=nonsense +foo']) {
      expect(() => createProjection(bad)).toThrow(GeoValidationError);
    }
  });

  it('rejects NaN, Infinity and non-number coordinates with VALIDATION_ERROR', () => {
    const p = createProjection(EPSG_32611_PROJ);
    const bad: unknown[] = [
      [Number.NaN, 32.5],
      [-117, Number.POSITIVE_INFINITY],
      ['1', 32.5],
      [null, 32.5],
    ];
    for (const b of bad) {
      expect(() => p.toLocal(b as [number, number])).toThrow(GeoValidationError);
      expect(() => p.toWgs84(b as [number, number])).toThrow(GeoValidationError);
    }
  });
});

describe('Feature: geospatial-persistence', () => {
  it('Property 14: WGS84 → SUMO x/y → WGS84 round trip within 0.01 m (TypeScript) (Validates: Requirements 20.3, 20.5)', () => {
    const projection = createProjection(EPSG_32611_PROJ);
    fc.assert(
      fc.property(
        fc.double({ min: MIN_LON, max: MAX_LON, noNaN: true }),
        fc.double({ min: MIN_LAT, max: MAX_LAT, noNaN: true }),
        (lon, lat) => {
          const [lon2, lat2] = projection.toWgs84(projection.toLocal([lon, lat]));
          const err = Geodesic.WGS84.Inverse(lat, lon, lat2, lon2).s12 as number;
          expect(err).toBeLessThan(0.01);
        },
      ),
    );

    const nonFinite = fc.constantFrom(
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      '1' as unknown as number,
      null as unknown as number,
    );
    fc.assert(
      fc.property(
        nonFinite,
        fc.double({ min: -1000, max: 1000, noNaN: true }),
        fc.boolean(),
        (bad, ok, first) => {
          const pair: [number, number] = first ? [bad, ok] : [ok, bad];
          expect(() => projection.toLocal(pair)).toThrow(GeoValidationError);
          expect(() => projection.toWgs84(pair)).toThrow(GeoValidationError);
        },
      ),
    );
  });
});
