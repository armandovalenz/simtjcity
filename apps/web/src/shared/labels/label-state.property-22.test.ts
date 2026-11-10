// Feature: web-shell-auth, Property 22: The Label_Bar always shows the required labels and at most one data mode
// Validates: Requirements 9.1, 9.2, 9.3, 9.4
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveLabels, type LabelInputs } from './label-state';

const dataMode = fc.record({
  playback: fc.constantFrom('LIVE', 'REPLAY', 'NO_RUN', null),
  realtime: fc.constantFrom('LIVE', null),
});
const inputs: fc.Arbitrary<LabelInputs> = fc.record({
  authenticated: fc.boolean(),
  fallbackMode: fc.constantFrom('off', 'precomputed'),
  simulatedClaims: fc.array(fc.constantFrom('editor', 'playback', 'realtime', 'comparison'), {
    maxLength: 4,
  }),
  dataMode,
});

const ORDER = ['SYNTHETIC_DEMAND', 'PRECOMPUTED', 'SIMULATED', 'DATA_MODE'];
const MODES = ['LIVE', 'REPLAY', 'NO_RUN'];

describe('Property 22: deriveLabels', () => {
  it('shows the required labels, at most one data mode, in fixed order without duplicates', () => {
    fc.assert(
      fc.property(inputs, (i) => {
        const ids: string[] = deriveLabels(i).map((l) => l.id);
        expect(ids.includes('SYNTHETIC_DEMAND')).toBe(i.authenticated);
        expect(ids.includes('PRECOMPUTED')).toBe(
          i.authenticated && i.fallbackMode === 'precomputed',
        );
        expect(ids.includes('SIMULATED')).toBe(i.simulatedClaims.length > 0);
        const modes = ids.filter((id) => MODES.includes(id));
        expect(modes.length).toBeLessThanOrEqual(1);
        const expectedMode = i.dataMode.playback ?? i.dataMode.realtime;
        expect(modes).toEqual(expectedMode === null ? [] : [expectedMode]);
        expect(new Set(ids).size).toBe(ids.length);
        const ranks = ids.map((id) => ORDER.indexOf(MODES.includes(id) ? 'DATA_MODE' : id));
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
      }),
    );
  });
});
