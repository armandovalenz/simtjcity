import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { sliderKeyValue } from './slider-keys';
describe('slider keyboard stepping', () => {
  it('steps by 1 and 10 and jumps to the bounds', () => {
    expect(sliderKeyValue('ArrowRight', 10, 1, 300)).toBe(11);
    expect(sliderKeyValue('ArrowDown', 10, 1, 300)).toBe(9);
    expect(sliderKeyValue('PageUp', 10, 1, 300)).toBe(20);
    expect(sliderKeyValue('Home', 10, 1, 300)).toBe(1);
    expect(sliderKeyValue('End', 10, 1, 300)).toBe(300);
    expect(sliderKeyValue('a', 10, 1, 300)).toBeNull();
  });
  it('Property: every key result stays within the bounds', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(
          'ArrowRight',
          'ArrowLeft',
          'ArrowUp',
          'ArrowDown',
          'PageUp',
          'PageDown',
          'Home',
          'End',
        ),
        fc.integer({ min: 1, max: 300 }),
        (key, value) => {
          const next = sliderKeyValue(key, value, 1, 300);
          expect(next).not.toBeNull();
          expect(next as number).toBeGreaterThanOrEqual(1);
          expect(next as number).toBeLessThanOrEqual(300);
        },
      ),
    );
  });
});
