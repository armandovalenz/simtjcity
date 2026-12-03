// Guided-tour seed: the mirrored key and value match the web app, and the init script writes them.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOUR_SEEN_KEY, TOUR_SEEN_VALUE, writeTourSeen } from './tour-seen.js';

const TOUR_STORAGE_SOURCE = fileURLToPath(
  new URL('../../../apps/web/src/shared/tour/tour-storage.ts', import.meta.url),
);

describe('tour-seen seed', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('mirrors TOUR_SEEN_KEY and SEEN_VALUE in apps/web/src/shared/tour/tour-storage.ts', () => {
    const src = readFileSync(TOUR_STORAGE_SOURCE, 'utf8');
    const version = /export const TOUR_VERSION = (\d+);/.exec(src)?.[1];
    const keyTemplate = /export const TOUR_SEEN_KEY = `([^`]*)`;/.exec(src)?.[1];
    const value = /const SEEN_VALUE = '([^']*)';/.exec(src)?.[1];
    expect(version, 'TOUR_VERSION not found in tour-storage.ts').toBeDefined();
    expect(keyTemplate, 'TOUR_SEEN_KEY not found in tour-storage.ts').toBe(
      'simtj.tour.v${String(TOUR_VERSION)}.seen',
    );
    expect(TOUR_SEEN_KEY).toBe(`simtj.tour.v${String(version)}.seen`);
    expect(TOUR_SEEN_VALUE).toBe(value);
  });

  it('writes the flag into localStorage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      setItem: (k: string, v: string) => store.set(k, v),
    });
    writeTourSeen({ key: TOUR_SEEN_KEY, value: TOUR_SEEN_VALUE });
    expect([...store]).toEqual([['simtj.tour.v1.seen', '1']]);
  });

  it('does not throw on an origin without storage (opaque origin, blocked storage)', () => {
    vi.stubGlobal('localStorage', {
      setItem: () => {
        throw new DOMException('denied', 'SecurityError');
      },
    });
    expect(() => {
      writeTourSeen({ key: TOUR_SEEN_KEY, value: TOUR_SEEN_VALUE });
    }).not.toThrow();
  });
});
