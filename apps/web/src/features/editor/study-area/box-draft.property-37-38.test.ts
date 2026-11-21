// Feature: 2d-editor, Properties 37 and 38: the Box_Draft round trip, corners, nudges and resizes
import type { Position } from '@simtj/contracts';
import { isAxisAlignedBox } from '@simtj/geospatial';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  NUDGE_STEP,
  NUDGE_STEP_LARGE,
  boxDraftToPolygon,
  boxFromCorners,
  formatCorner,
  nudgeBox,
  polygonToBoxDraft,
  resizeBox,
  roundCoord,
  type BoxDirection,
  type BoxDraft,
} from './box-draft';

const GRID = 1e7;
/** Drafts on the 1e-7 grid with a positive width and height. */
const arbDraft: fc.Arbitrary<BoxDraft> = fc
  .record({
    west: fc.integer({ min: -1_180_000_000, max: -1_160_000_000 }),
    south: fc.integer({ min: 320_000_000, max: 330_000_000 }),
    width: fc.integer({ min: 1, max: 5_000_000 }),
    height: fc.integer({ min: 1, max: 5_000_000 }),
  })
  .map(({ west, south, width, height }) => ({
    west: west / GRID,
    south: south / GRID,
    east: (west + width) / GRID,
    north: (south + height) / GRID,
  }));
const arbDir = fc.constantFrom<BoxDirection>('left', 'right', 'up', 'down');
const arbStep = fc.constantFrom(NUDGE_STEP, NUDGE_STEP_LARGE);
const arbPosition: fc.Arbitrary<Position> = fc
  .tuple(
    fc.integer({ min: -1_180_000_000, max: -1_160_000_000 }),
    fc.integer({ min: 320_000_000, max: 330_000_000 }),
  )
  .map(([lon, lat]) => [lon / GRID, lat / GRID]);

function signedArea(ring: readonly Position[]): number {
  // Relative to the first vertex, so a 1e-7 degree box does not vanish in floating-point rounding.
  const o = ring[0] as Position;
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const a = ring[i] as Position;
    const b = ring[i + 1] as Position;
    sum += (a[0] - o[0]) * (b[1] - o[1]) - (b[0] - o[0]) * (a[1] - o[1]);
  }
  return sum / 2;
}

describe('Feature: 2d-editor', () => {
  it('Property 37: Box_Draft and Box_Polygon round-trip (Validates: Requirements 18.26)', () => {
    fc.assert(
      fc.property(arbDraft, (draft) => {
        const polygon = boxDraftToPolygon(draft);
        expect(polygonToBoxDraft(polygon)).toEqual(draft);
        expect(isAxisAlignedBox(polygon)).toBe(true);
        const ring = polygon.coordinates[0] as Position[];
        expect(ring).toHaveLength(5);
        // Starts at the south-west corner, closed, counterclockwise.
        expect(ring[0]).toEqual([draft.west, draft.south]);
        expect(ring[4]).toEqual(ring[0]);
        expect(signedArea(ring)).toBeGreaterThan(0);
      }),
    );
  });

  it('polygonToBoxDraft returns null for a polygon that is not a box', () => {
    expect(
      polygonToBoxDraft({
        type: 'Polygon',
        coordinates: [
          [
            [0, 0],
            [1, 1],
            [0, 2],
            [0, 0],
          ],
        ],
      }),
    ).toBeNull();
  });

  it('Property 38: box corners, nudges and resizes keep the box well formed (Validates: Requirements 18.4, 18.6, 18.7)', () => {
    const wellFormed = (d: BoxDraft): boolean =>
      [d.west, d.south, d.east, d.north].every(Number.isFinite) &&
      d.west < d.east &&
      d.south < d.north;
    fc.assert(
      fc.property(arbPosition, arbPosition, arbDraft, arbDir, arbStep, (a, b, draft, dir, step) => {
        // 18.4: the smaller and larger coordinate of two points with distinct longitude and latitude.
        fc.pre(a[0] !== b[0] && a[1] !== b[1]);
        const corners = boxFromCorners(a, b);
        expect(wellFormed(corners)).toBe(true);
        expect(corners.west).toBe(roundCoord(Math.min(a[0], b[0])));
        expect(corners.east).toBe(roundCoord(Math.max(a[0], b[0])));
        expect(corners.south).toBe(roundCoord(Math.min(a[1], b[1])));
        expect(corners.north).toBe(roundCoord(Math.max(a[1], b[1])));

        // 18.6: a nudge moves the whole box one step and keeps its size.
        const moved = nudgeBox(draft, dir, step);
        expect(wellFormed(moved)).toBe(true);
        expect(moved.east - moved.west).toBeCloseTo(draft.east - draft.west, 9);
        expect(moved.north - moved.south).toBeCloseTo(draft.north - draft.south, 9);
        const dx = moved.west - draft.west;
        const dy = moved.south - draft.south;
        expect(Math.abs(dx)).toBeCloseTo(dir === 'left' || dir === 'right' ? step : 0, 9);
        expect(Math.abs(dy)).toBeCloseTo(dir === 'up' || dir === 'down' ? step : 0, 9);

        // 18.7: a resize moves one edge, never the south-west corner, and keeps at least one step.
        const resized = resizeBox(draft, dir, step);
        expect(wellFormed(resized)).toBe(true);
        expect(resized.west).toBe(draft.west);
        expect(resized.south).toBe(draft.south);
        if (dir === 'left' || dir === 'right') {
          expect(resized.north).toBe(draft.north);
          expect(resized.east - resized.west).toBeGreaterThanOrEqual(step - 1e-9);
        } else {
          expect(resized.east).toBe(draft.east);
          expect(resized.north - resized.south).toBeGreaterThanOrEqual(step - 1e-9);
        }
      }),
    );
  });

  it('formats corners with 6 decimals (18.5) and rounds to 7 (no drift after many nudges)', () => {
    expect(formatCorner(-117.0123456789)).toBe('-117.012346');
    let box: BoxDraft = { west: -117.01, south: 32.53, east: -117.0, north: 32.54 };
    for (let i = 0; i < 1000; i += 1) box = nudgeBox(box, 'right', NUDGE_STEP);
    for (let i = 0; i < 1000; i += 1) box = nudgeBox(box, 'left', NUDGE_STEP);
    expect(box).toEqual({ west: -117.01, south: 32.53, east: -117.0, north: 32.54 });
  });
});
