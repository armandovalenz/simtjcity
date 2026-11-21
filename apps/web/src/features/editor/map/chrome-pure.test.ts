// @vitest-environment node
// Pure helpers of the map chrome and status bar (R28 visual shell): scale bar, cursor text, pending count.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pendingChangeCount } from '../panels/StatusBar';
import { formatCursor, scaleBar } from './cursor-store';

describe('Feature: 2d-editor map chrome helpers', () => {
  it('formats the cursor with hemisphere letters, five decimals', () => {
    expect(formatCursor({ lng: -117.01234, lat: 32.53123 })).toEqual({
      lat: '32.53123°N',
      lon: '117.01234°W',
    });
  });
  it('Property: the scale bar never exceeds its pixel budget and is 1, 2 or 5 times a power of ten', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 3, max: 22, noNaN: true }),
        fc.double({ min: -60, max: 60, noNaN: true }),
        (zoom, lat) => {
          const bar = scaleBar(zoom, lat, 120);
          expect(bar.pixels).toBeGreaterThan(0);
          expect(bar.pixels).toBeLessThanOrEqual(120 + 1e-6);
          const mantissa = bar.meters / Math.pow(10, Math.floor(Math.log10(bar.meters) + 1e-9));
          expect([1, 2, 5].some((m) => Math.abs(m - mantissa) < 1e-6)).toBe(true);
        },
      ),
    );
  });
  it('Property: the pending count is symmetric and zero exactly for equal operation sets', () => {
    const ops = fc.uniqueArray(fc.stringMatching(/^op-[a-z0-9]{1,6}$/), { maxLength: 12 });
    fc.assert(
      fc.property(ops, ops, (a, b) => {
        const wrap = (ids: string[]): Array<{ opId: string }> => ids.map((opId) => ({ opId }));
        expect(pendingChangeCount(wrap(a), wrap(b))).toBe(pendingChangeCount(wrap(b), wrap(a)));
        expect(pendingChangeCount(wrap(a), wrap(a))).toBe(0);
        expect(pendingChangeCount(wrap(a), wrap(b)) === 0).toBe(
          a.length === b.length && a.every((id) => b.includes(id)),
        );
      }),
    );
  });
});
