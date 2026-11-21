// Property tests of desire lines (2d-editor Correctness Properties 50 to 53, Requirement 23).
import { VEHICLE_CLASSES, type OdCell } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_DESIRE_LINE_WIDTH_PX,
  MIN_DESIRE_LINE_WIDTH_PX,
  desireLineWidth,
  deriveDesireLines,
} from './desire-lines';

const zoneIds = ['a', 'b', 'c', 'd'];
const kind = (id: string): 'INTERNAL' | 'SURROUNDING' | null =>
  id === 'a' ? 'INTERNAL' : zoneIds.includes(id) ? 'SURROUNDING' : null;
const cell: fc.Arbitrary<OdCell> = fc.record({
  originZoneId: fc.constantFrom(...zoneIds),
  destinationZoneId: fc.constantFrom(...zoneIds),
  vehicleClass: fc.constantFrom(...VEHICLE_CLASSES),
  vehiclesPerHour: fc.integer({ min: 0, max: 10_000 }),
});

describe('Feature: 2d-editor, desire lines', () => {
  it('Property 50: Desire line width is monotone in volume. Validates: Requirements 23.12', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        fc.integer({ min: 1, max: 100_000 }),
        (a, b, max) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          const m = Math.max(max, hi);
          return (desireLineWidth(lo, m) ?? 0) <= (desireLineWidth(hi, m) ?? 0);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('Property 51: Zero volume draws nothing, and the largest volume draws the widest line. Validates: Requirements 23.13', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100_000 }), (max) => {
        expect(desireLineWidth(0, max)).toBeNull();
        expect(desireLineWidth(-5, max)).toBeNull();
        expect(desireLineWidth(max, max)).toBe(MAX_DESIRE_LINE_WIDTH_PX);
        return true;
      }),
      { numRuns: 100 },
    );
  });

  it('Property 52: Desire line widths stay inside their bounds. Validates: Requirements 23.14', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (volume, max) => {
          const w = desireLineWidth(Math.min(volume, max), max);
          return w !== null && w >= MIN_DESIRE_LINE_WIDTH_PX && w <= MAX_DESIRE_LINE_WIDTH_PX;
        },
      ),
      { numRuns: 100 },
    );
  });

  it('Property 53: Desire lines conserve volume. Validates: Requirements 23.1, 23.2, 23.9', () => {
    fc.assert(
      fc.property(fc.array(cell, { maxLength: 40 }), (cells) => {
        const d = deriveDesireLines(cells, kind);
        const drawn = d.lines.reduce((n, l) => n + l.volume, 0);
        const same = d.sameZone.reduce((n, s) => n + s.volume, 0);
        const total = cells.reduce((n, c) => n + c.vehiclesPerHour, 0);
        expect(drawn + same).toBe(total);
        // one line per ordered pair, flagged through only between two outside places
        expect(new Set(d.lines.map((l) => l.lineId)).size).toBe(d.lines.length);
        for (const l of d.lines) {
          expect(l.through).toBe(
            kind(l.originZoneId) === 'SURROUNDING' && kind(l.destinationZoneId) === 'SURROUNDING',
          );
          expect(l.volume).toBeGreaterThan(0);
        }
        return true;
      }),
      { numRuns: 100 },
    );
  });
});
