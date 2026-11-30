// Atmosphere and relief (visual only). Sky, light and hillshade make the pitched 3D view read as a
// real place. Everything here is additive and best-effort: each call is guarded and wrapped, so a
// map that lacks a method, or a style that rejects a property, leaves the scene exactly as it was.
import { TERRAIN_SOURCE_ID } from '../../../shared';
import { tolerateRemovedMap } from '../layers/map-removed';
import { LAYER_IDS } from '../layers/layer-ids';

export const HILLSHADE_LAYER_ID = 'simtj-pb-hillshade';

export const SKY_SPEC = {
  'sky-color': '#7FB2E5',
  'horizon-color': '#DCE9F5',
  'fog-color': '#EEF3F8',
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.7,
  'fog-ground-blend': 0.4,
} as const;

export const LIGHT_SPEC = {
  anchor: 'map',
  position: [1.4, 210, 35],
  color: '#FFF4E0',
  intensity: 0.45,
} as const;

export interface AtmosphereMap {
  setSky?(sky: unknown): unknown;
  getSky?(): unknown;
  setLight?(light: unknown): unknown;
  getLight?(): unknown;
}

/** Applies sky and light; the returned function restores the previous values. Never throws. */
export function mountAtmosphere(map: AtmosphereMap): () => void {
  let previousSky: unknown;
  let previousLight: unknown;
  let skySet = false;
  let lightSet = false;
  try {
    if (typeof map.setSky === 'function') {
      previousSky = map.getSky?.();
      map.setSky(SKY_SPEC);
      skySet = true;
    }
  } catch {
    // Best effort: an unsupported sky leaves the scene unchanged.
  }
  try {
    if (typeof map.setLight === 'function') {
      previousLight = map.getLight?.();
      map.setLight(LIGHT_SPEC);
      lightSet = true;
    }
  } catch {
    // Best effort.
  }
  return () => {
    tolerateRemovedMap(() => {
      if (skySet && map.setSky !== undefined) map.setSky(previousSky);
      if (lightSet && map.setLight !== undefined && previousLight !== undefined)
        map.setLight(previousLight);
    });
  };
}

export interface HillshadeMap {
  getSource?(id: string): unknown;
  getLayer?(id: string): unknown;
  addLayer?(layer: unknown, beforeId?: string): unknown;
  removeLayer?(id: string): unknown;
  getStyle?(): { layers: { id: string; type: string }[] };
}

/** Adds a hillshade layer from the terrain source; no-op without that source. Never throws. */
export function mountHillshade(map: HillshadeMap): () => void {
  try {
    if (
      map.getSource?.(TERRAIN_SOURCE_ID) === undefined ||
      map.addLayer === undefined ||
      map.getLayer?.(HILLSHADE_LAYER_ID) !== undefined
    ) {
      return () => undefined;
    }
    const layers = map.getStyle?.().layers ?? [];
    const above = [LAYER_IDS.congestion, LAYER_IDS.highlight, LAYER_IDS.buildings];
    const before =
      above.find((id) => map.getLayer?.(id) !== undefined) ??
      layers.find((l) => l.type === 'symbol')?.id;
    map.addLayer(
      {
        id: HILLSHADE_LAYER_ID,
        type: 'hillshade',
        source: TERRAIN_SOURCE_ID,
        paint: {
          'hillshade-exaggeration': 0.35,
          'hillshade-shadow-color': '#3B4252',
          'hillshade-highlight-color': '#FFFFFF',
          'hillshade-accent-color': '#5E6A80',
        },
      },
      before,
    );
  } catch {
    return () => undefined;
  }
  return () => {
    tolerateRemovedMap(() => {
      if (map.getLayer?.(HILLSHADE_LAYER_ID) !== undefined) map.removeLayer?.(HILLSHADE_LAYER_ID);
    });
  };
}
