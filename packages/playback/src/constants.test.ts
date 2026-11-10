import { describe, expect, it } from 'vitest';
import { PLAYBACK_SPEEDS, TERRAIN_EXAGGERATION, TICKS_PER_SECOND } from './constants.js';

describe('constants', () => {
  it('keeps the terrain exaggeration at exactly 1.0 (14.9)', () => {
    expect(TERRAIN_EXAGGERATION).toBe(1.0);
  });
  it('lists exactly the selectable speeds (4.2)', () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([0.25, 0.5, 1, 2, 4, 8, 16]);
  });
  it('uses integer microsecond ticks (PB-6)', () => {
    expect(TICKS_PER_SECOND).toBe(1_000_000);
  });
});
