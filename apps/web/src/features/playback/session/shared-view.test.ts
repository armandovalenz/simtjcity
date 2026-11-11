import { describe, expect, it, vi } from 'vitest';
import type { SharedViewState } from '../../../shared';
import { enterSharedView, exitSharedView, type ViewBus, type ViewMap } from './shared-view';

function fakeMap(actual: { zoom: number; pitch: number }) {
  let idle: (() => void) | null = null;
  const jumpTo = vi.fn();
  const map: ViewMap = {
    jumpTo,
    getCenter: () => ({ lng: -117.02, lat: 32.52 }),
    getZoom: () => actual.zoom,
    getBearing: () => 10,
    getPitch: () => actual.pitch,
    once: (_type, fn) => {
      idle = fn;
    },
  };
  return { map, jumpTo, fireIdle: () => idle?.() };
}

function fakeBus(initial: SharedViewState | null) {
  let value = initial;
  const set = vi.fn((_name: 'map.view', v: SharedViewState | null) => {
    value = v;
    return true;
  });
  const bus: ViewBus = { get: () => value, set };
  return { bus, set, current: () => value };
}

const START: SharedViewState = {
  center: [-117.02, 32.52],
  zoom: 15,
  bearing: 10,
  pitch: 20,
  runId: 'run-local-42-d6864ce0',
  scenarioVersionId: 'v000001',
  selectedFeature: { kind: 'edge', id: 'e1' },
};

describe('shared view', () => {
  it('enters from map.view with a raised pitch and writes nothing when nothing was clamped (1.1, 1.2)', () => {
    const { bus, set } = fakeBus(START);
    const { map, jumpTo, fireIdle } = fakeMap({ zoom: 15, pitch: 60 });
    const requested = enterSharedView(bus, map);
    expect(requested).toMatchObject({ zoom: 15, bearing: 10, pitch: 60 });
    expect(jumpTo).toHaveBeenCalledWith(expect.objectContaining({ pitch: 60, zoom: 15 }));
    fireIdle();
    expect(set).not.toHaveBeenCalled();
  });

  it('writes back a clamped zoom and keeps run, version and selection (1.3)', () => {
    const { bus, current } = fakeBus(START);
    const { map, fireIdle } = fakeMap({ zoom: 13, pitch: 60 });
    enterSharedView(bus, map);
    fireIdle();
    expect(current()).toMatchObject({
      zoom: 13,
      runId: START.runId,
      scenarioVersionId: 'v000001',
      selectedFeature: START.selectedFeature,
    });
  });

  it('writes the current view on exit (1.5)', () => {
    const { bus, current } = fakeBus(START);
    const { map } = fakeMap({ zoom: 16, pitch: 55 });
    exitSharedView(bus, map);
    expect(current()).toMatchObject({ zoom: 16, pitch: 55, bearing: 10, runId: START.runId });
  });
});
