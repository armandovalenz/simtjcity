import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SNAPSHOT_LISTS, diffSnapshots, containsAnyValue, type ResourceSnapshot } from './snapshot.js';

const ids = fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g'), { maxLength: 7 });
const snap: fc.Arbitrary<ResourceSnapshot> = fc
  .tuple(ids, ids, ids, ids, ids, ids)
  .map(([runs, versions, comparisons, reports, proposals, members]) => ({ runs, versions, comparisons, reports, proposals, members }));

describe('Feature: integrated-e2e', () => {
  it('Property 14: Snapshot difference (Validates: Requirements 7.7, 13.10)', () => {
    // Feature: integrated-e2e, Property 14: Snapshot difference
    // @req REQ-INTEGRATED-E2E-07
    fc.assert(
      fc.property(snap, snap, fc.integer(), (a, b, k) => {
        const d = diffSnapshots(a, b);
        const rev = (xs: readonly string[]) => (k % 2 === 0 ? [...xs].reverse() : xs);
        const b2 = Object.fromEntries(SNAPSHOT_LISTS.map((l) => [l, rev(b[l])])) as unknown as ResourceSnapshot;
        expect(diffSnapshots(a, b2)).toEqual(d);
        for (const l of SNAPSHOT_LISTS) {
          const sa = new Set(a[l]);
          const sb = new Set(b[l]);
          const entry = d.find((x) => x.list === l);
          const added = [...sb].filter((x) => !sa.has(x)).sort();
          const removed = [...sa].filter((x) => !sb.has(x)).sort();
          if (added.length === 0 && removed.length === 0) expect(entry).toBeUndefined();
          else expect(entry).toEqual({ list: l, added, removed });
        }
        expect(diffSnapshots(a, a)).toEqual([]);
      }),
    );
  });
  it('containsAnyValue finds a value and ignores empty strings', () => {
    expect(containsAnyValue({ x: 'run-123' }, ['run-123'])).toBe(true);
    expect(containsAnyValue({ x: 'run-123' }, ['', 'run-9'])).toBe(false);
  });
});
