// The replay status chip decision, as a table and as properties over the whole input space.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { VehicleDataStatus } from '@simtj/playback';
import {
  isLoadingStatus,
  sceneStatus,
  trafficLoading,
  type SceneStatus,
  type SceneStatusInput,
  type TrafficLoading,
} from './scene-status';

const READY: SceneStatusInput = {
  sceneLoading: false,
  vehiclesExpected: true,
  guardLoading: false,
  vehicleData: 'ready',
  guardedActive: 12,
  hiddenByGuard: 0,
  overlayVisible: false,
};

describe('sceneStatus table', () => {
  const rows: Array<[string, Partial<SceneStatusInput>, SceneStatus]> = [
    ['everything ready', {}, 'none'],
    ['map still loading', { sceneLoading: true }, 'sceneLoading'],
    [
      'map loading, no vehicles expected (LIVE or no run)',
      { sceneLoading: true, vehiclesExpected: false },
      'sceneLoading',
    ],
    [
      'map loading and vehicles loading: the scene is named first',
      { sceneLoading: true, vehicleData: 'loading' },
      'sceneLoading',
    ],
    ['no vehicles expected', { vehiclesExpected: false, vehicleData: 'loading' }, 'none'],
    ['road network index loading', { guardLoading: true }, 'vehiclesLoading'],
    ['chunk for the playhead loading', { vehicleData: 'loading' }, 'vehiclesLoading'],
    ['no loader or session yet', { vehicleData: null }, 'vehiclesLoading'],
    ['none active at this time', { vehicleData: 'empty', guardedActive: 0 }, 'noVehiclesAtTime'],
    [
      'all active vehicles hidden by the road guard',
      { guardedActive: 0, hiddenByGuard: 5 },
      'vehiclesHiddenByGuard',
    ],
    ['some hidden, some drawn', { guardedActive: 3, hiddenByGuard: 5 }, 'none'],
    ['no frame stats yet', { guardedActive: null, hiddenByGuard: null }, 'none'],
    [
      'load failed: the failure path owns the message',
      { vehicleData: 'failed', guardLoading: true },
      'none',
    ],
    [
      'load failed while the map loads: only the scene is loading',
      { vehicleData: 'failed', sceneLoading: true },
      'sceneLoading',
    ],
    [
      'loading overlay up owns the vehicle loading',
      { overlayVisible: true, vehicleData: 'loading' },
      'none',
    ],
    [
      'loading overlay up, map still loading: the scene is still named',
      { overlayVisible: true, sceneLoading: true },
      'sceneLoading',
    ],
  ];
  it.each(rows)('%s', (_name, over, expected) => {
    expect(sceneStatus({ ...READY, ...over })).toBe(expected);
  });
  it('names loading states as loading and explanations as not', () => {
    expect(isLoadingStatus('sceneLoading')).toBe(true);
    expect(isLoadingStatus('vehiclesLoading')).toBe(true);
    for (const s of ['none', 'noVehiclesAtTime', 'vehiclesHiddenByGuard'] as const) {
      expect(isLoadingStatus(s)).toBe(false);
    }
  });
});

const dataArb = fc.constantFrom<VehicleDataStatus | null>(
  'loading',
  'ready',
  'empty',
  'failed',
  null,
);
const countArb = fc.option(fc.nat({ max: 500 }), { nil: null });
const inputArb: fc.Arbitrary<SceneStatusInput> = fc.record({
  sceneLoading: fc.boolean(),
  vehiclesExpected: fc.boolean(),
  guardLoading: fc.boolean(),
  vehicleData: dataArb,
  guardedActive: countArb,
  hiddenByGuard: countArb,
  overlayVisible: fc.boolean(),
});

describe('sceneStatus properties', () => {
  it('never says loading when everything is ready', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const allReady: SceneStatusInput = {
          ...i,
          sceneLoading: false,
          guardLoading: false,
          vehicleData:
            i.vehicleData === null || i.vehicleData === 'loading' ? 'ready' : i.vehicleData,
        };
        expect(isLoadingStatus(sceneStatus(allReady))).toBe(false);
      }),
    );
  });
  it('says loading only when something is loading', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        if (!isLoadingStatus(sceneStatus(i))) return;
        const somethingLoading =
          i.sceneLoading || i.guardLoading || i.vehicleData === 'loading' || i.vehicleData === null;
        expect(somethingLoading).toBe(true);
        expect(i.overlayVisible && !i.sceneLoading).toBe(false);
      }),
    );
  });
  it('says nothing about vehicles while the loading overlay is up or after a failed load', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        expect(sceneStatus({ ...i, overlayVisible: true, sceneLoading: false })).toBe('none');
        expect(
          sceneStatus({ ...i, vehicleData: 'failed', sceneLoading: false, overlayVisible: false }),
        ).toBe('none');
      }),
    );
  });
  it('explains missing vehicles only from facts: empty data, or a fully hidden fleet', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const s = sceneStatus(i);
        if (s === 'noVehiclesAtTime') expect(i.vehicleData).toBe('empty');
        if (s === 'vehiclesHiddenByGuard') {
          expect(i.vehicleData).toBe('ready');
          expect(i.guardedActive).toBe(0);
          expect(i.hiddenByGuard ?? 0).toBeGreaterThan(0);
        }
      }),
    );
  });
});

describe('trafficLoading table (centered "Loading simulated traffic…" card)', () => {
  const LOADING: SceneStatusInput = { ...READY, vehicleData: 'loading', guardedActive: 0 };
  const rows: Array<[string, Partial<SceneStatusInput>, TrafficLoading]> = [
    ['trajectory chunk loading, nothing drawn', {}, 'trajectories'],
    ['no loader or session yet', { vehicleData: null }, 'trajectories'],
    ['no frame stats yet', { guardedActive: null }, 'trajectories'],
    ['map tiles loading too: not its concern', { sceneLoading: true }, 'trajectories'],
    [
      'trajectories ready, road network index building',
      { vehicleData: 'ready', guardLoading: true },
      'roads',
    ],
    ['first vehicles drawn', { guardedActive: 3 }, 'none'],
    ['everything ready', { vehicleData: 'ready', guardedActive: 12 }, 'none'],
    ['no vehicles at this time is an explanation, not a load', { vehicleData: 'empty' }, 'none'],
    [
      'load failed: the failure path owns it',
      { vehicleData: 'failed', guardLoading: true },
      'none',
    ],
    ['Loading_Overlay up owns the first load', { overlayVisible: true }, 'none'],
    ['no vehicles expected (LIVE, no run)', { vehiclesExpected: false }, 'none'],
  ];
  it.each(rows)('%s', (_name, over, expected) => {
    expect(trafficLoading({ ...LOADING, ...over })).toBe(expected);
  });
});

describe('trafficLoading properties', () => {
  it('shows only while something loads, nothing is drawn, and the load has not failed', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        const t = trafficLoading(i);
        if (t === 'none') return;
        expect(i.vehiclesExpected).toBe(true);
        expect(i.overlayVisible).toBe(false);
        expect(i.vehicleData).not.toBe('failed');
        expect(i.guardedActive ?? 0).toBe(0);
        if (t === 'trajectories')
          expect(i.vehicleData === null || i.vehicleData === 'loading').toBe(true);
        if (t === 'roads') expect(i.guardLoading).toBe(true);
      }),
    );
  });
  it('agrees with the chip: whenever the card shows, the chip would say vehicles are loading', () => {
    fc.assert(
      fc.property(inputArb, (i) => {
        if (trafficLoading(i) === 'none') return;
        expect(sceneStatus({ ...i, sceneLoading: false })).toBe('vehiclesLoading');
      }),
    );
  });
});
