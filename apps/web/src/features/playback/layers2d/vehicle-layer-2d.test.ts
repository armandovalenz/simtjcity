import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VehicleState } from '@simtj/playback';
import { describe, expect, it, vi } from 'vitest';
import { FakeMap2D } from '../testing/fake-map-2d';
import { ICON_MIN_ZOOM } from './constants-2d';
import { LAYER_IDS_2D } from './layer-ids-2d';
import { createVehicleLayer2D } from './vehicle-layer-2d';

const here = dirname(fileURLToPath(import.meta.url));

const state = (id: string, type: string, i = 0): VehicleState => ({
  vehicleId: id,
  vehicleType: type,
  lon: -117.02 + i * 0.001,
  lat: 32.52,
  headingDeg: 90,
  trackIndex: i,
});

function make(states: VehicleState[], extra: { version?: () => number; now?: () => number } = {}) {
  const map = new FakeMap2D();
  const sample = vi.fn((_t: number, out: VehicleState[]) => {
    states.forEach((s, i) => {
      out[i] = s;
    });
    return states.length;
  });
  const onStats = vi.fn();
  const onError = vi.fn();
  const layer = createVehicleLayer2D({
    map,
    sample,
    onStats,
    onError,
    ...(extra.version === undefined ? {} : { version: extra.version }),
    ...(extra.now === undefined ? {} : { nowMs: extra.now }),
  });
  return { map, layer, sample, onStats, onError };
}

const lastFeatures = (map: FakeMap2D): Array<{ properties: Record<string, unknown> }> => {
  const calls = map.setData(LAYER_IDS_2D.source).mock.calls;
  const last = calls[calls.length - 1] as [
    { features: Array<{ properties: Record<string, unknown> }> },
  ];
  return last[0].features;
};

describe('createVehicleLayer2D', () => {
  it('adds one source and two layers with the design paint and layout (17.5, 17.8)', () => {
    const { map } = make([]);
    expect([...map.sources.keys()]).toEqual([LAYER_IDS_2D.source]);
    expect(map.layers.map((l) => l.id)).toEqual([LAYER_IDS_2D.icons, LAYER_IDS_2D.circles]);
    const icons = map.layerSpec(LAYER_IDS_2D.icons) as {
      layout: Record<string, unknown>;
      minzoom: number;
      type: string;
    };
    expect(icons.type).toBe('symbol');
    expect(icons.layout['icon-rotate']).toEqual(['get', 'headingDeg']);
    expect(icons.layout['icon-rotation-alignment']).toBe('map');
    expect(icons.layout['icon-pitch-alignment']).toBe('map');
    expect(icons.layout['icon-allow-overlap']).toBe(true);
    expect(icons.layout['icon-ignore-placement']).toBe(true);
    expect(icons.layout).not.toHaveProperty('text-field');
    const circles = map.layerSpec(LAYER_IDS_2D.circles) as { maxzoom: number; type: string };
    expect(circles.type).toBe('circle');
    // Exactly one of the two is visible at any zoom (17.8).
    expect(icons.minzoom).toBe(ICON_MIN_ZOOM);
    expect(circles.maxzoom).toBe(icons.minzoom);
    // Added on top, with no beforeId, above the editor's network.
    expect(map.layers.every((l) => l.beforeId === undefined)).toBe(true);
  });

  it('calls setData once for equal inputs and again when the time changes (16.5)', () => {
    const { map, layer } = make([state('a', 'passenger')]);
    layer.update(1);
    layer.update(1);
    expect(map.setData(LAYER_IDS_2D.source)).toHaveBeenCalledTimes(1);
    layer.update(2);
    expect(map.setData(LAYER_IDS_2D.source)).toHaveBeenCalledTimes(2);
  });

  it('redraws at an unchanged time when the window version changes (16.5)', () => {
    let version = 0;
    const { map, layer } = make([state('a', 'passenger')], { version: () => version });
    layer.update(1);
    version = 1;
    layer.update(1);
    expect(map.setData(LAYER_IDS_2D.source)).toHaveBeenCalledTimes(2);
  });

  it('redraws at an unchanged time when the shown limit changes (20.4)', () => {
    const { map, layer } = make([state('a', 'passenger'), state('b', 'truck', 1)]);
    layer.update(1);
    layer.setShownLimit(1);
    layer.update(1);
    expect(map.setData(LAYER_IDS_2D.source)).toHaveBeenCalledTimes(2);
    expect(lastFeatures(map)).toHaveLength(1);
    layer.setShownLimit(null);
    layer.update(1);
    expect(lastFeatures(map)).toHaveLength(2);
  });

  it('shows the same stable subset for a limit as the 3D layer does (20.4)', () => {
    const states = ['v1', 'v2', 'v3', 'v4', 'v5'].map((id, i) => state(id, 'passenger', i));
    const { map, layer } = make(states);
    layer.setShownLimit(3);
    layer.update(1);
    const first = lastFeatures(map).map((f) => f.properties['vehicleId']);
    layer.update(2);
    const second = lastFeatures(map).map((f) => f.properties['vehicleId']);
    expect(first).toHaveLength(3);
    expect(second).toEqual(first);
  });

  it('gives a motorcycle the generic class and registers no motorcycle image (17.2)', () => {
    const { map, layer } = make([state('m', 'motorcycle')]);
    layer.update(1);
    expect(lastFeatures(map)[0]?.properties['iconClass']).toBe('generic');
    expect([...map.images.keys()].some((id) => id.includes('motorcycle'))).toBe(false);
  });

  it('reports the visible count per class and the total (17.12)', () => {
    const { layer } = make([
      state('a', 'passenger'),
      state('b', 'taxi', 1),
      state('c', 'bus', 2),
      state('d', 'hovercraft', 3),
    ]);
    layer.update(1);
    const s = layer.getStats();
    expect(s.shown).toBe(4);
    expect(s.total).toBe(4);
    expect(Object.fromEntries(s.counts)).toEqual({ car: 2, truck: 0, bus: 1, generic: 1 });
  });

  it('calls onStats at most 4 times per second (16.5)', () => {
    let now = 0;
    const { layer, onStats } = make([state('a', 'passenger')], { now: () => now });
    for (let i = 0; i < 10; i += 1) {
      now = i * 50; // 20 updates per second
      layer.update(i);
    }
    // 0 ms, 250 ms (the 5th call), and nothing between: 2 calls in 450 ms.
    expect(onStats).toHaveBeenCalledTimes(2);
  });

  it('re-registers a dropped icon on style.load (17.9)', () => {
    const { map } = make([]);
    map.images.delete('simtj-pb2d-car');
    map.emit('style.load');
    expect(map.images.has('simtj-pb2d-car')).toBe(true);
  });

  it('reports a sampler error through onError and keeps going', () => {
    const map = new FakeMap2D();
    const onError = vi.fn();
    const layer = createVehicleLayer2D({
      map,
      sample: () => {
        throw new Error('boom');
      },
      onError,
    });
    layer.update(1);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('leaves the map as it found it after two mounts and unmounts (16.13)', () => {
    const map = new FakeMap2D();
    const before = {
      sources: [...map.sources.keys()],
      layers: map.layers.map((l) => l.id),
      images: [...map.images.keys()],
      handlers: map.handlerCount(),
    };
    for (let i = 0; i < 2; i += 1) {
      const layer = createVehicleLayer2D({ map, sample: () => 0, onError: vi.fn() });
      layer.update(1);
      layer.dispose();
      layer.dispose(); // idempotent
    }
    expect({
      sources: [...map.sources.keys()],
      layers: map.layers.map((l) => l.id),
      images: [...map.images.keys()],
      handlers: map.handlerCount(),
    }).toEqual(before);
  });

  it('does nothing after dispose', () => {
    const { map, layer } = make([state('a', 'passenger')]);
    layer.dispose();
    layer.update(1);
    expect(map.sources.size).toBe(0);
  });
});

describe('Replay 2D has no Three.js (16.2)', () => {
  const dirs = [here, join(here, '..', 'replay')];
  it('imports no `three` under layers2d/ or replay/', () => {
    const files = dirs.flatMap((d) =>
      readdirSync(d)
        .filter((f) => /\.(ts|tsx)$/.test(f))
        .map((f) => join(d, f)),
    );
    expect(files.length).toBeGreaterThan(5);
    const hits = files.filter((f) =>
      /from\s+['"]three(\/|['"])|require\(['"]three/.test(readFileSync(f, 'utf8')),
    );
    expect(hits).toEqual([]);
  });
});
