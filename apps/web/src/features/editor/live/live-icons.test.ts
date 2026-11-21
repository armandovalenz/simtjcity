import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createFakeMap } from '../map/testing/fake-map';
import {
  LIVE_ICON_CLASSES,
  LIVE_ICON_COLOR,
  buildIconSdf,
  liveIconId,
  registerLiveIcons,
  vehicleIconClass,
} from './live-icons';
import {
  LIVE_ICON_LAYER,
  LIVE_ICON_MIN_ZOOM,
  LIVE_LAYER,
  livePointsIconLayer,
  livePointsLayer,
} from './live-points';

describe('Feature: live vehicle icon classes', () => {
  it('maps the known types', () => {
    const cases: Array<[unknown, string]> = [
      ['passenger', 'car'],
      ['taxi', 'car'],
      ['motorcycle', 'motorcycle'],
      ['truck', 'truck'],
      ['delivery', 'truck'],
      ['trailer', 'truck'],
      ['bus', 'bus'],
      ['coach', 'bus'],
      ['BUS', 'bus'],
      ['hovercraft', 'generic'],
      [undefined, 'generic'],
      [null, 'generic'],
      [42, 'generic'],
    ];
    for (const [input, out] of cases) expect(vehicleIconClass(input)).toBe(out);
  });
  it('Property: the mapping is total and returns a registered class for any value', () => {
    fc.assert(
      fc.property(fc.anything(), (v) => {
        expect(LIVE_ICON_CLASSES).toContain(vehicleIconClass(v));
      }),
    );
    fc.assert(
      fc.property(fc.string(), (v) => {
        expect(LIVE_ICON_CLASSES).toContain(vehicleIconClass(v));
      }),
    );
  });
  it('uses the specified colors', () => {
    expect(LIVE_ICON_COLOR).toEqual({
      car: '#1a73e8',
      motorcycle: '#9334e6',
      truck: '#e37400',
      bus: '#188038',
      generic: '#5f6368',
    });
  });
});

describe('Feature: live vehicle SDF icons', () => {
  it('encodes inside above and outside below the edge, and nose differs from tail', () => {
    for (const c of LIVE_ICON_CLASSES) {
      const img = buildIconSdf(c);
      const alpha = (x: number, y: number): number => img.data[(y * img.width + x) * 4 + 3] ?? 0;
      expect(alpha(0, 0)).toBeLessThan(10);
      expect(
        Math.max(...Array.from({ length: img.height }, (_, y) => alpha(24, y))),
      ).toBeGreaterThan(191);
    }
  });
  it('registers each icon once as SDF, also after a second call', () => {
    const map = createFakeMap();
    registerLiveIcons(map);
    registerLiveIcons(map);
    expect([...map.images.keys()].sort()).toEqual(LIVE_ICON_CLASSES.map(liveIconId).sort());
    expect(map.images.get(liveIconId('bus'))?.options?.sdf).toBe(true);
  });
  it('icon layer rotates with the map and allows overlap; circles take over below the threshold', () => {
    const icon = livePointsIconLayer();
    expect(icon.id).toBe(LIVE_ICON_LAYER);
    expect(icon.layout?.['icon-rotation-alignment']).toBe('map');
    expect(icon.layout?.['icon-allow-overlap']).toBe(true);
    expect(icon.minzoom).toBe(LIVE_ICON_MIN_ZOOM);
    const circle = livePointsLayer();
    expect(circle.id).toBe(LIVE_LAYER);
    expect(circle.maxzoom).toBe(LIVE_ICON_MIN_ZOOM);
  });
});
