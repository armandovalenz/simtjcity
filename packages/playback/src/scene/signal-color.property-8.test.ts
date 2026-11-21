import { CONNECTION_STATES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { APPEARANCES, APPEARANCE_STYLES, appearanceOf } from './signal-color.js';

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 8: The Signal_Color_Map is total and distinct
  it('Property 8: The Signal_Color_Map is total and distinct (Validates: Requirements 9.3, 9.4, 9.8)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...CONNECTION_STATES), (c) => {
        const a = appearanceOf(c);
        expect(APPEARANCES.filter((x) => x === a)).toHaveLength(1);
      }),
    );
    // Closed set: every pair of distinct appearances differs in color and in shape.
    for (const a of APPEARANCES) {
      for (const b of APPEARANCES) {
        if (a === b) continue;
        expect(APPEARANCE_STYLES[a].color).not.toBe(APPEARANCE_STYLES[b].color);
        expect(APPEARANCE_STYLES[a].shape).not.toBe(APPEARANCE_STYLES[b].shape);
      }
    }
  });
});
