import type { AxisAlignedBox, Position } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { geodesicAreaKm2 } from './area.js';
import {
  boxExtent,
  canonicalBox,
  canonicalBoxBytes,
  isAxisAlignedBox,
  ringSelfIntersects,
  validateStudyAreaBox,
} from './box.js';

const box = (w: number, s: number, e: number, n: number): AxisAlignedBox => ({
  type: 'Polygon',
  coordinates: [
    [
      [w, s],
      [e, s],
      [e, n],
      [w, n],
      [w, s],
    ],
  ],
});

const FIXTURE = box(-117.1, 32.4, -116.9, 32.6);
const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('area and box unit tests', () => {
  // Validates: Requirements 1.2, 1.3
  it('accepts a box exactly at the cap and flags one just above it as AREA_TOO_LARGE', () => {
    const b = box(-117.05, 32.45, -117.0, 32.5);
    const area = geodesicAreaKm2(b);
    const atCap = validateStudyAreaBox(b, FIXTURE, area);
    expect(atCap.codes).toEqual([]);
    expect(atCap.valid).toBe(true);
    expect(atCap.areaKm2).toBe(area);

    const justAbove = validateStudyAreaBox(b, FIXTURE, area * (1 - 1e-9));
    expect(justAbove.valid).toBe(false);
    expect(justAbove.codes).toEqual(['AREA_TOO_LARGE']);
  });

  // Validates: Requirements 1.2, 1.3, 1.4, 1.8
  it('returns all three codes sorted for a large, non-box, outside boundary', () => {
    const triangle = {
      type: 'Polygon',
      coordinates: [
        [
          [-118, 31],
          [-115, 31],
          [-116.5, 34],
          [-118, 31],
        ],
      ],
    };
    const result = validateStudyAreaBox(triangle, FIXTURE, 4);
    expect(result.valid).toBe(false);
    expect(result.codes).toEqual(['AREA_TOO_LARGE', 'NOT_A_BOX', 'OUTSIDE_FIXTURE_BOUNDARY']);
  });

  // Validates: Requirements 1.8
  it('reports NOT_A_BOX alone for a small rotated rectangle inside the fixture boundary', () => {
    const diamond = {
      type: 'Polygon',
      coordinates: [
        [
          [-117, 32.49],
          [-116.99, 32.5],
          [-117, 32.51],
          [-117.01, 32.5],
          [-117, 32.49],
        ],
      ],
    };
    expect(validateStudyAreaBox(diamond, FIXTURE, 4).codes).toEqual(['NOT_A_BOX']);
  });

  // Validates: Requirements 1.8
  it('detects a bow-tie ring as self-intersecting and a plain ring as not', () => {
    const bowTie: Position[] = [
      [0, 0],
      [2, 2],
      [2, 0],
      [0, 2],
      [0, 0],
    ];
    expect(ringSelfIntersects(bowTie)).toBe(true);
    expect(ringSelfIntersects(box(0, 0, 2, 2).coordinates[0] as Position[])).toBe(false);
  });

  // Validates: Requirements 1.9
  it('canonicalBoxBytes of a known box equals the committed bytes', () => {
    const expected =
      '{"coordinates":[[[-117.1,32.4],[-117,32.4],[-117,32.5],[-117.1,32.5],[-117.1,32.4]]],"type":"Polygon"}\n';
    const reversedFromNorthEast: AxisAlignedBox = {
      type: 'Polygon',
      coordinates: [
        [
          [-117, 32.5],
          [-117, 32.4],
          [-117.1, 32.4],
          [-117.1, 32.5],
          [-117, 32.5],
        ],
      ],
    };
    expect(isAxisAlignedBox(reversedFromNorthEast)).toBe(true);
    expect(decode(canonicalBoxBytes(box(-117.1, 32.4, -117, 32.5)))).toBe(expected);
    expect(decode(canonicalBoxBytes(reversedFromNorthEast))).toBe(expected);
    expect(boxExtent(canonicalBox(reversedFromNorthEast))).toEqual({
      west: -117.1,
      south: 32.4,
      east: -117,
      north: 32.5,
    });
  });
});
