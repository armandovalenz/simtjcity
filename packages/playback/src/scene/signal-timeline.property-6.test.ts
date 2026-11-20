import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { arbSignalRows, chunkFromRows, referenceState } from '../testing/scene-arbitraries.js';
import { decodeSignalChunk } from './signal-decoder.js';
import { stateAt, statesAt } from './signal-timeline.js';

const ids = { runId: 'run-zonario01', networkRevisionId: 'net-zonario01' };

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 6: The Signal_Timeline equals the reference step function and has no history
  it('Property 6: The Signal_Timeline equals the reference step function and has no history (Validates: Requirements 8.1, 8.9, 8.10)', () => {
    fc.assert(
      fc.property(
        arbSignalRows,
        fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 20 }),
        (s, fractions) => {
          const decoded = decodeSignalChunk(chunkFromRows(s, ids), {
            ...ids,
            knownTlsIds: new Set([s.tlsId]),
          });
          expect(decoded.ok).toBe(true);
          if (!decoded.ok) return;
          const sig = decoded.chunk.signals.get(s.tlsId);
          if (sig === undefined) throw new Error('missing signal');
          // A sequence of seeks and advances: every lookup is a pure function of (chunk, t).
          let last = 0;
          for (const [i, fraction] of fractions.entries()) {
            const t = i % 2 === 0 ? fraction * s.rows.length * 0.999 : last + fraction;
            const clamped = Math.min(t, s.rows.length - 1e-6);
            expect(stateAt(sig, clamped)).toBe(referenceState(s, clamped));
            last = clamped;
          }
          // History independence: after the walk, one fresh lookup gives the same states.
          const fresh = statesAt(decoded.chunk, last).get(s.tlsId);
          expect(fresh).toBe(referenceState(s, last));
          expect(stateAt(sig, last)).toBe(fresh);
        },
      ),
    );
  });
});
