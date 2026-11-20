// Pointer mapping (Requirements 16.1, 16.17, 17.8; PB-28, R-12). One pointer handler on the map
// canvas: primary drag orbits (bearing and pitch), right-button or Shift-drag pans, scroll and
// pinch keep MapLibre's `scrollZoom`, double-click or double-tap centers on the ground point.
// MapLibre's own `dragPan`, `dragRotate` and `doubleClickZoom` are turned off at install and
// restored on dispose. Every gesture goes through the controller, so Reduced_Motion and the
// limits hold. No pointer operation is the only way to do anything: buttons and keys exist.
import type { CameraController } from './camera-controller';

type Listener = (e: PointerLike) => void;
export interface PointerLike {
  button: number;
  shiftKey: boolean;
  clientX: number;
  clientY: number;
  pointerId?: number;
  preventDefault?: () => void;
}

export interface PointerTarget {
  addEventListener(
    type:
      'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'dblclick' | 'contextmenu',
    fn: Listener,
  ): void;
  removeEventListener(
    type:
      'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'dblclick' | 'contextmenu',
    fn: Listener,
  ): void;
}

interface Toggleable {
  enable(): void;
  disable(): void;
  isEnabled(): boolean;
}

export interface PointerMapPort {
  dragPan: Toggleable;
  dragRotate: Toggleable;
  doubleClickZoom: Toggleable;
  /** Ground point under a canvas-relative pixel. */
  unproject(p: { x: number; y: number }): { lng: number; lat: number };
}

/** Pixels the pointer may move before a press counts as a drag. */
const DRAG_THRESHOLD_PX = 3;

export function installPointerControls(d: {
  map: PointerMapPort;
  canvas: PointerTarget;
  /** Converts client coordinates to canvas-relative pixels. */
  toCanvas: (clientX: number, clientY: number) => { x: number; y: number };
  controller: Pick<CameraController, 'orbitBy' | 'panByPixels' | 'centerOn' | 'notifyDragStart'>;
}): () => void {
  const wasEnabled = {
    dragPan: d.map.dragPan.isEnabled(),
    dragRotate: d.map.dragRotate.isEnabled(),
    doubleClickZoom: d.map.doubleClickZoom.isEnabled(),
  };
  d.map.dragPan.disable();
  d.map.dragRotate.disable();
  d.map.doubleClickZoom.disable();

  let drag: { mode: 'orbit' | 'pan'; x: number; y: number; moved: boolean } | null = null;

  const down: Listener = (e) => {
    const isPan = e.button === 2 || (e.button === 0 && e.shiftKey);
    const isOrbit = e.button === 0 && !e.shiftKey;
    if (!isPan && !isOrbit) return;
    drag = { mode: isPan ? 'pan' : 'orbit', x: e.clientX, y: e.clientY, moved: false };
  };
  const move: Listener = (e) => {
    if (drag === null) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      d.controller.notifyDragStart();
    }
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.mode === 'orbit') d.controller.orbitBy(dx, dy);
    else d.controller.panByPixels(dx, dy);
  };
  const end: Listener = () => {
    drag = null;
  };
  const dbl: Listener = (e) => {
    const g = d.map.unproject(d.toCanvas(e.clientX, e.clientY));
    d.controller.centerOn([g.lng, g.lat]);
  };
  const noMenu: Listener = (e) => {
    // The right button pans, so the browser menu would get in the way.
    e.preventDefault?.();
  };

  d.canvas.addEventListener('pointerdown', down);
  d.canvas.addEventListener('pointermove', move);
  d.canvas.addEventListener('pointerup', end);
  d.canvas.addEventListener('pointercancel', end);
  d.canvas.addEventListener('dblclick', dbl);
  d.canvas.addEventListener('contextmenu', noMenu);

  return () => {
    d.canvas.removeEventListener('pointerdown', down);
    d.canvas.removeEventListener('pointermove', move);
    d.canvas.removeEventListener('pointerup', end);
    d.canvas.removeEventListener('pointercancel', end);
    d.canvas.removeEventListener('dblclick', dbl);
    d.canvas.removeEventListener('contextmenu', noMenu);
    if (wasEnabled.dragPan) d.map.dragPan.enable();
    if (wasEnabled.dragRotate) d.map.dragRotate.enable();
    if (wasEnabled.doubleClickZoom) d.map.doubleClickZoom.enable();
  };
}
