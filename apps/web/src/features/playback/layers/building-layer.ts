// Building_Layer (Requirements 2.1 to 2.3, 14.14). Extrudes the building footprints that the active
// tile style already serves. No building data is copied or stored (2.2), and with terrain on MapLibre
// drapes the extrusions itself: no per-building terrain offset is computed here (14.14).
import type { StyleSpecification } from 'maplibre-gl';
import type { ClientLogger } from '../../../shared/logging/types';
import { buildPlaybackLog } from '../logging';
import { LAYER_IDS } from './layer-ids';
import { tolerateRemovedMap } from './map-removed';

export interface BuildingSpec {
  source: string;
  sourceLayer: string;
  heightExpr: unknown;
  baseExpr: unknown;
  /** The style extrusion layer's filter (for example `["!has","hide_3d"]`), kept so flat features stay flat. */
  filter?: unknown;
  beforeId: string | undefined;
  /** Style extrusion layers on the same source layer, hidden while the 3D view is mounted. */
  hideIds: readonly string[];
}

const DEFAULT_HEIGHT = ['coalesce', ['get', 'render_height'], 0];
const DEFAULT_BASE = ['coalesce', ['get', 'render_min_height'], 0];
/**
 * Our layer's minimum zoom. The style's own 3D layer starts at 15, but a replay can sit a little
 * below that on a wide viewport, and the tiles carry the `building` layer from z13: 14 keeps
 * buildings visible there without drawing tiny extrusions in the far overview.
 */
export const BUILDINGS_MIN_ZOOM = 14;

/**
 * Pure. Turns a style paint value into something valid inside an expression. Legacy style functions
 * (`{property, type: 'identity'}`) cannot be nested in expressions, so an identity function becomes
 * `['coalesce', ['get', property], 0]`. Numbers and expression arrays pass through; any other value
 * (legacy stops functions, missing, wrong type) becomes `fallback`.
 */
export function toExpression(value: unknown, fallback: unknown): unknown {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value;
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const fn = value as { property?: unknown; type?: unknown; stops?: unknown };
    if (
      typeof fn.property === 'string' &&
      fn.property.length > 0 &&
      fn.stops === undefined &&
      (fn.type === undefined || fn.type === 'identity')
    ) {
      return ['coalesce', ['get', fn.property], 0];
    }
  }
  return fallback;
}

// Height-based tint (visual only), tuned to low-rise data (about 49 m at most in Zona Río):
// warm light grey at ground level, progressively cooler and darker blue-grey with height.
function colorByHeight(heightExpr: unknown): unknown {
  return [
    'interpolate',
    ['linear'],
    ['to-number', heightExpr, 0],
    0,
    '#D9D4CC',
    10,
    '#C9CCD1',
    20,
    '#B3BFCF',
    35,
    '#98A9C2',
    60,
    '#7A8CAA',
  ];
}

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
    heightExpr: toExpression(paint['fill-extrusion-height'], DEFAULT_HEIGHT),
    baseExpr: toExpression(paint['fill-extrusion-base'], DEFAULT_BASE),
    ...(extrusion?.['filter'] !== undefined ? { filter: extrusion['filter'] } : {}),
    beforeId: firstSymbol?.id,
    hideIds: buildings
      .filter((l) => l.type === 'fill-extrusion' && l.id !== LAYER_IDS.buildings)
      .map((l) => l.id),
  };
}

export interface BuildingMap {
  getLayer(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  removeLayer(id: string): unknown;
  getLayoutProperty(id: string, name: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
}

/**
 * Adds `simtj-pb-buildings`; the returned function removes it and restores the hidden style layers.
 * Our layer goes in first. The style's own extrusion layers are hidden only after `getLayer` confirms
 * ours exists, so a rejected layer never leaves the user without buildings.
 */
export function mountBuildingLayer(
  map: BuildingMap,
  spec: BuildingSpec,
  logger?: ClientLogger,
): () => void {
  const before =
    spec.beforeId !== undefined && map.getLayer(spec.beforeId) !== undefined
      ? spec.beforeId
      : undefined;
  let added = false;
  try {
    map.addLayer(
      {
        id: LAYER_IDS.buildings,
        type: 'fill-extrusion',
        source: spec.source,
        'source-layer': spec.sourceLayer,
        minzoom: BUILDINGS_MIN_ZOOM,
        ...(spec.filter !== undefined ? { filter: spec.filter } : {}),
        paint: {
          'fill-extrusion-color': colorByHeight(spec.heightExpr),
          'fill-extrusion-height': spec.heightExpr,
          'fill-extrusion-base': spec.baseExpr,
          'fill-extrusion-opacity': 0.85,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      before,
    );
    added = map.getLayer(LAYER_IDS.buildings) !== undefined;
  } catch {
    added = false;
  }
  if (!added) {
    try {
      logger?.log(buildPlaybackLog('PLAYBACK_BUILDINGS_UNAVAILABLE', {}));
    } catch {
      // A failing logger must not break the mount.
    }
    return () => undefined;
  }
  const hidden = new Map<string, unknown>();
  for (const id of spec.hideIds) {
    if (map.getLayer(id) === undefined) continue;
    hidden.set(id, map.getLayoutProperty(id, 'visibility'));
    map.setLayoutProperty(id, 'visibility', 'none');
  }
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
