import type { Position } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalBoxBytes, isAxisAlignedBox } from './box.js';
import { boxExtentArbitrary, boxRing, boxRingForm } from './testing/index.js';

describe('canonicalBoxBytes', () => {
  it('Property 2: Canonical boundary bytes do not depend on ring orientation or start corner. Validates: Requirements 1.9', () => {
    fc.assert(
      fc.property(boxExtentArbitrary, (extent) => {
        const canonical = boxRing(extent);
        const reference = canonicalBoxBytes({ type: 'Polygon', coordinates: [canonical] });
        for (let start = 0; start < 4; start += 1) {
          for (const reversed of [false, true]) {
            const form = boxRingForm(extent, start, reversed);
            const bytes = canonicalBoxBytes({ type: 'Polygon', coordinates: [form] });
            expect(Buffer.from(bytes).equals(Buffer.from(reference))).toBe(true);
          }
        }
        const text = new TextDecoder().decode(reference);
        expect(text.endsWith('\n')).toBe(true);
        const parsed = JSON.parse(text) as { type: string; coordinates: Position[][] };
        expect(parsed.coordinates[0]).toEqual(canonical); // counterclockwise from south-west
        expect(isAxisAlignedBox(parsed)).toBe(true);
      }),
    );
  });
});
