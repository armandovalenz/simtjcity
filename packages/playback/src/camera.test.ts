import { describe, expect, it } from 'vitest';
import { deriveEntryCamera, reconcileCamera } from './camera.js';

const base = { center: [-117.0, 32.52] as const, zoom: 14, bearing: 20, pitch: 0 };

describe('camera', () => {
  it('raises a flat pitch to 60 and keeps a steep one (1.2)', () => {
    expect(deriveEntryCamera(base)).toEqual({ ...base, pitch: 60 });
    expect(deriveEntryCamera({ ...base, pitch: 50 }).pitch).toBe(50);
  });
  it('treats tiny center and bearing differences as equal, and wraps the bearing (1.1)', () => {
    const entry = deriveEntryCamera({ ...base, bearing: 359.95 });
    expect(
      reconcileCamera(entry, { ...entry, center: [-117.00000005, 32.52], bearing: -0.02 }),
    ).toBeNull();
    expect(reconcileCamera(entry, { ...entry, bearing: 10 })?.bearing).toBe(10);
  });
});
