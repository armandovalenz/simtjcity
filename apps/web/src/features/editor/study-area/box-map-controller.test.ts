import { describe, expect, it } from 'vitest';
import type { BoxBounds } from './box-draft';
import { EMPTY_BOX_STATE, reduceBox, type BoxEvent, type BoxState } from './box-interaction';
import {
  createBoxController,
  type BoxMapEventName,
  type BoxPointerEvent,
} from './box-map-controller';
import type { BoxTool } from './cursor-for';
import { testBounds } from './testing';
const bounds: BoxBounds = testBounds(4);
const f = bounds.fixture;
// A linear projection: 1 degree = 100000 px, so 0.001 degree = 100 px.
const PX = 100_000;
const project = ([lon, lat]: readonly [number, number]) => ({
  x: (lon - f.west) * PX,
  y: (f.north - lat) * PX,
});
const unproject = (p: { x: number; y: number }) => ({
  lng: f.west + p.x / PX,
  lat: f.north - p.y / PX,
});
type Handler = (e: BoxPointerEvent) => void;
function setup(opts: { canPrepare?: boolean; tool?: BoxTool; box?: BoxState } = {}) {
  const handlers = new Map<BoxMapEventName, Handler>();
  const container = document.createElement('div');
  const pans: (readonly [number, number])[] = [];
  const windowHandlers = new Map<string, () => void>();
  const prevented: string[] = [];
  const dragPanLog: string[] = [];
  let state: BoxState = opts.box ?? EMPTY_BOX_STATE;
  let tool: BoxTool = opts.tool ?? 'draw';
  const canPrepare = opts.canPrepare ?? true;
  const dispatched: BoxEvent[] = [];
  const controller = createBoxController(
    {
      on: (type, fn) => handlers.set(type, fn),
      off: (type) => handlers.delete(type),
      project,
      panBy: (o) => pans.push(o),
      getCanvasContainer: () => container,
      dragPan: {
        enable: () => dragPanLog.push('enable'),
        disable: () => dragPanLog.push('disable'),
      },
    },
    {
      state: () => state,
      bounds: () => bounds,
      tool: () => tool,
      canPrepare: () => canPrepare,
      dispatch: (e) => {
        dispatched.push(e);
        state = reduceBox(state, e, bounds);
      },
      frame: (fn) => {
        fn();
        return () => undefined;
      },
      window: {
        addEventListener: (type: string, fn: unknown) => windowHandlers.set(type, fn as () => void),
        removeEventListener: (type: string) => windowHandlers.delete(type),
      } as never,
    },
  );
  const event = (
    x: number,
    y: number,
    original: BoxPointerEvent['originalEvent'] = { button: 0 },
  ): BoxPointerEvent => ({
    lngLat: unproject({ x, y }),
    point: { x, y },
    originalEvent: original,
    preventDefault: () => prevented.push('map'),
  });
  const fire = (type: BoxMapEventName, e: BoxPointerEvent) => handlers.get(type)?.(e);
  return {
    controller,
    container,
    pans,
    prevented,
    dragPanLog,
    dispatched,
    windowHandlers,
    fire,
    event,
    state: () => state,
    setTool: (t: BoxTool) => {
      tool = t;
      controller.refresh();
    },
  };
}
describe('createBoxController', () => {
  it('draws with the crosshair cursor: press, move, release', () => {
    const t = setup();
    t.fire('mousemove', t.event(300, 300));
    expect(t.container.style.cursor).toBe('crosshair');
    t.fire('mousedown', t.event(300, 300));
    t.fire('mousemove', t.event(600, 500));
    t.fire('mouseup', t.event(600, 500));
    const box = t.state().box;
    expect(box).not.toBeNull();
    expect(t.state().drag).toBeNull();
    expect(t.prevented).toContain('map'); // the map did not pan
    expect(t.dispatched.map((e) => e.type)).toEqual(['drawStart', 'drawMove', 'dragEnd']);
  });
  it('shows move inside the box and a resize cursor on a handle, and drags them', () => {
    const t = setup();
    t.fire('mousedown', t.event(300, 300));
    t.fire('mousemove', t.event(700, 600));
    t.fire('mouseup', t.event(700, 600));
    t.fire('mousemove', t.event(500, 450));
    expect(t.container.style.cursor).toBe('move');
    t.fire('mousemove', t.event(300, 300)); // the north-west corner
    expect(t.container.style.cursor).toBe('nwse-resize');
    t.fire('mousemove', t.event(500, 300)); // the north midpoint
    expect(t.container.style.cursor).toBe('ns-resize');
    const before = t.state().box;
    t.fire('mousedown', t.event(500, 300));
    t.fire('mousemove', t.event(500, 200));
    t.fire('mouseup', t.event(500, 200));
    expect(t.state().box?.north).toBeGreaterThan(before?.north ?? 0);
    expect(t.dispatched.some((e) => e.type === 'handleStart')).toBe(true);
    t.fire('mousedown', t.event(500, 450));
    expect(t.dispatched.at(-1)?.type).toBe('moveStart');
  });
  it('never uses a grab cursor while drawing, dragging or hovering', () => {
    const t = setup();
    const seen = new Set<string>();
    const note = () => seen.add(t.container.style.cursor);
    t.fire('mousemove', t.event(10, 10));
    note();
    t.fire('mousedown', t.event(300, 300));
    note();
    t.fire('mousemove', t.event(600, 500));
    note();
    t.fire('mouseup', t.event(600, 500));
    note();
    for (const c of seen) expect(c).not.toMatch(/grab/);
  });
  it('a right-button drag pans the map and draws nothing', () => {
    const t = setup();
    t.fire('mousedown', t.event(300, 300, { button: 2 }));
    t.fire('mousemove', t.event(320, 310));
    t.fire('mouseup', t.event(320, 310));
    expect(t.pans).toEqual([[-20, -10]]);
    expect(t.dispatched).toEqual([]);
    expect(t.prevented).toContain('map'); // so the map does not rotate
  });
  it('two-finger touch is left to the map; one finger draws', () => {
    const t = setup();
    t.fire('touchstart', t.event(300, 300, { touches: { length: 2 } }));
    expect(t.dispatched).toEqual([]);
    t.fire('touchstart', t.event(300, 300, { touches: { length: 1 } }));
    expect(t.dispatched[0]?.type).toBe('drawStart');
  });
  it('Ctrl or Cmd with the left button is left to the map', () => {
    const t = setup();
    t.fire('mousedown', t.event(300, 300, { button: 0, ctrlKey: true }));
    expect(t.dispatched).toEqual([]);
  });
  it('the Pan map tool hands the pointer back to the map and clears the cursor', () => {
    const t = setup({ tool: 'pan' });
    t.fire('mousemove', t.event(300, 300));
    expect(t.container.style.cursor).toBe('');
    t.fire('mousedown', t.event(300, 300));
    expect(t.dispatched).toEqual([]);
    expect(t.prevented).toEqual([]);
    t.setTool('draw');
    t.fire('mousemove', t.event(300, 300));
    expect(t.container.style.cursor).toBe('crosshair');
  });
  it('without studyArea.prepare: no events, no cursor, the map keeps the pointer', () => {
    const t = setup({ canPrepare: false });
    t.fire('mousemove', t.event(300, 300));
    t.fire('mousedown', t.event(300, 300));
    t.fire('mouseup', t.event(300, 300));
    expect(t.dispatched).toEqual([]);
    expect(t.container.style.cursor).toBe('');
    expect(t.prevented).toEqual([]);
  });
  it('Escape during a drag cancels it; a release off the map still ends it', () => {
    const t = setup();
    t.fire('mousedown', t.event(300, 300));
    t.fire('mousemove', t.event(600, 500));
    (t.windowHandlers.get('keydown') as unknown as (e: unknown) => void)({ key: 'Escape' });
    expect(t.state().box).toBeNull();
    expect(t.state().drag).toBeNull();
    t.fire('mousedown', t.event(300, 300));
    t.fire('mousemove', t.event(600, 500));
    t.windowHandlers.get('mouseup')?.();
    expect(t.state().box).not.toBeNull();
    expect(t.state().drag).toBeNull();
  });
  it('the map cannot pan under a box gesture: dragPan is off from press to release and on after Escape', () => {
    const t = setup();
    t.fire('mousedown', t.event(300, 300));
    t.fire('mousemove', t.event(600, 500));
    expect(t.dragPanLog).toEqual(['disable']);
    t.fire('mouseup', t.event(600, 500));
    expect(t.dragPanLog).toEqual(['disable', 'enable']);
    t.fire('mousedown', t.event(300, 300));
    (t.windowHandlers.get('keydown') as unknown as (e: unknown) => void)({ key: 'Escape' });
    expect(t.dragPanLog).toEqual(['disable', 'enable', 'disable', 'enable']);
  });
  it('a right-button pan and a click the reducer ignores leave dragPan alone', () => {
    const t = setup({ canPrepare: false });
    t.fire('mousedown', t.event(300, 300));
    expect(t.dragPanLog).toEqual([]);
    const pan = setup();
    pan.fire('mousedown', pan.event(300, 300, { button: 2 }));
    pan.fire('mouseup', pan.event(300, 300, { button: 2 }));
    expect(pan.dragPanLog).toEqual([]);
  });
  it('dispose removes its handlers and the cursor', () => {
    const t = setup();
    t.fire('mousemove', t.event(300, 300));
    t.controller.dispose();
    expect(t.container.style.cursor).toBe('');
    expect(t.windowHandlers.size).toBe(0);
  });
});
