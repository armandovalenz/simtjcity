import { signalStateChunkArbitrary } from '@simtj/contracts/testing';
import { parseContract } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeSignalChunk } from './signal-decoder.js';

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 7: SignalStateChunk round trip and decode preservation
  it('Property 7: SignalStateChunk decode preservation (Validates: Requirements 8.11)', () => {
    fc.assert(
      fc.property(signalStateChunkArbitrary, (raw) => {
        const parsed = parseContract('SignalStateChunk', raw);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        const chunk = parsed.value;
        const result = decodeSignalChunk(raw, {
          runId: chunk.runId,
          networkRevisionId: chunk.networkRevisionId,
          knownTlsIds: new Set(chunk.signals.map((s) => s.tlsId)),
        });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.chunk.signals.size).toBe(chunk.signals.length);
        for (const s of chunk.signals) {
          const d = result.chunk.signals.get(s.tlsId);
          expect(d?.initial).toBe(s.initial);
          expect(d?.linkCount).toBe(s.linkCount);
          expect(Array.from(d?.times ?? [])).toEqual(s.changes.map((c) => c.t));
          expect(d?.states).toEqual(s.changes.map((c) => c.state));
        }
      }),
    );
  });
});
