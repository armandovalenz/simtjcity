import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveSceneMode } from './scene-mode.js';

describe('Feature: 3d-sumo-scene', () => {
  // Feature: 3d-sumo-scene, Property 10: The scene mode is total and STATES needs every condition
  it('Property 10: The scene mode is total and STATES needs every condition (Validates: Requirements 10.1, 10.2, 10.4, 10.5, 10.6)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<'present' | 'absent'>('present', 'absent'),
        fc.constantFrom<readonly string[] | undefined>(undefined, [], ['k1'], ['k1', 'k2']),
        fc.boolean(),
        (geometry, signalStateKeys, signalsVerified) => {
          const mode = deriveSceneMode({ geometry, signalStateKeys, signalsVerified });
          expect(['STATES', 'POLES_ONLY', 'NO_SIGNALS', 'ABSENT']).toContain(mode);
          const all =
            geometry === 'present' &&
            signalStateKeys !== undefined &&
            signalStateKeys.length > 0 &&
            signalsVerified;
          expect(mode === 'STATES').toBe(all);
        },
      ),
    );
  });
});
