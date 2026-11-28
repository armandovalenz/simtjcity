import { describe, expect, it, vi } from 'vitest';
import { INDEX } from '../testing/selection-fixtures';
import { createSelectionController } from './selection-controller';
import { SELECTION_LAYER_IDS } from './selection-layer';
import {
  installEscapeClear,
  installSelectionPicking,
  type PickEvent,
  type PickFeature,
  type PickMap,
} from './selection-picking';

const HEAD_LAYER = 'scene-heads-green';

interface Fake {
  map: PickMap;
  cursor: { style: { cursor: string } };
  /** What queryRenderedFeatures returns, topmost first. */
  hits: PickFeature[];
  queries: string[][];
  fire(type: 'click' | 'mousemove' | 'boxzoomcancel', e: unknown): void;
  fireOut(): void;
  listeners(): number;
}

function fakeMap(): Fake {
  const handlers = new Map<string, Set<(e: never) => void>>();
  const cursor = {
    style: { cursor: '' },
    getBoundingClientRect: () => ({ left: 100, top: 50 }),
  };
  const fake: Fake = {
    hits: [],
    queries: [],
    cursor,
    map: {
      getLayer: () => ({}),
      queryRenderedFeatures: (_box, options) => {
        fake.queries.push(options.layers);
        return fake.hits.filter((h) => options.layers.includes(h.layer.id));
      },
      getCanvas: () => cursor,
      on: (type: string, fn: (e: never) => void) => {
        const set = handlers.get(type) ?? new Set();
        set.add(fn);
        handlers.set(type, set);
      },
      off: (type: string, fn: (e: never) => void) => {
        handlers.get(type)?.delete(fn);
      },
    },
    fire(type, e) {
      for (const fn of [...(handlers.get(type) ?? [])]) fn(e as never);
    },
    fireOut() {
      for (const fn of [...(handlers.get('mouseout') ?? [])]) fn(undefined as never);
    },
    listeners: () => [...handlers.values()].reduce((n, s) => n + s.size, 0),
  };
  return fake;
}

const edgeHit = (id: string): PickFeature => ({
  layer: { id: SELECTION_LAYER_IDS.edgeHit },
  properties: { id },
});
const junctionHit = (id: string): PickFeature => ({
  layer: { id: SELECTION_LAYER_IDS.junctionHit },
  properties: { id },
});
const signalHit = (id: string): PickFeature => ({
  layer: { id: SELECTION_LAYER_IDS.signalHit },
  properties: { id },
});
const headHit = (tlsId: string): PickFeature => ({
  layer: { id: HEAD_LAYER },
  properties: { tlsId, tlsLinkIndex: 0 },
});

function setup(over: { vehicleAt?: (p: { x: number; y: number }) => boolean } = {}) {
  const fake = fakeMap();
  const controller = createSelectionController();
  controller.setIndex(INDEX);
  const layers = { setHovered: vi.fn() };
  let frame: (() => void) | null = null;
  const off = installSelectionPicking({
    map: fake.map,
    controller,
    layers,
    headLayerIds: [HEAD_LAYER],
    ...(over.vehicleAt === undefined ? {} : { vehicleAt: over.vehicleAt }),
    raf: (fn) => {
      frame = fn;
      return 1;
    },
    caf: () => {
      frame = null;
    },
  });
  const flush = (): void => {
    const f = frame;
    frame = null;
    f?.();
  };
  return { fake, controller, layers, off, flush };
}

const click = (x = 10, y = 10, shiftKey = false): PickEvent => ({
  point: { x, y },
  originalEvent: { shiftKey },
});

describe('picking priority', () => {
  it('selects the signal before the intersection and the road segment under the pointer', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('e1'), junctionHit('j1'), signalHit('tls-1')];
    fake.fire('click', click());
    expect(controller.snapshot().ids).toEqual({ edges: [], junctions: [], signals: ['tls-1'] });
  });

  it('a 3D signal head counts as the signal', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('e1'), headHit('tls-1')];
    fake.fire('click', click());
    expect(controller.snapshot().ids.signals).toEqual(['tls-1']);
    expect(controller.snapshot().ids.edges).toEqual([]);
  });

  it('selects the intersection before the road segment', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('e1'), junctionHit('j2')];
    fake.fire('click', click());
    expect(controller.snapshot().ids).toEqual({ edges: [], junctions: ['j2'], signals: [] });
  });

  it('selects a road segment when nothing else is there, and ignores ids the index lacks', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('unknown'), edgeHit('e2')];
    fake.fire('click', click());
    expect(controller.snapshot().ids.edges).toEqual(['e2']);
  });

  it('a click on empty map changes nothing', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('e1')];
    fake.fire('click', click());
    fake.hits = [];
    fake.fire('click', click(50, 50));
    expect(controller.snapshot().ids.edges).toEqual(['e1']);
  });

  it('queries only the selection layers and the head layers', () => {
    const { fake } = setup();
    fake.fire('click', click());
    expect(fake.queries[0]?.sort()).toEqual(
      [
        HEAD_LAYER,
        SELECTION_LAYER_IDS.edgeHit,
        SELECTION_LAYER_IDS.junctionHit,
        SELECTION_LAYER_IDS.signalHit,
      ].sort(),
    );
  });
});

describe('vehicle click stays the camera’s', () => {
  it('does not select anything when a vehicle would be picked at the point', () => {
    const { fake, controller } = setup({ vehicleAt: (p) => p.x === 10 });
    fake.hits = [edgeHit('e1')];
    fake.fire('click', click(10, 10));
    expect(controller.snapshot().ids.edges).toEqual([]);
    // Away from the vehicle the same road segment is selectable.
    fake.fire('click', click(99, 10));
    expect(controller.snapshot().ids.edges).toEqual(['e1']);
  });

  it('shows no hover over a vehicle', () => {
    const { fake, layers, flush } = setup({ vehicleAt: () => true });
    fake.hits = [edgeHit('e1')];
    fake.fire('mousemove', { point: { x: 1, y: 1 }, originalEvent: { buttons: 0 } });
    flush();
    expect(layers.setHovered).not.toHaveBeenCalled();
    expect(fake.cursor.style.cursor).toBe('');
  });
});

describe('shift+click', () => {
  it('adds to the selection; a plain click replaces it', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('e1')];
    fake.fire('click', click());
    fake.hits = [edgeHit('e2')];
    fake.fire('click', click(20, 20, true));
    fake.hits = [junctionHit('j1')];
    fake.fire('click', click(30, 30, true));
    expect(controller.snapshot().ids).toEqual({
      edges: ['e1', 'e2'],
      junctions: ['j1'],
      signals: [],
    });
    fake.hits = [edgeHit('e3')];
    fake.fire('click', click(40, 40));
    expect(controller.snapshot().ids).toEqual({ edges: ['e3'], junctions: [], signals: [] });
  });
});

describe('shift+click on a real map (box zoom owns shift+mousedown)', () => {
  it('a stationary shift+click arrives as boxzoomcancel and adds the item under the pointer', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('e1')];
    fake.fire('click', click());
    fake.hits = [junctionHit('j1')];
    fake.fire('boxzoomcancel', {
      originalEvent: { shiftKey: true, button: 0, clientX: 130, clientY: 70 },
    });
    expect(controller.snapshot().ids).toEqual({ edges: ['e1'], junctions: ['j1'], signals: [] });
  });

  it('ignores an Esc-cancelled box drag and a non-left button', () => {
    const { fake, controller } = setup();
    fake.hits = [edgeHit('e1')];
    fake.fire('boxzoomcancel', { originalEvent: { key: 'Escape' } });
    fake.fire('boxzoomcancel', {
      originalEvent: { shiftKey: true, button: 2, clientX: 130, clientY: 70 },
    });
    expect(controller.snapshot().ids.edges).toEqual([]);
  });

  it('leaves a vehicle under a shift+click to the camera', () => {
    const { fake, controller } = setup({ vehicleAt: () => true });
    fake.hits = [edgeHit('e1')];
    fake.fire('boxzoomcancel', {
      originalEvent: { shiftKey: true, button: 0, clientX: 130, clientY: 70 },
    });
    expect(controller.snapshot().ids.edges).toEqual([]);
  });
});

describe('hover', () => {
  it('shows a pointer cursor and a highlight, once per frame, and restores both', () => {
    const { fake, layers, flush } = setup();
    fake.hits = [edgeHit('e1')];
    fake.fire('mousemove', { point: { x: 1, y: 1 }, originalEvent: { buttons: 0 } });
    fake.fire('mousemove', { point: { x: 2, y: 2 }, originalEvent: { buttons: 0 } });
    expect(fake.queries).toHaveLength(0);
    flush();
    expect(fake.queries).toHaveLength(1);
    expect(layers.setHovered).toHaveBeenLastCalledWith({ kind: 'edge', id: 'e1' });
    expect(fake.cursor.style.cursor).toBe('pointer');
    fake.hits = [];
    fake.fire('mousemove', { point: { x: 5, y: 5 }, originalEvent: { buttons: 0 } });
    flush();
    expect(layers.setHovered).toHaveBeenLastCalledWith(null);
    expect(fake.cursor.style.cursor).toBe('');
  });

  it('does no hover work while a button is down (a drag or a pan)', () => {
    const { fake, layers, flush } = setup();
    fake.hits = [edgeHit('e1')];
    fake.fire('mousemove', { point: { x: 1, y: 1 }, originalEvent: { buttons: 1 } });
    flush();
    expect(fake.queries).toHaveLength(0);
    expect(layers.setHovered).not.toHaveBeenCalled();
  });

  it('clears on mouseout and on unsubscribe', () => {
    const { fake, layers, flush, off } = setup();
    fake.hits = [junctionHit('j1')];
    fake.fire('mousemove', { point: { x: 1, y: 1 }, originalEvent: { buttons: 0 } });
    flush();
    expect(fake.cursor.style.cursor).toBe('pointer');
    fake.fireOut();
    expect(fake.cursor.style.cursor).toBe('');
    fake.fire('mousemove', { point: { x: 1, y: 1 }, originalEvent: { buttons: 0 } });
    flush();
    off();
    expect(fake.cursor.style.cursor).toBe('');
    expect(layers.setHovered).toHaveBeenLastCalledWith(null);
    expect(fake.listeners()).toBe(0);
  });
});

describe('Esc', () => {
  function target() {
    const listeners = new Set<(e: KeyboardEvent) => void>();
    return {
      listeners,
      addEventListener: (_: 'keydown', fn: (e: KeyboardEvent) => void) => listeners.add(fn),
      removeEventListener: (_: 'keydown', fn: (e: KeyboardEvent) => void) => listeners.delete(fn),
      press(key: string) {
        const stop = vi.fn();
        const e = { key, stopPropagation: stop } as unknown as KeyboardEvent;
        for (const fn of [...listeners]) fn(e);
        return stop;
      },
    };
  }

  it('clears the selection and stops the key, so the camera does not also react', () => {
    const controller = createSelectionController();
    controller.setIndex(INDEX);
    controller.select({ kind: 'edge', id: 'e1' }, false);
    controller.select({ kind: 'signal', id: 'tls-1' }, true);
    const t = target();
    const off = installEscapeClear(t, controller);
    const stopped = t.press('Escape');
    expect(controller.snapshot().ids).toEqual({ edges: [], junctions: [], signals: [] });
    expect(stopped).toHaveBeenCalled();
    off();
    expect(t.listeners.size).toBe(0);
  });

  it('with nothing selected, Esc passes through to the camera', () => {
    const controller = createSelectionController();
    const t = target();
    installEscapeClear(t, controller);
    const stopped = t.press('Escape');
    expect(stopped).not.toHaveBeenCalled();
  });

  it('ignores other keys', () => {
    const controller = createSelectionController();
    controller.setIndex(INDEX);
    controller.select({ kind: 'edge', id: 'e1' }, false);
    const t = target();
    installEscapeClear(t, controller);
    t.press('a');
    expect(controller.snapshot().ids.edges).toEqual(['e1']);
  });
});
