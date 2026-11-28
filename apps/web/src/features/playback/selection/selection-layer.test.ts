import { describe, expect, it } from 'vitest';
import { INDEX } from '../testing/selection-fixtures';
import {
  mountSelectionLayers,
  selectionAnchor,
  SELECTION_LAYER_IDS,
  SELECTION_SOURCE_IDS,
  type SelectionStyleMap,
} from './selection-layer';
import { EMPTY_IDS } from './selection-model';

function fakeMap() {
  const sources = new Map<string, { spec: Record<string, unknown>; data: unknown }>();
  const layers: { id: string; before: string | undefined; spec: Record<string, unknown> }[] = [];
  const state = new Map<string, Record<string, unknown>>();
  const map: SelectionStyleMap = {
    getSource: (id) =>
      sources.has(id)
        ? {
            setData: (d: unknown) => {
              const s = sources.get(id);
              if (s !== undefined) s.data = d;
            },
          }
        : undefined,
    addSource: (id, spec) => sources.set(id, { spec: spec as Record<string, unknown>, data: null }),
    removeSource: (id) => sources.delete(id),
    getLayer: (id) => layers.find((l) => l.id === id),
    addLayer: (spec, before) =>
      layers.push({
        id: (spec as { id: string }).id,
        before,
        spec: spec as Record<string, unknown>,
      }),
    removeLayer: (id) => {
      const i = layers.findIndex((l) => l.id === id);
      if (i >= 0) layers.splice(i, 1);
    },
    setFeatureState: (t, s) => {
      const key = `${t.source}/${t.id}`;
      state.set(key, { ...state.get(key), ...s });
    },
    removeFeatureState: () => undefined,
  };
  return { map, sources, layers, state };
}

describe('selection layers', () => {
  it('adds one source per kind with promoteId "id", so feature state can address a SUMO id', () => {
    const f = fakeMap();
    mountSelectionLayers(f.map);
    for (const id of Object.values(SELECTION_SOURCE_IDS)) {
      expect(f.sources.get(id)?.spec).toMatchObject({ type: 'geojson', promoteId: 'id' });
    }
  });

  it('adds hit layers and highlight layers, below the given layer when it exists', () => {
    const f = fakeMap();
    f.layers.push({ id: 'simtj-pb-buildings', before: undefined, spec: {} });
    mountSelectionLayers(f.map, 'simtj-pb-buildings');
    const ours = f.layers.filter((l) => l.id.startsWith('simtj-pb-sel-'));
    expect(ours.map((l) => l.id)).toEqual(Object.values(SELECTION_LAYER_IDS));
    expect(ours.every((l) => l.before === 'simtj-pb-buildings')).toBe(true);
    // A missing anchor means "on top", never an invalid layer id.
    const g = fakeMap();
    mountSelectionLayers(g.map, 'not-there');
    expect(g.layers.every((l) => l.before === undefined)).toBe(true);
  });

  it('draws highlights from feature state only (no data rewrite per pointer move)', () => {
    const f = fakeMap();
    mountSelectionLayers(f.map);
    const paint = (id: string) => JSON.stringify(f.layers.find((l) => l.id === id)?.spec['paint']);
    expect(paint(SELECTION_LAYER_IDS.edge)).toContain('feature-state');
    expect(paint(SELECTION_LAYER_IDS.junction)).toContain('feature-state');
    expect(paint(SELECTION_LAYER_IDS.signal)).toContain('feature-state');
    // The hit layers are invisible but queryable.
    expect(f.layers.find((l) => l.id === SELECTION_LAYER_IDS.edgeHit)?.spec['paint']).toMatchObject(
      {
        'line-opacity': 0.01,
      },
    );
  });

  it('writes the three collections from the index, keyed by SUMO id', () => {
    const f = fakeMap();
    const handle = mountSelectionLayers(f.map);
    handle.setData(INDEX);
    const ids = (kind: keyof typeof SELECTION_SOURCE_IDS): unknown[] =>
      (
        f.sources.get(SELECTION_SOURCE_IDS[kind])?.data as {
          features: { properties: { id: string } }[];
        }
      ).features.map((x) => x.properties.id);
    expect(ids('edge')).toEqual(['e1', 'e2', 'e3']);
    expect(ids('junction')).toEqual(['j1', 'j2', 'j3']);
    expect(ids('signal')).toEqual(['tls-1']);
  });

  it('keeps feature state equal to the selection, and hover separate', () => {
    const f = fakeMap();
    const handle = mountSelectionLayers(f.map);
    handle.setSelected({ edges: ['e1', 'e2'], junctions: [], signals: ['tls-1'] });
    expect(f.state.get('simtj-pb-sel-edges/e1')).toEqual({ selected: true });
    expect(f.state.get('simtj-pb-sel-signals/tls-1')).toEqual({ selected: true });
    handle.setSelected({ edges: ['e2'], junctions: [], signals: [] });
    expect(f.state.get('simtj-pb-sel-edges/e1')).toEqual({ selected: false });
    expect(f.state.get('simtj-pb-sel-edges/e2')).toEqual({ selected: true });
    expect(f.state.get('simtj-pb-sel-signals/tls-1')).toEqual({ selected: false });
    handle.setHovered({ kind: 'edge', id: 'e1' });
    expect(f.state.get('simtj-pb-sel-edges/e1')).toEqual({ selected: false, hover: true });
    handle.setHovered(null);
    expect(f.state.get('simtj-pb-sel-edges/e1')).toEqual({ selected: false, hover: false });
    handle.setSelected(EMPTY_IDS);
    expect(f.state.get('simtj-pb-sel-edges/e2')).toEqual({ selected: false });
  });

  it('removes every layer and source it added', () => {
    const f = fakeMap();
    const handle = mountSelectionLayers(f.map);
    handle.remove();
    expect(f.layers).toHaveLength(0);
    expect(f.sources.size).toBe(0);
  });
});

describe('selectionAnchor', () => {
  const style = (ids: string[]) => ({
    getLayer: (id: string) => (ids.includes(id) ? {} : undefined),
    getStyle: () => ({
      layers: [
        { id: 'bg', type: 'background' },
        { id: 'labels', type: 'symbol' },
      ],
    }),
  });
  it('goes below the lowest mounted playback layer, so vehicles stay on top', () => {
    expect(selectionAnchor(style(['simtj-pb-vehicles', 'simtj-pb-buildings']))).toBe(
      'simtj-pb-buildings',
    );
    expect(selectionAnchor(style(['simtj-pb-vehicles']))).toBe('simtj-pb-vehicles');
  });
  it('falls back to the first label layer', () => {
    expect(selectionAnchor(style([]))).toBe('labels');
  });
});
