import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_LABELS, overlaps, placeLabels, type LabelCandidate, type Rect } from './label-budget';
const c = (id: string, over: Partial<LabelCandidate> = {}): LabelCandidate => ({
  id,
  selected: false,
  kind: 'SURROUNDING',
  size: 1,
  rect: { x: 0, y: 0, width: 10, height: 10 },
  ...over,
});
const zero: Rect = { x: 0, y: 0, width: 0, height: 0 };
describe('placeLabels (R9.1, R9.4)', () => {
  it('ranks selected, then inside places, then larger size, and drops the colliding lower rank', () => {
    const out = placeLabels([
      c('big', { size: 9 }),
      c('inside', { kind: 'INTERNAL', size: 1 }),
      c('picked', { selected: true, size: 0 }),
    ]);
    expect(out.map((l) => l.id)).toEqual(['picked']); // all three collide at the same rectangle
  });
  it('keeps every label that does not collide', () => {
    const out = placeLabels([
      c('a', { rect: { x: 0, y: 0, width: 10, height: 10 } }),
      c('b', { rect: { x: 20, y: 0, width: 10, height: 10 } }),
    ]);
    expect(out.map((l) => l.id).sort()).toEqual(['a', 'b']);
  });
  it('touching rectangles do not collide', () => {
    expect(
      overlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 10, y: 0, width: 10, height: 10 }),
    ).toBe(false);
  });
  it('draws at most 12 even when none collide', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      c(`z${String(i).padStart(2, '0')}`, { rect: { x: i * 20, y: 0, width: 10, height: 10 } }),
    );
    expect(placeLabels(many)).toHaveLength(MAX_LABELS);
  });
});
const rect = fc.record({
  x: fc.integer({ min: 0, max: 200 }),
  y: fc.integer({ min: 0, max: 200 }),
  width: fc.integer({ min: 1, max: 60 }),
  height: fc.integer({ min: 1, max: 30 }),
});
const candidate = fc.record({
  id: fc.uuid(),
  selected: fc.boolean(),
  kind: fc.constantFrom<LabelCandidate['kind'][]>('INTERNAL', 'SURROUNDING'),
  size: fc.nat({ max: 1000 }),
  rect,
});
// Feature: scenario-setup-ux, Property: label budget bounded and collision-free
describe('Feature: scenario-setup-ux (label budget)', () => {
  it('Property: label budget bounded and collision-free (Validates: Requirements 9.4)', () => {
    fc.assert(
      fc.property(fc.array(candidate, { maxLength: 60 }), (candidates) => {
        const placed = placeLabels(candidates);
        expect(placed.length).toBeLessThanOrEqual(MAX_LABELS);
        for (let i = 0; i < placed.length; i += 1) {
          for (let j = i + 1; j < placed.length; j += 1) {
            expect(overlaps(placed[i]?.rect ?? zero, placed[j]?.rect ?? zero)).toBe(false);
          }
        }
        // the order of the input does not change the result
        expect(placeLabels([...candidates].reverse())).toEqual(placed);
        // the best selected label is never dropped for a lower rank
        const best = placeLabels(candidates.filter((x) => x.selected))[0];
        if (best !== undefined) expect(placed.map((p) => p.id)).toContain(best.id);
      }),
    );
  });
});
