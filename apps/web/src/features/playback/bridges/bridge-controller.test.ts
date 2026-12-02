// @vitest-environment node
// Bridge controller against a fake map: throttled build on idle, the height field, the basemap
// and ground-scene masks (labels untouched), the layer order, and a clean restore on dispose.
import { SCENE_LAYER_IDS } from '@simtj/playback';
import { describe, expect, it } from 'vitest';
import { LAYER_IDS } from '../layers/layer-ids';
import { APPROACH_QUERY_FILTER, BRIDGE_QUERY_FILTER, mountBridges } from './bridge-controller';
import { BRIDGE_LAYER_ID } from './bridge-layer';
import { bridgeFeature, FRAME, lngLatLine } from './testing';

interface FakeLayer {
  id: string;
  type: string;
  source?: string;
  'source-layer'?: string;
  filter?: unknown;
}

function fakeMap(zoom = 16) {
  const layers: FakeLayer[] = [
    { id: 'water', type: 'fill', source: 'maptiler_planet', 'source-layer': 'water' },
    {
      id: 'road_bridge_casing',
      type: 'line',
      source: 'maptiler_planet',
      'source-layer': 'transportation',
      filter: ['all', ['==', 'brunnel', 'bridge'], ['in', 'class', 'primary', 'secondary']],
    },
    { id: 'road_major', type: 'line', source: 'maptiler_planet', 'source-layer': 'transportation' },
    { id: SCENE_LAYER_IDS.surfaceLane, type: 'fill', filter: ['==', ['get', 'motor'], true] },
    { id: SCENE_LAYER_IDS.markingSolid, type: 'line', filter: ['==', ['get', 'style'], 'solid'] },
    {
      id: 'road_shield',
      type: 'symbol',
      source: 'maptiler_planet',
      'source-layer': 'transportation_name',
    },
  ];
  const handlers = new Map<string, (() => void)[]>();
  const timers: (() => void)[] = [];
  const bridge = bridgeFeature([
    [0, 0],
    [300, 0],
  ]);
  const map = {
    layers,
    timers,
    queries: [] as string[],
    getStyle: () => ({ layers }),
    getZoom: () => zoom,
    getLayer: (id: string) => layers.find((l) => l.id === id),
    addLayer: (layer: { id: string; type: string }, before?: string) => {
      const i = before === undefined ? -1 : layers.findIndex((l) => l.id === before);
      const entry = { id: layer.id, type: layer.type };
      if (i < 0) layers.push(entry);
      else layers.splice(i, 0, entry);
    },
    moveLayer: (id: string, before?: string) => {
      const [entry] = layers.splice(
        layers.findIndex((l) => l.id === id),
        1,
      );
      if (entry === undefined) return;
      const i = before === undefined ? -1 : layers.findIndex((l) => l.id === before);
      if (i < 0) layers.push(entry);
      else layers.splice(i, 0, entry);
    },
    removeLayer: (id: string) => {
      layers.splice(
        layers.findIndex((l) => l.id === id),
        1,
      );
    },
    getFilter: (id: string) => structuredClone(layers.find((l) => l.id === id)?.filter),
    setFilter: (id: string, f: unknown) => {
      const l = layers.find((x) => x.id === id);
      if (l !== undefined) l.filter = f === null ? undefined : structuredClone(f);
    },
    querySourceFeatures: (_source: string, params: { sourceLayer: string }) => {
      map.queries.push(params.sourceLayer);
      return params.sourceLayer === 'transportation'
        ? [{ geometry: bridge.geometry, properties: bridge.properties }]
        : [];
    },
    on: (type: string, fn: () => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    },
    off: (type: string, fn: () => void) => {
      handlers.set(
        type,
        (handlers.get(type) ?? []).filter((h) => h !== fn),
      );
    },
    fire: (type: string) => {
      for (const h of handlers.get(type) ?? []) h();
    },
    handlerCount: () => [...handlers.values()].reduce((n, l) => n + l.length, 0),
    triggerRepaint: () => undefined,
  };
  return map;
}

function mount(map: ReturnType<typeof fakeMap>) {
  const fields: { edges: string[]; version: number }[] = [];
  let now = 0;
  const controller = mountBridges({
    map,
    origin: [FRAME.lng0, FRAME.lat0],
    ground: () => null,
    onField: (f) => fields.push({ edges: [...f.edgeIds], version: f.version }),
    onError: (e) => {
      throw e;
    },
    nowMs: () => (now += 5),
    setTimer: (fn) => map.timers.push(fn),
    clearTimer: () => undefined,
  });
  const flush = (): void => {
    while (map.timers.length > 0) map.timers.shift()?.();
  };
  return { controller, fields, flush };
}

const deckEdge = {
  id: 'e-bridge',
  coords: lngLatLine([
    [-50, 1],
    [350, 1],
  ]),
  laneCount: 3,
};

describe('mountBridges', () => {
  it('builds on idle, lifts the matched edge and masks only what the deck replaces', () => {
    const map = fakeMap();
    const { controller, fields, flush } = mount(map);
    controller.setEdges([deckEdge]);
    flush();
    expect(fields.at(-1)?.edges).toEqual(['e-bridge']);
    expect(controller.stats().chains).toBe(1);
    expect(controller.stats().triangles).toBeGreaterThan(0);
    expect(map.queries).toContain('transportation');
    // Basemap road lines and casings get the bridge exclusion, in the syntax of their own filter.
    const casing = map.getLayer('road_bridge_casing')?.filter as unknown[];
    expect(casing[0]).toBe('all');
    expect(JSON.stringify(casing)).toContain('"!in","class"');
    expect(JSON.stringify(map.getLayer('road_major')?.filter)).toContain('"brunnel"');
    // Shields and labels are untouched.
    expect(map.getLayer('road_shield')?.filter).toBeUndefined();
    // Our ground lanes and markings of the lifted edge are hidden.
    expect(JSON.stringify(map.getLayer(SCENE_LAYER_IDS.surfaceLane)?.filter)).toContain(
      'e-bridge_0',
    );
    expect(JSON.stringify(map.getLayer(SCENE_LAYER_IDS.markingSolid)?.filter)).toContain(
      'e-bridge',
    );
    // The layer sits below the ground markings (no congestion overlay mounted).
    const ids = map.layers.map((l) => l.id);
    expect(ids.indexOf(BRIDGE_LAYER_ID)).toBe(ids.indexOf(SCENE_LAYER_IDS.markingSolid) - 1);
    controller.dispose();
  });

  it('does not rebuild for the same chain set', () => {
    const map = fakeMap();
    const { controller, fields, flush } = mount(map);
    controller.setEdges([deckEdge]);
    flush();
    const builds = controller.stats().builds;
    map.fire('idle');
    flush();
    expect(controller.stats().builds).toBe(builds);
    expect(fields).toHaveLength(1);
    controller.dispose();
  });

  it('moves under a congestion overlay mounted later, and re-masks a remounted scene layer', () => {
    const map = fakeMap();
    const { controller, flush } = mount(map);
    controller.setEdges([deckEdge]);
    flush();
    map.addLayer({ id: LAYER_IDS.congestion, type: 'custom' }, SCENE_LAYER_IDS.surfaceLane);
    const lane = map.getLayer(SCENE_LAYER_IDS.surfaceLane);
    if (lane !== undefined) lane.filter = ['==', ['get', 'motor'], true];
    map.fire('styledata');
    const ids = map.layers.map((l) => l.id);
    expect(ids.indexOf(BRIDGE_LAYER_ID)).toBe(ids.indexOf(LAYER_IDS.congestion) - 1);
    expect(JSON.stringify(map.getLayer(SCENE_LAYER_IDS.surfaceLane)?.filter)).toContain(
      'e-bridge_0',
    );
    controller.dispose();
  });

  it('restores every filter, removes the layer and its listeners on dispose', () => {
    const map = fakeMap();
    const before = structuredClone(map.layers.map((l) => [l.id, l.filter]));
    const { controller, fields, flush } = mount(map);
    controller.setEdges([deckEdge]);
    flush();
    controller.dispose();
    expect(map.layers.map((l) => [l.id, l.filter])).toEqual(before);
    expect(map.handlerCount()).toBe(0);
    expect(fields.at(-1)).toEqual({ edges: [], version: 0 });
  });

  it('queries bridges, then ground slip roads as approach candidates', () => {
    const map = fakeMap();
    const filters: unknown[] = [];
    const query = map.querySourceFeatures;
    map.querySourceFeatures = (
      source: string,
      params: { sourceLayer: string; filter?: unknown },
    ) => {
      if (params.sourceLayer === 'transportation') filters.push(params.filter);
      return query(source, params);
    };
    const { controller, flush } = mount(map);
    flush();
    expect(filters).toEqual([BRIDGE_QUERY_FILTER, APPROACH_QUERY_FILTER]);
    // The fake answers the bridge to both queries: a bridge is never taken as an approach.
    expect(controller.stats().chains).toBe(1);
    expect(controller.stats().approaches).toBe(0);
    controller.dispose();
  });

  it('drops the decks, the lifts and the masks when zoomed out below the deck zoom', () => {
    const map = fakeMap();
    let zoom = 16;
    map.getZoom = () => zoom;
    const { controller, fields, flush } = mount(map);
    controller.setEdges([deckEdge]);
    flush();
    expect(fields.at(-1)?.edges).toEqual(['e-bridge']);
    zoom = 11;
    map.fire('idle');
    flush();
    expect(fields.at(-1)).toEqual({ edges: [], version: 0 });
    expect(controller.layer().state().triangles).toBe(0);
    expect(JSON.stringify(map.getLayer('road_major')?.filter ?? null)).not.toContain('brunnel');
    expect(JSON.stringify(map.getLayer(SCENE_LAYER_IDS.surfaceLane)?.filter)).not.toContain(
      'e-bridge',
    );
    // Zooming back in rebuilds.
    zoom = 16;
    map.fire('idle');
    flush();
    expect(fields.at(-1)?.edges).toEqual(['e-bridge']);
    controller.dispose();
  });

  it('leaves the basemap bridges alone below the deck zoom', () => {
    const map = fakeMap(11);
    const { controller, flush } = mount(map);
    flush();
    expect(controller.stats().builds).toBe(0);
    expect(JSON.stringify(map.getLayer('road_major')?.filter ?? null)).not.toContain('brunnel');
    controller.dispose();
  });
});
