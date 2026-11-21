// Pointer mapping and click-to-follow (16.17, 17.2, 17.8), over spy maps.
import { describe, expect, it, vi } from 'vitest';
import type { CameraModeState, VehicleState } from '@simtj/playback';
import {
  installPointerControls,
  type PointerLike,
  type PointerMapPort,
  type PointerTarget,
} from './pointer-controls';
import { installVehiclePick, type PickMapPort } from './vehicle-pick';

function toggle(enabled: boolean) {
  let on = enabled;
  return {
    enable: vi.fn(() => {
      on = true;
    }),
    disable: vi.fn(() => {
      on = false;
    }),
    isEnabled: () => on,
  };
}

function canvas() {
  const listeners = new Map<string, (e: PointerLike) => void>();
  const target: PointerTarget = {
    addEventListener: (type, fn) => {
      listeners.set(type, fn);
    },
    removeEventListener: (type) => {
      listeners.delete(type);
    },
  };
  const fire = (type: string, e: Partial<PointerLike> = {}): void => {
    listeners.get(type)?.({ button: 0, shiftKey: false, clientX: 0, clientY: 0, ...e });
  };
  return { target, fire, listeners };
}

function pointerSetup() {
  const map = {
    dragPan: toggle(true),
    dragRotate: toggle(true),
    doubleClickZoom: toggle(true),
    unproject: vi.fn(({ x, y }: { x: number; y: number }) => ({
      lng: -117 + x / 1000,
      lat: 32 + y / 1000,
    })),
  } satisfies PointerMapPort;
  const c = canvas();
  const controller = {
    orbitBy: vi.fn(),
    panByPixels: vi.fn(),
    centerOn: vi.fn(),
    notifyDragStart: vi.fn(),
  };
  const dispose = installPointerControls({
    map,
    canvas: c.target,
    toCanvas: (x, y) => ({ x, y }),
    controller,
  });
  return { map, c, controller, dispose };
}

describe('pointer controls (16.17)', () => {
  it('turns the MapLibre handlers off and restores them on dispose', () => {
    const { map, dispose } = pointerSetup();
    expect(map.dragPan.disable).toHaveBeenCalled();
    expect(map.dragRotate.disable).toHaveBeenCalled();
    expect(map.doubleClickZoom.disable).toHaveBeenCalled();
    dispose();
    expect(map.dragPan.enable).toHaveBeenCalled();
    expect(map.dragRotate.enable).toHaveBeenCalled();
    expect(map.doubleClickZoom.enable).toHaveBeenCalled();
  });

  it('does not re-enable a handler that was off before', () => {
    const map = {
      dragPan: toggle(false),
      dragRotate: toggle(true),
      doubleClickZoom: toggle(true),
      unproject: vi.fn(),
    };
    const c = canvas();
    const dispose = installPointerControls({
      map,
      canvas: c.target,
      toCanvas: (x, y) => ({ x, y }),
      controller: {
        orbitBy: vi.fn(),
        panByPixels: vi.fn(),
        centerOn: vi.fn(),
        notifyDragStart: vi.fn(),
      },
    });
    dispose();
    expect(map.dragPan.enable).not.toHaveBeenCalled();
  });

  it('maps a primary drag to orbit, a right or Shift drag to pan, and a double-click to center', () => {
    const { c, controller } = pointerSetup();
    c.fire('pointerdown', { button: 0, clientX: 100, clientY: 100 });
    c.fire('pointermove', { clientX: 120, clientY: 110 });
    c.fire('pointerup');
    expect(controller.orbitBy).toHaveBeenCalledWith(20, 10);
    expect(controller.notifyDragStart).toHaveBeenCalledTimes(1);

    c.fire('pointerdown', { button: 2, clientX: 50, clientY: 50 });
    c.fire('pointermove', { clientX: 60, clientY: 45 });
    c.fire('pointerup');
    c.fire('pointerdown', { button: 0, shiftKey: true, clientX: 0, clientY: 0 });
    c.fire('pointermove', { clientX: 7, clientY: 0 });
    c.fire('pointerup');
    expect(controller.panByPixels).toHaveBeenNthCalledWith(1, 10, -5);
    expect(controller.panByPixels).toHaveBeenNthCalledWith(2, 7, 0);

    c.fire('dblclick', { clientX: 500, clientY: 300 });
    expect(controller.centerOn).toHaveBeenCalledWith([-116.5, 32.3]);
  });

  it('treats a press without movement as a click, not a drag (a click still picks)', () => {
    const { c, controller } = pointerSetup();
    c.fire('pointerdown', { clientX: 10, clientY: 10 });
    c.fire('pointermove', { clientX: 11, clientY: 10 });
    c.fire('pointerup');
    expect(controller.orbitBy).not.toHaveBeenCalled();
    expect(controller.notifyDragStart).not.toHaveBeenCalled();
  });

  it('removes its listeners on dispose', () => {
    const { c, dispose } = pointerSetup();
    expect(c.listeners.size).toBeGreaterThan(0);
    dispose();
    expect(c.listeners.size).toBe(0);
  });
});

const v = (id: string, lon: number): VehicleState => ({
  vehicleId: id,
  vehicleType: 'passenger',
  lon,
  lat: 0,
  headingDeg: 0,
  trackIndex: 0,
});

describe('vehicle pick (17.2)', () => {
  function pickSetup(mode: CameraModeState['mode'] = 'free') {
    let handler: ((e: { point: { x: number; y: number } }) => void) | null = null;
    const map: PickMapPort = {
      project: ([lon]) => ({ x: lon, y: 0 }),
      on: (_t, fn) => {
        handler = fn;
      },
      off: () => {
        handler = null;
      },
    };
    const startFollow = vi.fn();
    const state: CameraModeState =
      mode === 'free'
        ? { mode: 'free', resumeVehicleId: null }
        : mode === 'follow'
          ? { mode: 'follow', vehicleId: 'x' }
          : { mode: 'focus', targetId: 'y' };
    const off = installVehiclePick({
      map,
      visible: () => [v('a', 100), v('b', 200)],
      mode: () => state,
      startFollow,
    });
    return {
      click: (x: number) => handler?.({ point: { x, y: 0 } }),
      startFollow,
      off,
      isOn: () => handler !== null,
    };
  }

  it('follows the nearest vehicle inside the radius and ignores a click outside it', () => {
    const p = pickSetup();
    p.click(110);
    expect(p.startFollow).toHaveBeenCalledWith('a');
    p.click(160);
    expect(p.startFollow).toHaveBeenCalledTimes(1);
  });

  it('only picks in free mode and unsubscribes on cleanup', () => {
    const p = pickSetup('follow');
    p.click(100);
    expect(p.startFollow).not.toHaveBeenCalled();
    p.off();
    expect(p.isOn()).toBe(false);
  });
});
