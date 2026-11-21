import { describe, expect, it } from 'vitest';
import { deriveSceneMode, transitInconsistent, transitMessage } from './scene-mode.js';

describe('deriveSceneMode', () => {
  it('covers the nine combinations (10.1, 10.2, 10.4, 10.5)', () => {
    const table: [boolean, string[] | undefined, boolean, string][] = [
      [false, undefined, false, 'ABSENT'],
      [false, undefined, true, 'ABSENT'],
      [false, [], false, 'ABSENT'],
      [false, ['k'], true, 'ABSENT'],
      [true, undefined, false, 'POLES_ONLY'],
      [true, undefined, true, 'POLES_ONLY'],
      [true, [], false, 'NO_SIGNALS'],
      [true, ['k'], false, 'POLES_ONLY'],
      [true, ['k'], true, 'STATES'],
    ];
    for (const [present, keys, verified, mode] of table) {
      expect(
        deriveSceneMode({
          geometry: present ? 'present' : 'absent',
          signalStateKeys: keys,
          signalsVerified: verified,
        }),
      ).toBe(mode);
    }
  });
});

describe('transitMessage', () => {
  it('covers the six combinations (13.2 to 13.4)', () => {
    expect(transitMessage({ transitRouteCount: 0, busVehiclesSeen: false })).toBe('noTransitLines');
    expect(transitMessage({ transitRouteCount: undefined, busVehiclesSeen: false })).toBe(
      'transitUndetermined',
    );
    expect(transitMessage({ transitRouteCount: 3, busVehiclesSeen: false })).toBe(
      'transitNoBusRan',
    );
    expect(transitMessage({ transitRouteCount: 3, busVehiclesSeen: true })).toBe('none');
    expect(transitMessage({ transitRouteCount: undefined, busVehiclesSeen: true })).toBe('none');
  });

  it('gives none for the contradictory case: bus seen, count 0 (13.3)', () => {
    const i = { transitRouteCount: 0, busVehiclesSeen: true };
    expect(transitMessage(i)).toBe('none');
    expect(transitInconsistent(i)).toBe(true);
    expect(transitInconsistent({ transitRouteCount: 0, busVehiclesSeen: false })).toBe(false);
  });
});
