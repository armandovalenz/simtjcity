// Feature: 3d-sumo-scene, Property 7: SignalStateChunk round trip and decode preservation
//
// Contract half (task 1.4): for any valid SignalStateChunk, serializing to canonical JSON, parsing
// in TypeScript and serializing again gives the same bytes and an equal value. The Python half of
// the same round trip (parse in Python, serialize, compare with the TS-written bytes) is
// `simtj_contracts/test_property_07_signal_state_chunk_round_trip.py`, which reads the
// TS-written corpus `fixtures/parity/ts/corpus-SignalStateChunk.jsonl.gz`. The decode-preservation
// half is `@simtj/playback` task 7.12.
//
// Validates: Requirements 5.9
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { canonicalJson } from '../canonical-json.js';
import { signalStateChunkArbitrary } from '../testing/arbitraries.js';
import { parseContract } from '../validate.js';

describe('Feature: 3d-sumo-scene', () => {
  it('Property 7: SignalStateChunk round trip and decode preservation (contract half) (Validates: Requirements 5.9)', () => {
    fc.assert(
      fc.property(signalStateChunkArbitrary, (chunk) => {
        const first = parseContract('SignalStateChunk', chunk);
        expect(first.ok, JSON.stringify(first)).toBe(true);
        if (!first.ok) return;
        const bytes = canonicalJson(first.value);
        const second = parseContract('SignalStateChunk', JSON.parse(bytes));
        expect(second.ok).toBe(true);
        if (!second.ok) return;
        expect(second.value).toEqual(first.value);
        expect(canonicalJson(second.value)).toBe(bytes);
        expect(JSON.parse(bytes)).toEqual(chunk);
      }),
    );
  });
});
