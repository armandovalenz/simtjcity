import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { switchViewMode, type ViewMode } from './view-switch.js';
import { arbReplaySwitchState } from './testing/arbitraries.js';

describe('Feature: 3d-playback', () => {
  // Feature: 3d-playback, Property 24: Switching the view changes only the mode
  it('Property 24: Switching the view changes only the mode (Validates: Requirements 19.12, 19.3, 19.6)', () => {
    fc.assert(
      fc.property(
        arbReplaySwitchState,
        fc.array(fc.constantFrom<ViewMode>('2d', '3d'), { maxLength: 50 }),
        (start, requests) => {
          let s = start;
          for (const mode of requests) {
            const next = switchViewMode(s, mode);
            expect(next.mode).toBe(mode);
            expect({ ...next, mode: s.mode }).toEqual(s);
            if (s.mode === mode) expect(next).toBe(s);
            s = next;
          }
          // Whatever the sequence, nothing but the mode differs from the start state.
          expect({ ...s, mode: start.mode }).toEqual(start);
        },
      ),
    );
  });
});
