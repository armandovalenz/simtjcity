// Property 7 (design "Correctness Properties"; Requirements 2.2, 2.4):
// `PositionSchema` accepts an array exactly when it has length 2, both values are
// finite, longitude is in [-180, 180] and latitude is in [-90, 90];
// `BboxWgs84Schema` accepts four finite numbers exactly when `minLon < maxLon`
// and `minLat < maxLat`.
//
// The generator draws arrays that include NaN, ±Infinity, out-of-range values and
// wrong lengths, so both accepted and rejected shapes occur. The reference
// predicates are written from the requirement text, independent of the schemas.
//
// Validates: Requirements 2.2, 2.4

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { BboxWgs84Schema, PositionSchema } from './geo.js';

/** 2.1/2.2: exactly two finite numbers, lon in [-180,180], lat in [-90,90]. */
function refPosition(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [lon, lat] = value as unknown[];
  if (typeof lon !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  return lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90;
}

/** 2.4: four finite numbers with minLon < maxLon and minLat < maxLat. */
function refBbox(value: unknown): boolean {
  if (!Array.isArray(value) || value.length !== 4) return false;
  if (!value.every((n) => typeof n === 'number' && Number.isFinite(n))) return false;
  const nums = value as number[];
  const minLon = nums[0] as number;
  const minLat = nums[1] as number;
  const maxLon = nums[2] as number;
  const maxLat = nums[3] as number;
  return minLon < maxLon && minLat < maxLat;
}

// Numbers that stress the finiteness and range checks.
const edgyNumber = fc.oneof(
  fc.double({ noNaN: false, noDefaultInfinity: false }),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -180, 180, -90, 90, 0, -181, 181, -91, 91),
  fc.double({ min: -200, max: 200, noNaN: true }),
);

/** Arrays of 0 to 5 edgy numbers: wrong lengths, out-of-range and non-finite values. */
const numberArray = fc.array(edgyNumber, { minLength: 0, maxLength: 5 });

/** A four-number tuple, so the bbox ordering rule is exercised directly. */
const fourNumbers = fc.tuple(edgyNumber, edgyNumber, edgyNumber, edgyNumber);

describe('Feature: data-contracts', () => {
  it('Property 7: Positions and bounding boxes follow the coordinate rules (Validates: Requirements 2.2, 2.4)', () => {
    fc.assert(
      fc.property(numberArray, (value) => {
        expect(PositionSchema.safeParse(value).success).toBe(refPosition(value));
      }),
    );

    // Bbox: both over arbitrary four-number tuples and over longer/shorter arrays.
    fc.assert(
      fc.property(fourNumbers, (value) => {
        expect(BboxWgs84Schema.safeParse(value).success).toBe(refBbox(value));
      }),
    );
    fc.assert(
      fc.property(numberArray, (value) => {
        expect(BboxWgs84Schema.safeParse(value).success).toBe(refBbox(value));
      }),
    );
  });
});
