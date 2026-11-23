import { ICON_CLASSES } from '@simtj/playback';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeMap2D } from '../testing/fake-map-2d';
import { iconMask, maskRects, registerVehicleIcons, removeVehicleIcons } from './vehicle-icons';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('iconMask', () => {
  it('gives every pair of classes a different silhouette (17.4)', () => {
    const masks = ICON_CLASSES.map((c) => iconMask(c));
    for (let i = 0; i < masks.length; i += 1) {
      for (let j = i + 1; j < masks.length; j += 1) {
        const a = masks[i];
        const b = masks[j];
        expect(a?.data).not.toEqual(b?.data);
        // Not a color difference: compare the inside/outside pattern only.
        expect(maskRects(a as NonNullable<typeof a>)).not.toEqual(
          maskRects(b as NonNullable<typeof b>),
        );
      }
    }
  });
  it('has the same width and height for every class, with an 8 px buffer', () => {
    const sizes = new Set(
      ICON_CLASSES.map((c) => `${String(iconMask(c).width)}x${String(iconMask(c).height)}`),
    );
    expect(sizes).toEqual(new Set(['48x48']));
  });
  it('draws a north-up silhouette: the vehicle is longer than it is wide', () => {
    for (const c of ICON_CLASSES) {
      const rects = maskRects(iconMask(c));
      const ys = rects.map((r) => r.y);
      const xs = rects.flatMap((r) => [r.x, r.x + r.width]);
      expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(Math.max(...xs) - Math.min(...xs));
    }
  });
  it('is deterministic', () => {
    expect(iconMask('bus').data).toEqual(iconMask('bus').data);
  });
});

describe('registerVehicleIcons', () => {
  it('adds exactly four SDF images and none twice (17.3)', () => {
    const map = new FakeMap2D();
    const added = registerVehicleIcons(map);
    expect(added).toHaveLength(4);
    expect([...map.images.keys()].sort()).toEqual([
      'simtj-pb2d-bus',
      'simtj-pb2d-car',
      'simtj-pb2d-generic',
      'simtj-pb2d-truck',
    ]);
    for (const image of map.images.values()) expect(image).toEqual({ sdf: true, pixelRatio: 2 });
    expect(registerVehicleIcons(map)).toEqual([]);
    expect(map.addImageCalls).toBe(4);
  });
  it('adds only the image the map dropped (17.9)', () => {
    const map = new FakeMap2D();
    registerVehicleIcons(map);
    map.images.delete('simtj-pb2d-bus');
    expect(registerVehicleIcons(map)).toEqual(['simtj-pb2d-bus']);
    expect(map.addImageCalls).toBe(5);
  });
  it('uses no fetch and no Image (17.3)', () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const ImageSpy = vi.fn();
    vi.stubGlobal('Image', ImageSpy);
    registerVehicleIcons(new FakeMap2D());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ImageSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it('removes only what it added', () => {
    const map = new FakeMap2D();
    map.addImage('someone-elses', {}, {});
    const added = registerVehicleIcons(map);
    removeVehicleIcons(map, added);
    expect([...map.images.keys()]).toEqual(['someone-elses']);
  });
});
