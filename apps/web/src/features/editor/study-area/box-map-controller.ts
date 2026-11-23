// Pointer translation for the study area box (scenario-setup-ux R13.1 to R13.6, R13.15, R13.18).
// Turns map pointer events into `BoxEvent`s for the reducer and sets the canvas cursor. It holds no
// box state: it reads the current state through getters, so the reducer stays the single owner.
//
// Panning: while the Draw area tool is on, a plain left press starts a box gesture and the map does
// not pan (`preventDefault` on the map event stops its drag handlers). Panning stays available with
// the right mouse button (handled here with `panBy`), two-finger touch drag, the scroll wheel and
// the "Pan map" tool, which hands the pointer back to the map entirely.
import type { BoxBounds } from './box-draft';
import type { BoxEvent, BoxState, LngLat } from './box-interaction';
import { cursorFor, type BoxTool, type HoverTarget } from './cursor-for';
import { hitTest, HANDLE_HIT_HALF_PX, type Pixel } from './hit-test';
export type BoxMapEventName =
  'mousedown' | 'mousemove' | 'mouseup' | 'touchstart' | 'touchmove' | 'touchend' | 'contextmenu';
export interface BoxPointerEvent {
  readonly lngLat: { readonly lng: number; readonly lat: number };
  readonly point: Pixel;
  readonly originalEvent: {
    readonly button?: number;
    readonly ctrlKey?: boolean;
    readonly metaKey?: boolean;
    readonly touches?: { readonly length: number };
    preventDefault?: () => void;
  };
  preventDefault(): void;
}
export interface BoxInteractionPort {
  on(type: BoxMapEventName, fn: (event: BoxPointerEvent) => void): void;
  off(type: BoxMapEventName, fn: (event: BoxPointerEvent) => void): void;
  project(at: LngLat): Pixel;
  panBy(offset: readonly [number, number], options?: { animate?: boolean }): void;
  getCanvasContainer(): HTMLElement;
  /** Switched off for the length of a box gesture, so the map cannot also pan under the pointer. */
  readonly dragPan?: { enable(): void; disable(): void };
}
export interface BoxControllerDeps {
  readonly state: () => BoxState;
  readonly bounds: () => BoxBounds | null;
  readonly tool: () => BoxTool;
  readonly canPrepare: () => boolean;
  readonly dispatch: (event: BoxEvent) => void;
  /** Frame scheduler; tests pass a synchronous one. Returns a cancel function. */
  readonly frame: (fn: () => void) => () => void;
  /** Window-level pointer release and Escape, so a drag that ends off the map still ends. */
  readonly window: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}
export interface BoxController {
  /** Re-reads the tool and permission and sets the cursor. */
  refresh(): void;
  dispose(): void;
}
type Gesture = 'draw' | 'drag' | 'pan' | null;
const LEFT = 0;
const RIGHT = 2;
export function createBoxController(
  port: BoxInteractionPort,
  deps: BoxControllerDeps,
): BoxController {
  let gesture: Gesture = null;
  let pending: LngLat | null = null;
  let cancelFrame: (() => void) | null = null;
  let lastPan: Pixel | null = null;
  let hover: HoverTarget = { kind: 'outside' };
  const container = (): HTMLElement => port.getCanvasContainer();
  function setCursor(): void {
    const value = cursorFor({
      canPrepare: deps.canPrepare() && deps.bounds() !== null,
      tool: deps.tool(),
      target: hover,
      drag: deps.state().drag,
    });
    if (value === '') container().style.removeProperty('cursor');
    else container().style.cursor = value;
  }
  function active(): boolean {
    return deps.canPrepare() && deps.bounds() !== null && deps.tool() === 'draw';
  }
  function flush(): void {
    cancelFrame?.();
    cancelFrame = null;
    if (pending === null || gesture === null || gesture === 'pan') return;
    const at = pending;
    pending = null;
    deps.dispatch({ type: gesture === 'draw' ? 'drawMove' : 'dragMove', at });
  }
  function queue(at: LngLat): void {
    pending = at;
    if (cancelFrame === null) {
      cancelFrame = deps.frame(() => {
        cancelFrame = null;
        flush();
      });
    }
  }
  function target(point: Pixel, touch: boolean): HoverTarget {
    // Touch handles keep the same 24 by 24 px minimum, with extra reach for a finger (R13.15).
    return hitTest(
      deps.state().box,
      point,
      (p) => port.project(p),
      touch ? HANDLE_HIT_HALF_PX + 8 : HANDLE_HIT_HALF_PX,
    );
  }
  function start(event: BoxPointerEvent, touch: boolean): void {
    const at: LngLat = [event.lngLat.lng, event.lngLat.lat];
    const hit = target(event.point, touch);
    if (hit.kind === 'handle') {
      gesture = 'drag';
      deps.dispatch({ type: 'handleStart', handle: hit.handle, at });
    } else if (hit.kind === 'inside') {
      gesture = 'drag';
      deps.dispatch({ type: 'moveStart', at });
    } else {
      gesture = 'draw';
      deps.dispatch({ type: 'drawStart', at });
    }
    // If the reducer ignored the start (no drag state), there is nothing to follow.
    if (deps.state().drag === null) gesture = null;
    else port.dragPan?.disable();
    hover = hit;
    setCursor();
  }
  function end(): void {
    if (gesture === 'pan') {
      gesture = null;
      lastPan = null;
      return;
    }
    if (gesture === null) return;
    flush();
    deps.dispatch({ type: 'dragEnd' });
    gesture = null;
    port.dragPan?.enable();
    setCursor();
  }
  const onMouseDown = (event: BoxPointerEvent): void => {
    if (!deps.canPrepare() || deps.bounds() === null || deps.tool() !== 'draw') return;
    const button = event.originalEvent.button ?? LEFT;
    if (button === RIGHT) {
      event.preventDefault(); // no rotate on a right drag; it pans instead
      gesture = 'pan';
      lastPan = event.point;
      return;
    }
    if (button !== LEFT) return;
    if (event.originalEvent.ctrlKey === true || event.originalEvent.metaKey === true) return;
    event.preventDefault();
    start(event, false);
  };
  const onTouchStart = (event: BoxPointerEvent): void => {
    if (!active()) return;
    // Two fingers pan and zoom the map: leave them to it.
    if ((event.originalEvent.touches?.length ?? 1) !== 1) return;
    event.preventDefault();
    start(event, true);
  };
  const onMove = (event: BoxPointerEvent): void => {
    if (gesture === 'pan' && lastPan !== null) {
      const dx = event.point.x - lastPan.x;
      const dy = event.point.y - lastPan.y;
      lastPan = event.point;
      port.panBy([-dx, -dy], { animate: false });
      return;
    }
    if (gesture !== null) {
      queue([event.lngLat.lng, event.lngLat.lat]);
      return;
    }
    if (!active()) {
      if (hover.kind !== 'outside') hover = { kind: 'outside' };
      setCursor();
      return;
    }
    hover = target(event.point, false);
    setCursor();
  };
  const onUp = (): void => {
    end();
  };
  const onContextMenu = (event: BoxPointerEvent): void => {
    if (deps.canPrepare() && deps.tool() === 'draw') event.originalEvent.preventDefault?.();
  };
  const onWindowUp = (): void => {
    end();
  };
  const onWindowKey = (event: Event): void => {
    if ((event as KeyboardEvent).key !== 'Escape' || gesture === null || gesture === 'pan') return;
    cancelFrame?.();
    cancelFrame = null;
    pending = null;
    gesture = null;
    deps.dispatch({ type: 'cancel' });
    port.dragPan?.enable();
    setCursor();
  };
  port.on('mousedown', onMouseDown);
  port.on('mousemove', onMove);
  port.on('mouseup', onUp);
  port.on('touchstart', onTouchStart);
  port.on('touchmove', onMove);
  port.on('touchend', onUp);
  port.on('contextmenu', onContextMenu);
  deps.window.addEventListener('mouseup', onWindowUp);
  deps.window.addEventListener('touchend', onWindowUp);
  deps.window.addEventListener('keydown', onWindowKey);
  setCursor();
  return {
    refresh: setCursor,
    dispose() {
      cancelFrame?.();
      port.off('mousedown', onMouseDown);
      port.off('mousemove', onMove);
      port.off('mouseup', onUp);
      port.off('touchstart', onTouchStart);
      port.off('touchmove', onMove);
      port.off('touchend', onUp);
      port.off('contextmenu', onContextMenu);
      deps.window.removeEventListener('mouseup', onWindowUp);
      deps.window.removeEventListener('touchend', onWindowUp);
      deps.window.removeEventListener('keydown', onWindowKey);
      container().style.removeProperty('cursor');
    },
  };
}
