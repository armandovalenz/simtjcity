// Feature: 2d-editor, Property 5: The undo stack keeps the newest 200 entries
import { CURRENT_SCHEMA_VERSION, type PatchSet } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_UNDO_ENTRIES, emptyHistory, record } from './history.js';

/** Distinct previous states; only their identity matters to `record`. */
const state = (i: number): PatchSet => ({
  schemaVersion: CURRENT_SCHEMA_VERSION.PatchSet,
  baseNetworkRevisionId: `net-state-${String(i)}`,
  operations: [],
});

describe('Feature: 2d-editor', () => {
  it('Property 5: The undo stack keeps the newest 200 entries (Validates: Requirements 5.4)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 450 }), (n) => {
        const all = Array.from({ length: n }, (_, i) => state(i));
        let history = emptyHistory;
        for (const previous of all) history = record(history, previous);
        expect(history.past.length).toBe(Math.min(n, MAX_UNDO_ENTRIES));
        // The (n - past.length + 1)-th to n-th previous states, in order.
        expect(history.past).toEqual(all.slice(n - history.past.length));
        expect(history.future).toEqual([]);
      }),
    );
  });
});
