// Selection layers: the MapLibre side of the replay selection, shared by the 3D and the 2D replay.
// Three GeoJSON sources (road segments, intersections, traffic signals), each with
// `promoteId: 'id'` so `setFeatureState` can address a feature by its SUMO id. A source per kind
// because a road segment id and an intersection id are different namespaces and may collide.
// Selected and hovered features are drawn through feature state alone (no `setData` per pointer
// move). Each source has a wide, nearly invisible hit layer so a click or tap does not need pixel
// precision. The congestion ribbons are a Three.js custom layer and cannot take feature state, so
// the road segment highlight is a line layer drawn over them.
import { LAYER_IDS } from '../layers/layer-ids';
import { tolerateRemovedMap } from '../layers/map-removed';
import type { SelectionIndex } from './selection-index';
import {
  itemsOf,
  type SelectionIds,
  type SelectionItem,
  type SelectionKind,
} from './selection-model';

export const SELECTION_SOURCE_IDS = {
  edge: 'simtj-pb-sel-edges',
  junction: 'simtj-pb-sel-junctions',
  signal: 'simtj-pb-sel-signals',
} as const satisfies Record<SelectionKind, string>;

export const SELECTION_LAYER_IDS = {
  edgeHit: 'simtj-pb-sel-edge-hit',
  edge: 'simtj-pb-sel-edge',
  junctionHit: 'simtj-pb-sel-junction-hit',
  junction: 'simtj-pb-sel-junction',
  signalHit: 'simtj-pb-sel-signal-hit',
  signal: 'simtj-pb-sel-signal',
} as const;

/** Layers a pointer can hit, by kind. */
export const HIT_LAYER_IDS: Readonly<Record<SelectionKind, string>> = {
  edge: SELECTION_LAYER_IDS.edgeHit,
  junction: SELECTION_LAYER_IDS.junctionHit,
  signal: SELECTION_LAYER_IDS.signalHit,
};

export const SELECTED_COLOR = '#C2185B';
export const HOVER_COLOR = '#F06292';
const SIGNAL_FILL = '#FFB300';
const HALO = '#FFFFFF';
const INK = '#202124';

export interface SelectionStyleMap {
  getSource(id: string): unknown;
  addSource(id: string, source: unknown): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  setFeatureState(target: { source: string; id: string }, state: Record<string, unknown>): unknown;
  removeFeatureState(target: { source: string; id?: string }, key?: string): unknown;
}

export interface SelectionLayerHandle {
  /** Replaces the three collections from the index. */
  setData(index: SelectionIndex): void;
  /** Marks exactly these items as selected (feature state `selected`). */
  setSelected(ids: SelectionIds): void;
  /** Marks one item as hovered, or none (feature state `hover`). */
  setHovered(item: SelectionItem | null): void;
  remove(): void;
}

const empty = { type: 'FeatureCollection', features: [] };
const isTrue = (key: string): unknown => ['boolean', ['feature-state', key], false];
const SIGNAL_RADIUS = 6;

function layerSpecs(): unknown[] {
  return [
    {
      id: SELECTION_LAYER_IDS.edgeHit,
      type: 'line',
      source: SELECTION_SOURCE_IDS.edge,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': 16, 'line-opacity': 0.01, 'line-color': '#000000' },
    },
    {
      id: SELECTION_LAYER_IDS.edge,
      type: 'line',
      source: SELECTION_SOURCE_IDS.edge,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': ['case', isTrue('selected'), SELECTED_COLOR, HOVER_COLOR],
        'line-width': ['case', isTrue('selected'), 6, isTrue('hover'), 4, 0],
        'line-opacity': ['case', isTrue('selected'), 0.9, isTrue('hover'), 0.55, 0],
      },
    },
    {
      id: SELECTION_LAYER_IDS.junctionHit,
      type: 'circle',
      source: SELECTION_SOURCE_IDS.junction,
      paint: { 'circle-radius': 12, 'circle-opacity': 0.01 },
    },
    {
      id: SELECTION_LAYER_IDS.junction,
      type: 'circle',
      source: SELECTION_SOURCE_IDS.junction,
      paint: {
        'circle-radius': ['case', isTrue('selected'), 9, isTrue('hover'), 8, 0],
        'circle-color': HALO,
        'circle-opacity': ['case', isTrue('selected'), 1, isTrue('hover'), 0.7, 0],
        'circle-stroke-width': ['case', isTrue('selected'), 3, 2],
        'circle-stroke-color': ['case', isTrue('selected'), SELECTED_COLOR, HOVER_COLOR],
        'circle-stroke-opacity': ['case', isTrue('selected'), 1, isTrue('hover'), 0.8, 0],
      },
    },
    {
      id: SELECTION_LAYER_IDS.signalHit,
      type: 'circle',
      source: SELECTION_SOURCE_IDS.signal,
      paint: { 'circle-radius': 14, 'circle-opacity': 0.01 },
    },
    {
      // A small amber marker with a dark ring: a shape cue, not color alone. Selected and hovered
      // signals grow and take the selection ring.
      id: SELECTION_LAYER_IDS.signal,
      type: 'circle',
      source: SELECTION_SOURCE_IDS.signal,
      paint: {
        'circle-radius': ['case', isTrue('selected'), 10, isTrue('hover'), 8, SIGNAL_RADIUS],
        'circle-color': SIGNAL_FILL,
        'circle-stroke-width': ['case', isTrue('selected'), 4, isTrue('hover'), 3, 1.5],
        'circle-stroke-color': [
          'case',
          isTrue('selected'),
          SELECTED_COLOR,
          isTrue('hover'),
          HOVER_COLOR,
          INK,
        ],
      },
    },
  ];
}

const features = (
  kind: SelectionKind,
  index: SelectionIndex,
): { type: 'FeatureCollection'; features: unknown[] } => {
  if (kind === 'edge') {
    return {
      type: 'FeatureCollection',
      features: [...index.edges.values()].map((e) => ({
        type: 'Feature',
        properties: { id: e.id },
        geometry: { type: 'LineString', coordinates: e.coordinates },
      })),
    };
  }
  if (kind === 'junction') {
    return {
      type: 'FeatureCollection',
      features: [...index.junctions.values()].map((j) => ({
        type: 'Feature',
        properties: { id: j.id },
        geometry: { type: 'Point', coordinates: j.position },
      })),
    };
  }
  return {
    type: 'FeatureCollection',
    features: [...index.signals.values()].map((s) => ({
      type: 'Feature',
      properties: { id: s.tlsId },
      geometry: { type: 'Point', coordinates: s.position },
    })),
  };
};

export function mountSelectionLayers(
  map: SelectionStyleMap,
  beforeId?: string,
): SelectionLayerHandle {
  const before =
    beforeId !== undefined && map.getLayer(beforeId) !== undefined ? beforeId : undefined;
  for (const kind of ['edge', 'junction', 'signal'] as const) {
    map.addSource(SELECTION_SOURCE_IDS[kind], { type: 'geojson', data: empty, promoteId: 'id' });
  }
  for (const spec of layerSpecs()) map.addLayer(spec, before);
  let applied: SelectionItem[] = [];
  let hovered: SelectionItem | null = null;
  const target = (item: SelectionItem): { source: string; id: string } => ({
    source: SELECTION_SOURCE_IDS[item.kind],
    id: item.id,
  });
  const key = (item: SelectionItem): string => `${item.kind}:${item.id}`;
  return {
    setData(index) {
      for (const kind of ['edge', 'junction', 'signal'] as const) {
        (
          map.getSource(SELECTION_SOURCE_IDS[kind]) as { setData(d: unknown): unknown } | undefined
        )?.setData(features(kind, index));
      }
    },
    setSelected(ids) {
      const next = itemsOf(ids);
      const nextKeys = new Set(next.map(key));
      for (const item of applied) {
        if (!nextKeys.has(key(item))) map.setFeatureState(target(item), { selected: false });
      }
      const appliedKeys = new Set(applied.map(key));
      for (const item of next) {
        if (!appliedKeys.has(key(item))) map.setFeatureState(target(item), { selected: true });
      }
      applied = next;
    },
    setHovered(item) {
      if (hovered !== null && (item === null || key(item) !== key(hovered))) {
        map.setFeatureState(target(hovered), { hover: false });
      }
      if (item !== null && (hovered === null || key(item) !== key(hovered))) {
        map.setFeatureState(target(item), { hover: true });
      }
      hovered = item;
    },
    remove() {
      tolerateRemovedMap(() => {
        for (const spec of layerSpecs().reverse()) {
          const id = (spec as { id: string }).id;
          if (map.getLayer(id) !== undefined) map.removeLayer(id);
        }
        for (const kind of ['edge', 'junction', 'signal'] as const) {
          if (map.getSource(SELECTION_SOURCE_IDS[kind]) !== undefined) {
            map.removeSource(SELECTION_SOURCE_IDS[kind]);
          }
        }
      });
    },
  };
}

/**
 * Where the selection layers go in the 3D replay: below the lowest playback layer that is mounted
 * (buildings, pedestrians, vehicles, telemetry), else below the first symbol layer, so the vehicles
 * stay on top and the base map labels stay readable.
 */
export function selectionAnchor(map: {
  getLayer(id: string): unknown;
  getStyle(): { layers: readonly { id: string; type: string }[] };
}): string | undefined {
  const mounted = [
    LAYER_IDS.buildings,
    LAYER_IDS.pedestrians,
    LAYER_IDS.vehicles,
    LAYER_IDS.telemetry,
  ].find((id) => map.getLayer(id) !== undefined);
  if (mounted !== undefined) return mounted;
  return map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
}
