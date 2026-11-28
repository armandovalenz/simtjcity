// DC-53: signal IDs from junction selection and the throttled map focus, registered with the shell.
import { act, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHelperBridge, HelperBridgeProvider } from '../../../shared/helper';
import { useHelperContext, type HelperContextValue } from '../../../shared';
import { areaContext } from '../testing/fixtures';
import { smallGeometry } from '../testing/geometry';
import {
  createFocusThrottle,
  deriveHelperContext,
  focusFromCamera,
  signalIdOfJunction,
} from './helper-context';
import {
  FOCUS_INTERVAL_MS,
  toFocusShellContext,
  toShellContext,
  useMapFocus,
} from './shell-adapter';

type Listener = () => void;
const maps: { current: FakeMap | null } = { current: null };
class FakeMap {
  listeners = new Set<Listener>();
  center = { lng: -117, lat: 32.5 };
  zoom = 14;
  moves = 0;
  on(type: string, fn: Listener): void {
    if (type === 'moveend') this.listeners.add(fn);
  }
  off(_type: string, fn: Listener): void {
    this.listeners.delete(fn);
  }
  getCenter(): { lng: number; lat: number } {
    return this.center;
  }
  getZoom(): number {
    return this.zoom;
  }
  getBearing(): number {
    return -90;
  }
  getPitch(): number {
    return 30;
  }
  getBounds(): {
    getWest(): number;
    getSouth(): number;
    getEast(): number;
    getNorth(): number;
  } {
    return {
      getWest: () => this.center.lng - 0.01,
      getSouth: () => this.center.lat - 0.01,
      getEast: () => this.center.lng + 0.01,
      getNorth: () => this.center.lat + 0.01,
    };
  }
  moveEnd(lng: number): void {
    this.center = { lng, lat: this.center.lat };
    this.moves += 1;
    for (const fn of [...this.listeners]) fn();
  }
}
vi.mock('../../../shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../shared')>();
  return { ...actual, useMap: () => ({ map: maps.current, status: 'ready' }) };
});

function Registrar(props: {
  revision: boolean;
  onFocus?: (focus: unknown) => void;
}): ReactElement | null {
  const focus = useMapFocus(props.revision);
  props.onFocus?.(focus);
  const context = deriveHelperContext({
    state: {
      area: props.revision ? areaContext() : null,
      version: null,
      selection: { kind: 'junction', id: 'b' },
    },
    tool: 'signals',
    activeRouteId: null,
    geometry: smallGeometry(),
  });
  useHelperContext(toShellContext(context));
  useHelperContext(toFocusShellContext(props.revision ? 'net-1' : undefined, focus));
  return null;
}
type Shell = HelperContextValue & { focus?: unknown; selectedSignalIds?: string[] };

describe('Feature: 2d-editor Helper signal IDs', () => {
  it('maps a junction to its tlsId from the network data, never a guess', () => {
    const geometry = smallGeometry();
    expect(signalIdOfJunction(geometry, 'b')).toBe('tls-b');
    expect(signalIdOfJunction(geometry, 'a')).toBeNull();
    expect(signalIdOfJunction(geometry, 'nope')).toBeNull();
    expect(signalIdOfJunction(null, 'b')).toBeNull();
  });
  it('registers the tlLogic id for a signalized junction, with the junction id kept', () => {
    for (const tool of ['pointer', 'signals'] as const) {
      const out = deriveHelperContext({
        state: { area: areaContext(), version: null, selection: { kind: 'junction', id: 'b' } },
        tool,
        activeRouteId: null,
        geometry: smallGeometry(),
      });
      expect(out.context.selectedSignalIds).toEqual(['tls-b']);
      expect(out.context.selectedJunctionIds).toEqual(['b']);
    }
  });
  it('registers no signal for an unsignalized junction, an edge, or without a revision', () => {
    const base = {
      version: null,
      tool: 'signals',
      activeRouteId: null,
      geometry: smallGeometry(),
    } as const;
    const a = deriveHelperContext({
      ...base,
      state: { area: areaContext(), version: null, selection: { kind: 'junction', id: 'a' } },
    });
    const e = deriveHelperContext({
      ...base,
      state: { area: areaContext(), version: null, selection: { kind: 'edge', id: 'E' } },
    });
    const none = deriveHelperContext({
      ...base,
      state: { area: null, version: null, selection: { kind: 'junction', id: 'b' } },
    });
    expect(a.context.selectedSignalIds).toEqual([]);
    expect(e.context.selectedSignalIds).toEqual([]);
    expect(none.context.selectedSignalIds).toEqual([]);
  });
});

describe('Feature: 2d-editor Helper map focus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    maps.current = new FakeMap();
  });
  afterEach(() => {
    vi.useRealTimers();
    maps.current = null;
  });
  it('converts a camera to a contract focus, folding bearing and dropping oversize bounds', () => {
    const focus = focusFromCamera({
      center: [-117, 32.5],
      zoom: 14,
      bearing: -90,
      pitch: 30,
      bounds: [-117.01, 32.49, -116.99, 32.51],
    });
    expect(focus).toEqual({
      center: [-117, 32.5],
      zoom: 14,
      bearing: 270,
      pitch: 30,
      bounds: [-117.01, 32.49, -116.99, 32.51],
    });
    const wide = focusFromCamera({
      center: [-117, 32.5],
      zoom: 3,
      bearing: 0,
      pitch: 0,
      bounds: [-120, 30, -110, 35],
    });
    expect(wide?.bounds).toBeUndefined();
    expect(focusFromCamera({ center: [-117, 32.5], zoom: 99, bearing: 0, pitch: 0 })).toBeNull();
  });
  it('throttles to one emit per interval with a trailing newest sample', () => {
    let t = 0;
    const got: number[] = [];
    const th = createFocusThrottle<number>(
      (v) => got.push(v),
      1000,
      () => t,
      {
        set: (fn, ms) => setTimeout(fn, ms),
        clear: (h) => {
          clearTimeout(h as ReturnType<typeof setTimeout>);
        },
      },
    );
    th.push(1);
    t = 300;
    th.push(2);
    t = 600;
    th.push(3);
    expect(got).toEqual([1]);
    t = 1000;
    vi.advanceTimersByTime(1000);
    expect(got).toEqual([1, 3]);
  });
  it('reads focus on moveend, at most once a second, and detaches on unmount', () => {
    const bridge = createHelperBridge();
    const map = maps.current as FakeMap;
    let focus: { center: number[] } | null = null;
    const view = render(
      <HelperBridgeProvider bridge={bridge}>
        <Registrar
          revision
          onFocus={(f) => {
            focus = f as typeof focus;
          }}
        />
      </HelperBridgeProvider>,
    );
    // The shell bridge only carries the DC-53 fields once its own PR lands, so the registered
    // value is checked through toShellContext below; the shell-independent parts are here.
    expect(bridge.snapshot().networkRevisionId).toBeTruthy();
    expect(focus).toMatchObject({ center: [-117, 32.5], zoom: 14, bearing: 270, pitch: 30 });
    act(() => {
      map.moveEnd(-116.99);
      map.moveEnd(-116.98);
      map.moveEnd(-116.97);
    });
    expect((focus as unknown as { center: number[] }).center[0]).toBe(-117);
    act(() => {
      vi.advanceTimersByTime(FOCUS_INTERVAL_MS);
    });
    expect((focus as unknown as { center: number[] }).center[0]).toBe(-116.97);
    view.unmount();
    expect(bridge.snapshot()).toEqual({});
    expect(map.listeners.size).toBe(0);
    vi.advanceTimersByTime(5000);
  });
  it('puts signal IDs and focus into the shell values', () => {
    const ctx = deriveHelperContext({
      state: { area: areaContext(), version: null, selection: { kind: 'junction', id: 'b' } },
      tool: 'signals',
      activeRouteId: null,
      geometry: smallGeometry(),
    });
    const value = toShellContext(ctx) as Shell;
    expect(value.selectedSignalIds).toEqual(['tls-b']);
    expect(value.selectedJunctionIds).toEqual(['b']);
    const focus = toFocusShellContext('net-1', { center: [-117, 32.5], zoom: 14 }) as Shell;
    expect(focus).toEqual({
      networkRevisionId: 'net-1',
      focus: { center: [-117, 32.5], zoom: 14 },
    });
  });
  it('registers no focus without a network revision', () => {
    const bridge = createHelperBridge();
    let focus: unknown = 'unset';
    render(
      <HelperBridgeProvider bridge={bridge}>
        <Registrar
          revision={false}
          onFocus={(f) => {
            focus = f;
          }}
        />
      </HelperBridgeProvider>,
    );
    expect((maps.current as FakeMap).listeners.size).toBe(0);
    expect(focus).toBeNull();
  });
  it('registers no focus value without a network revision or a camera', () => {
    expect(toFocusShellContext(undefined, { center: [-117, 32.5], zoom: 10 })).toEqual({});
    expect(toFocusShellContext('net-1', null)).toEqual({});
  });
});
