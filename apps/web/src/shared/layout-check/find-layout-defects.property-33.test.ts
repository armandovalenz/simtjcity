// Feature: web-shell-auth, Property 33: Layout defects are found exactly
// Validates: Requirements 15.19
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { findLayoutDefects, type MeasuredBox } from './find-layout-defects';

const coord = fc.integer({ min: 0, max: 40 });
const size = fc.integer({ min: 0, max: 20 });
const box = (id: string): fc.Arbitrary<MeasuredBox> =>
  fc.record({
    id: fc.constant(id),
    left: coord,
    top: coord,
    width: size,
    height: size,
    scrollWidth: fc.integer({ min: 0, max: 30 }),
    clientWidth: fc.integer({ min: 0, max: 30 }),
    scrollHeight: fc.integer({ min: 0, max: 30 }),
    clientHeight: fc.integer({ min: 0, max: 30 }),
    clipped: fc.boolean(),
  });
const boxes = fc
  .integer({ min: 0, max: 8 })
  .chain((n) => fc.tuple(...Array.from({ length: n }, (_, i) => box(`b${String(i)}`))));

function intersects(a: MeasuredBox, b: MeasuredBox): boolean {
  return (
    a.width > 0 &&
    a.height > 0 &&
    b.width > 0 &&
    b.height > 0 &&
    a.left < b.left + b.width &&
    b.left < a.left + a.width &&
    a.top < b.top + b.height &&
    b.top < a.top + a.height
  );
}

describe('Property 33: findLayoutDefects', () => {
  it('reports TRUNCATED, CLIPPED and OVERLAP exactly', () => {
    fc.assert(
      fc.property(boxes, (set) => {
        const defects = findLayoutDefects(set);
        const truncated = defects.flatMap((d) => (d.kind === 'TRUNCATED' ? [d.id] : []));
        const clipped = defects.flatMap((d) => (d.kind === 'CLIPPED' ? [d.id] : []));
        const pairs = defects.flatMap((d) => (d.kind === 'OVERLAP' ? [d.ids.join('|')] : []));
        expect(truncated).toEqual(
          set
            .filter((b) => b.scrollWidth > b.clientWidth || b.scrollHeight > b.clientHeight)
            .map((b) => b.id),
        );
        expect(clipped).toEqual(set.filter((b) => b.clipped === true).map((b) => b.id));
        const expectedPairs: string[] = [];
        for (let i = 0; i < set.length; i += 1) {
          for (let j = i + 1; j < set.length; j += 1) {
            if (intersects(set[i] as MeasuredBox, set[j] as MeasuredBox)) {
              expectedPairs.push(`${(set[i] as MeasuredBox).id}|${(set[j] as MeasuredBox).id}`);
            }
          }
        }
        expect(pairs).toEqual(expectedPairs);
      }),
    );
  });

  it('does not report boxes that only touch edges', () => {
    const base = {
      top: 0,
      width: 10,
      height: 10,
      scrollWidth: 10,
      clientWidth: 10,
      scrollHeight: 10,
      clientHeight: 10,
    };
    expect(
      findLayoutDefects([
        { id: 'a', left: 0, ...base },
        { id: 'b', left: 10, ...base },
      ]),
    ).toEqual([]);
  });
});
