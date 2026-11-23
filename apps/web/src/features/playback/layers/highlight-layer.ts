// Highlight layer (Requirements 1.4, 1.7). A 6 px line for a selected edge or a ringed circle for a
// selected junction, drawn from the roads artifact. `setSelected` returns `false` when the ID is not
// in the roads collection, so the caller announces `playback.selectionNotInNetwork`.
import { roadKey, type RoadsIndex } from '../session/roads';
import { LAYER_IDS } from './layer-ids';
import { tolerateRemovedMap } from './map-removed';

export const HIGHLIGHT_SOURCE_ID = 'simtj-pb-highlight';
export const HIGHLIGHT_JUNCTION_LAYER_ID = 'simtj-pb-highlight-junction';

export interface HighlightMap {
  getSource(id: string): unknown;
  addSource(id: string, source: unknown): unknown;
  removeSource(id: string): unknown;
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
}

export interface HighlightLayer {
  setSelected(feature: { kind: 'edge' | 'junction'; id: string } | null): boolean;
  setRoads(roads: RoadsIndex | null): void;
  remove(): void;
}

const empty = { type: 'FeatureCollection', features: [] };

export function mountHighlightLayer(map: HighlightMap, beforeId?: string): HighlightLayer {
  let roads: RoadsIndex | null = null;
  let selected: { kind: 'edge' | 'junction'; id: string } | null = null;
  const before =
    beforeId !== undefined && map.getLayer(beforeId) !== undefined ? beforeId : undefined;
  map.addSource(HIGHLIGHT_SOURCE_ID, { type: 'geojson', data: empty });
  map.addLayer(
    {
      id: LAYER_IDS.highlight,
      type: 'line',
      source: HIGHLIGHT_SOURCE_ID,
      filter: ['==', ['geometry-type'], 'LineString'],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': 6, 'line-color': '#C2185B' },
    },
    before,
  );
  map.addLayer(
    {
      id: HIGHLIGHT_JUNCTION_LAYER_ID,
      type: 'circle',
      source: HIGHLIGHT_SOURCE_ID,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-radius': 9,
        'circle-color': '#FFFFFF',
        'circle-stroke-width': 3,
        'circle-stroke-color': '#C2185B',
      },
    },
    before,
  );
  const draw = (): boolean => {
    const source = map.getSource(HIGHLIGHT_SOURCE_ID) as
      { setData(d: unknown): unknown } | undefined;
    const feature =
      selected === null ? undefined : roads?.byKey.get(roadKey(selected.kind, selected.id));
    source?.setData(
      feature === undefined
        ? empty
        : {
            type: 'FeatureCollection',
            features: [{ type: 'Feature', properties: {}, geometry: feature.geometry }],
          },
    );
    return selected === null || feature !== undefined;
  };
  return {
    setSelected(feature) {
      selected = feature;
      // Without the roads document yet, the ID cannot be judged: report found and wait for `setRoads`.
      if (roads === null) return true;
      return draw();
    },
    setRoads(next) {
      roads = next;
      draw();
    },
    remove() {
      tolerateRemovedMap(() => {
        if (map.getLayer(HIGHLIGHT_JUNCTION_LAYER_ID) !== undefined)
          map.removeLayer(HIGHLIGHT_JUNCTION_LAYER_ID);
        if (map.getLayer(LAYER_IDS.highlight) !== undefined) map.removeLayer(LAYER_IDS.highlight);
        if (map.getSource(HIGHLIGHT_SOURCE_ID) !== undefined) {
          map.removeSource(HIGHLIGHT_SOURCE_ID);
        }
      });
    },
  };
}
