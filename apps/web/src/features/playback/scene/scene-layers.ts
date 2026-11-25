// Scene layers (Requirement 12). Fixed ids prefixed `scene-`, bottom to top: lane surfaces,
// junction and connection surfaces, markings, arrows, signal heads; the Vehicle_Layer is added
// after them by the caller and stays on top. Everything goes through a narrow map interface so a
// fake map can record the call order.
import {
  APPEARANCES,
  APPEARANCE_STYLES,
  ARROW_MIN_ZOOM,
  ASPHALT_COLOR,
  AUX_LANE_COLOR,
  HEAD_MIN_ZOOM,
  MARKING_COLOR,
  MARKING_MIN_ZOOM,
  SCENE_LAYER_IDS,
  SCENE_SOURCE_IDS,
  type Appearance,
} from '@simtj/playback';
import { LAYER_IDS } from '../layers/layer-ids';
import { tolerateRemovedMap } from '../layers/map-removed';
import { buildSceneIcons, type SdfIcon } from './sdf-icons';

export interface SceneStyleLayer {
  id: string;
  type: string;
}

export interface SceneMapLike {
  getStyle(): { layers: readonly SceneStyleLayer[] };
  addSource(id: string, source: unknown): unknown;
  getSource(id: string): unknown;
  removeSource(id: string): unknown;
  addLayer(layer: unknown, beforeId?: string): unknown;
  getLayer(id: string): unknown;
  removeLayer(id: string): unknown;
  /** Present on a real map; lets the scene put an already mounted congestion overlay under the markings (28.4). */
  moveLayer?(id: string, beforeId?: string): unknown;
  setLayoutProperty(id: string, name: string, value: unknown): unknown;
  hasImage(id: string): boolean;
  addImage(id: string, image: SdfIcon, options: { sdf: boolean; pixelRatio?: number }): unknown;
  removeImage(id: string): unknown;
  setFeatureState(target: { source: string; id: string }, state: Record<string, unknown>): unknown;
  on(type: 'styledata', listener: () => void): unknown;
  off(type: 'styledata', listener: () => void): unknown;
  triggerRepaint(): unknown;
}

export type SceneGroup = 'lanes' | 'arrows' | 'signals';

export const HEAD_LAYER_IDS: Readonly<Record<Appearance, string>> = {
  red: `${SCENE_LAYER_IDS.heads}-red`,
  yellow: `${SCENE_LAYER_IDS.heads}-yellow`,
  green: `${SCENE_LAYER_IDS.heads}-green`,
  off: `${SCENE_LAYER_IDS.heads}-off`,
  unknown: `${SCENE_LAYER_IDS.heads}-unknown`,
};

const LANE_GROUP_LAYERS = [
  SCENE_LAYER_IDS.surfaceLane,
  SCENE_LAYER_IDS.surfaceAux,
  SCENE_LAYER_IDS.surfaceJunction,
  SCENE_LAYER_IDS.markingSolid,
  SCENE_LAYER_IDS.markingDashed,
] as const;

export const GROUP_LAYERS: Readonly<Record<SceneGroup, readonly string[]>> = {
  lanes: LANE_GROUP_LAYERS,
  arrows: [SCENE_LAYER_IDS.arrows],
  signals: APPEARANCES.map((a) => HEAD_LAYER_IDS[a]),
};

/** Every layer id of the scene, bottom to top. */
export const ALL_SCENE_LAYER_IDS: readonly string[] = [
  ...LANE_GROUP_LAYERS,
  SCENE_LAYER_IDS.arrows,
  ...GROUP_LAYERS.signals,
  SCENE_LAYER_IDS.roads,
];

const EXISTING_ANCHORS: readonly string[] = [
  LAYER_IDS.congestion,
  LAYER_IDS.highlight,
  LAYER_IDS.buildings,
  LAYER_IDS.vehicles,
  LAYER_IDS.telemetry,
];

/**
 * Where to insert the scene (12.1, 12.4): before the lowest playback layer already mounted, else
 * before the first building extrusion or base-map symbol layer, else on top (`missing`).
 */
export function chooseSceneAnchor(layers: readonly SceneStyleLayer[]): {
  beforeId: string | undefined;
  missing: boolean;
} {
  const mounted = layers.find((l) => EXISTING_ANCHORS.includes(l.id));
  if (mounted !== undefined) return { beforeId: mounted.id, missing: false };
  const base = layers.find(
    (l) => !l.id.startsWith('scene-') && (l.type === 'fill-extrusion' || l.type === 'symbol'),
  );
  if (base !== undefined) return { beforeId: base.id, missing: false };
  return { beforeId: undefined, missing: true };
}

const METERS_PER_PIXEL_Z0 = 78_271.517;

/** Zoom-only width expression: 0.15 m on the ground at the map latitude (2.2, A-06). */
export function markingWidthExpression(latitude: number, meters = 0.15): unknown {
  const cos = Math.cos((latitude * Math.PI) / 180);
  const px = (zoom: number): number => meters / ((METERS_PER_PIXEL_Z0 * cos) / 2 ** zoom);
  return ['interpolate', ['exponential', 2], ['zoom'], 17, px(17), 22, px(22)];
}

const isLaneOrConnection = ['in', ['get', 'kind'], ['literal', ['lane', 'connection']]];

function layerSpecs(latitude: number): unknown[] {
  const surface = SCENE_SOURCE_IDS.surfaces;
  const heads = APPEARANCES.map((appearance) => ({
    id: HEAD_LAYER_IDS[appearance],
    type: 'symbol',
    source: SCENE_SOURCE_IDS.heads,
    minzoom: HEAD_MIN_ZOOM,
    layout: {
      'icon-image': `scene-head-${appearance}`,
      'icon-size': ['interpolate', ['linear'], ['zoom'], 16, 0.5, 19, 1.2],
      'icon-allow-overlap': true,
      'icon-ignore-placement': true,
      'icon-pitch-alignment': 'viewport',
    },
    paint: {
      'icon-color': APPEARANCE_STYLES[appearance].color,
      // Feature state cannot drive a layout property, so there is one layer per appearance and
      // the state only switches its opacity. A head without state is `unknown` (8.6, 10.1).
      'icon-opacity': [
        'case',
        ['==', ['coalesce', ['feature-state', 'appearance'], 'unknown'], appearance],
        1,
        0,
      ],
    },
  }));
  return [
    {
      id: SCENE_LAYER_IDS.surfaceLane,
      type: 'fill',
      source: surface,
      filter: ['all', isLaneOrConnection, ['==', ['get', 'motor'], true]],
      paint: { 'fill-color': ASPHALT_COLOR, 'fill-opacity': 1, 'fill-antialias': true },
    },
    {
      id: SCENE_LAYER_IDS.surfaceAux,
      type: 'fill',
      source: surface,
      filter: ['all', isLaneOrConnection, ['==', ['get', 'motor'], false]],
      paint: { 'fill-color': AUX_LANE_COLOR, 'fill-opacity': 1 },
    },
    {
      id: SCENE_LAYER_IDS.surfaceJunction,
      type: 'fill',
      source: surface,
      filter: ['==', ['get', 'kind'], 'junction'],
      paint: { 'fill-color': ASPHALT_COLOR, 'fill-opacity': 1 },
    },
    {
      id: SCENE_LAYER_IDS.markingSolid,
      type: 'line',
      source: SCENE_SOURCE_IDS.markings,
      minzoom: MARKING_MIN_ZOOM,
      filter: ['==', ['get', 'style'], 'solid'],
      paint: { 'line-color': MARKING_COLOR, 'line-width': markingWidthExpression(latitude) },
    },
    {
      id: SCENE_LAYER_IDS.markingDashed,
      type: 'line',
      source: SCENE_SOURCE_IDS.markings,
      minzoom: MARKING_MIN_ZOOM,
      filter: ['==', ['get', 'style'], 'dashed'],
      paint: {
        'line-color': MARKING_COLOR,
        'line-width': markingWidthExpression(latitude),
        'line-dasharray': [3, 3],
      },
    },
    {
      id: SCENE_LAYER_IDS.arrows,
      type: 'symbol',
      source: SCENE_SOURCE_IDS.arrows,
      minzoom: ARROW_MIN_ZOOM,
      layout: {
        'icon-image': ['concat', 'scene-arrow-', ['get', 'variant']],
        'icon-rotate': ['get', 'bearingDeg'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 17, 0.35, 21, 0.9],
      },
      paint: { 'icon-color': MARKING_COLOR },
    },
    ...heads,
  ];
}

export interface SceneData {
  surfaces: unknown;
  markings: unknown;
  arrows: unknown;
  heads: unknown;
}

export interface SceneOptions {
  /** Latitude for the marking width expression: the map center or the area center. */
  latitude: number;
  /** Heads are drawn unless the mode is `ABSENT` or `NO_SIGNALS`. */
  headsEnabled: boolean;
  onAnchorMissing: () => void;
}

export interface SceneHandle {
  /** Idempotent: re-adds what a style reload removed, then reapplies visibility and head states. */
  ensure(): void;
  remove(): void;
  setGroupVisible(group: SceneGroup, visible: boolean): void;
  /** Feature state of the heads that changed; remembered for a style reload. */
  setHeadAppearances(changes: readonly { headId: string; appearance: Appearance }[]): void;
  setHeadsEnabled(enabled: boolean): void;
}

const GEOJSON_SOURCES: readonly (readonly [string, keyof SceneData])[] = [
  [SCENE_SOURCE_IDS.surfaces, 'surfaces'],
  [SCENE_SOURCE_IDS.markings, 'markings'],
  [SCENE_SOURCE_IDS.arrows, 'arrows'],
  [SCENE_SOURCE_IDS.heads, 'heads'],
];

export function mountScene(map: SceneMapLike, data: SceneData, o: SceneOptions): SceneHandle {
  const visible: Record<SceneGroup, boolean> = { lanes: true, arrows: true, signals: true };
  const appearances = new Map<string, Appearance>();
  let headsEnabled = o.headsEnabled;
  let anchorLogged = false;
  let removed = false;

  const applyVisibility = (): void => {
    for (const group of Object.keys(visible) as SceneGroup[]) {
      const on = visible[group] && (group !== 'signals' || headsEnabled);
      for (const id of GROUP_LAYERS[group]) {
        if (map.getLayer(id) !== undefined) {
          map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
        }
      }
    }
  };

  const ensure = (): void => {
    if (removed) return;
    const icons = buildSceneIconsOnce();
    for (const [id, icon] of icons) {
      if (!map.hasImage(id)) map.addImage(id, icon, { sdf: true });
    }
    let added = false;
    for (const [id, key] of GEOJSON_SOURCES) {
      if (map.getSource(id) === undefined) {
        map.addSource(id, { type: 'geojson', data: data[key], promoteId: 'featureId' });
        added = true;
      }
    }
    const specs = layerSpecs(o.latitude) as { id: string }[];
    const missingLayers = specs.filter((s) => map.getLayer(s.id) === undefined);
    if (missingLayers.length > 0) {
      const anchor = chooseSceneAnchor(map.getStyle().layers);
      if (anchor.missing && !anchorLogged) {
        anchorLogged = true;
        o.onAnchorMissing();
      }
      for (const spec of missingLayers) map.addLayer(spec, anchor.beforeId);
      // The scene was anchored below an already mounted congestion overlay, which would cover the
      // markings: put the overlay back just under them (28.4).
      if (
        map.moveLayer !== undefined &&
        map.getLayer(LAYER_IDS.congestion) !== undefined &&
        map.getLayer(SCENE_LAYER_IDS.markingSolid) !== undefined
      ) {
        map.moveLayer(LAYER_IDS.congestion, SCENE_LAYER_IDS.markingSolid);
      }
      added = true;
    }
    if (added) {
      applyVisibility();
      for (const [headId, appearance] of appearances) {
        map.setFeatureState({ source: SCENE_SOURCE_IDS.heads, id: headId }, { appearance });
      }
      map.triggerRepaint();
    }
  };

  const onStyleData = (): void => {
    // `styledata` also fires for our own additions; `ensure` is idempotent, so that is harmless.
    if (map.getSource(SCENE_SOURCE_IDS.surfaces) === undefined) ensure();
  };
  map.on('styledata', onStyleData);
  ensure();

  return {
    ensure,
    remove() {
      if (removed) return;
      removed = true;
      tolerateRemovedMap(() => {
        map.off('styledata', onStyleData);
      });
      removeSceneLayers(map);
    },
    setGroupVisible(group, on) {
      visible[group] = on;
      applyVisibility();
      map.triggerRepaint();
    },
    setHeadAppearances(changes) {
      for (const c of changes) {
        appearances.set(c.headId, c.appearance);
        if (map.getSource(SCENE_SOURCE_IDS.heads) !== undefined) {
          map.setFeatureState(
            { source: SCENE_SOURCE_IDS.heads, id: c.headId },
            { appearance: c.appearance },
          );
        }
      }
      if (changes.length > 0) map.triggerRepaint();
    },
    setHeadsEnabled(enabled) {
      headsEnabled = enabled;
      applyVisibility();
    },
  };
}

let iconCache: ReadonlyMap<string, SdfIcon> | null = null;
function buildSceneIconsOnce(): ReadonlyMap<string, SdfIcon> {
  iconCache ??= buildSceneIcons();
  return iconCache;
}

/** Removes layers, sources and images in reverse order; safe to call twice (12.5). */
export function removeSceneLayers(map: SceneMapLike): void {
  // A map already removed by its provider has no style: its lookups throw and there is nothing
  // left to remove.
  tolerateRemovedMap(() => {
    for (const id of [...ALL_SCENE_LAYER_IDS].reverse()) {
      if (map.getLayer(id) !== undefined) map.removeLayer(id);
    }
    for (const id of Object.values(SCENE_SOURCE_IDS)) {
      if (map.getSource(id) !== undefined) map.removeSource(id);
    }
    for (const id of buildSceneIconsOnce().keys()) {
      if (map.hasImage(id)) map.removeImage(id);
    }
  });
}

export interface RoadLine {
  readonly id: string;
  readonly coordinates: readonly (readonly [number, number])[];
}

/**
 * The Simplified_Roads_Layer: one thin grey line per edge from `roads.geojson`, drawn only with
 * the Fallback_Note (3.6). Returns the remover.
 */
export function mountSimplifiedRoads(
  map: SceneMapLike,
  roads: readonly RoadLine[],
  o: Pick<SceneOptions, 'onAnchorMissing'>,
): () => void {
  const collection = {
    type: 'FeatureCollection',
    features: roads.map((r) => ({
      type: 'Feature',
      id: r.id,
      properties: { featureId: r.id },
      geometry: { type: 'LineString', coordinates: r.coordinates },
    })),
  };
  if (map.getSource(SCENE_SOURCE_IDS.roads) === undefined) {
    map.addSource(SCENE_SOURCE_IDS.roads, { type: 'geojson', data: collection });
  }
  if (map.getLayer(SCENE_LAYER_IDS.roads) === undefined) {
    const anchor = chooseSceneAnchor(map.getStyle().layers);
    if (anchor.missing) o.onAnchorMissing();
    map.addLayer(
      {
        id: SCENE_LAYER_IDS.roads,
        type: 'line',
        source: SCENE_SOURCE_IDS.roads,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#5F6368', 'line-width': 3 },
      },
      anchor.beforeId,
    );
  }
  return () => {
    tolerateRemovedMap(() => {
      if (map.getLayer(SCENE_LAYER_IDS.roads) !== undefined) map.removeLayer(SCENE_LAYER_IDS.roads);
      if (map.getSource(SCENE_SOURCE_IDS.roads) !== undefined) {
        map.removeSource(SCENE_SOURCE_IDS.roads);
      }
    });
  };
}
