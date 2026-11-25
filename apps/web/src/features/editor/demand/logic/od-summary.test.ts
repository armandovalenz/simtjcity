// The trips summary beside the dialog opener: counts and totals come from the draft rows alone.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbCells } from '../testing/demand-arbitraries';
import { DEFAULT_TIME_PROFILE } from './time-profile';
import { summarizeOd } from './od-summary';

describe('summarizeOd', () => {
  it('Property 1: rows, total vehicles per hour and trips follow the draft (summary of the trips dialog)', () => {
    fc.assert(
      fc.property(arbCells, fc.integer({ min: 1, max: 6 }), (cells, hours) => {
        const rows = cells.map((cell, k) => ({ rowKey: `row-${String(k)}`, cell }));
        const profile = {
          ...DEFAULT_TIME_PROFILE,
          timeWindow: { startSeconds: 0, endSeconds: hours * 3600 },
        };
        const s = summarizeOd(rows, profile);
        const vph = cells.reduce((sum, c) => sum + c.vehiclesPerHour, 0);
        expect(s.rowCount).toBe(cells.length);
        expect(s.vehiclesPerHour).toBe(vph);
        expect(s.hours).toBe(hours);
        expect(s.trips).toBe(vph * hours);
      }),
    );
  });

  it('the default 07:00 to 08:00 window is one hour, and no rows give zero', () => {
    expect(summarizeOd([], DEFAULT_TIME_PROFILE)).toEqual({
      rowCount: 0,
      vehiclesPerHour: 0,
      trips: 0,
      hours: 1,
    });
  });
});
