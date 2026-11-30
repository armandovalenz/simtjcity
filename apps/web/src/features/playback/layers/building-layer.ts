// Building_Layer (Requirements 2.1 to 2.3, 14.14). Extrudes the building footprints that the active
// tile style already serves. No building data is copied or stored (2.2), and with terrain on MapLibre
// drapes the extrusions itself: no per-building terrain offset is computed here (14.14).
import type { StyleSpecification } from 'maplibre-gl';
import { LAYER_IDS } from './layer-ids';
import { tolerateRemovedMap } from './map-removed';

export interface BuildingSpec {
  source: string;
  sourceLayer: string;
  heightExpr: unknown;
  baseExpr: unknown;
  beforeId: string | undefined;
  /** Style extrusion layers on the same source layer, hidden while the 3D view is mounted. */
  hideIds: readonly string[];
}

const DEFAULT_HEIGHT = ['coalesce', ['get', 'render_height'], 0];
// Height-based tint (visual only): low buildings stay warm grey, towers go cooler and lighter.
function colorByHeight(heightExpr: unknown): unknown {
  return [
    'interpolate',
    ['linear'],
    ['to-number', heightExpr, 0],
    0,
    '#C9CCD1',
    30,
    '#B8C4D6',
    100,
    '#9FB4D3',
    200,
    '#8AA6D0',
  ];
}

const DEFAULT_BASE = ['coalesce', ['get', 'render_min_height'], 0];

type AnyLayer = StyleSpecification['layers'][number] & Record<string, unknown>;

/** Pure. `null` when the style has no building source layer (2.3, A-05). */
export function findBuildingSpec(style: StyleSpecification): BuildingSpec | null {
  const layers = style.layers as AnyLayer[];
  const buildings = layers.filter(
    (l) => l['source-layer'] === 'building' && typeof l['source'] === 'string',
  );
  const first = buildings[0];
  if (first === undefined) return null;
  const extrusion = buildings.find((l) => l.type === 'fill-extrusion');
  const paint = (extrusion?.['paint'] ?? {}) as Record<string, unknown>;
  const firstSymbol = layers.find((l) => l.type === 'symbol');
  return {
    source: first['source'] as string,
    sourceLayer: 'building',
    heightExpr: paint['fill-extrusion-height'] ?? DEFAULT_HEIGHT,
    baseExpr: paint['fill-extrusion-base'] ?? DEFAULT_BASE,
    beforeId: firstSymbol?.id,
    hideIds: buildings.filter((l) => l.type === 'fill-extrusion').map((l) => l.id),
  };
}

export interface BuildingMap {
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  getLayoutProperty(id: string, name: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
}

/** Adds `simtj-pb-buildings`; the returned function removes it and restores the hidden style layers. */
export function mountBuildingLayer(map: BuildingMap, spec: BuildingSpec): () => void {
  const hidden = new Map<string, unknown>();
  for (const id of spec.hideIds) {
    if (map.getLayer(id) === undefined) continue;
    hidden.set(id, map.getLayoutProperty(id, 'visibility'));
    map.setLayoutProperty(id, 'visibility', 'none');
  }
  const before =
    spec.beforeId !== undefined && map.getLayer(spec.beforeId) !== undefined
      ? spec.beforeId
      : undefined;
  map.addLayer(
    {
      id: LAYER_IDS.buildings,
      type: 'fill-extrusion',
      source: spec.source,
      'source-layer': spec.sourceLayer,
      paint: {
        'fill-extrusion-color': colorByHeight(spec.heightExpr),
        'fill-extrusion-height': spec.heightExpr,
        'fill-extrusion-base': spec.baseExpr,
        'fill-extrusion-opacity': 0.85,
      },
    },
    before,
  );
  return () => {
    tolerateRemovedMap(() => {
      if (map.getLayer(LAYER_IDS.buildings) !== undefined) map.removeLayer(LAYER_IDS.buildings);
      for (const [id, previous] of hidden) {
        if (map.getLayer(id) !== undefined)
          map.setLayoutProperty(id, 'visibility', previous ?? 'visible');
      }
    });
  };
}
