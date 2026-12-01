// Atmosphere and relief (visual only). Sky, light and hillshade make the pitched 3D view read as a
// real place. Everything here is additive and best-effort: each call is guarded and wrapped, so a
// map that lacks a method, or a style that rejects a property, leaves the scene exactly as it was.
import { TERRAIN_SOURCE_ID } from '../../../shared';
import type { ClientLogger } from '../../../shared/logging/types';
import { buildPlaybackLog } from '../logging';
import { tolerateRemovedMap } from '../layers/map-removed';
import { LAYER_IDS } from '../layers/layer-ids';

export const HILLSHADE_LAYER_ID = 'simtj-pb-hillshade';

/** The pale cool grey-blue the distance fades to: horizon, fog and haze overlay. */
export const HAZE_COLOR = '#E3EBF3';
// MapLibre draws this fog only over terrain and only from pitch 60 (opacity ramps 0 to 1 over 60
// to 70 degrees); it never shows at a lower pitch. SceneHaze (a DOM gradient) covers that range.
// `atmosphere-blend` only matters on a globe projection, so it is left at its default.
export const SKY_SPEC = {
  'sky-color': '#7FB2E5',
  'horizon-color': HAZE_COLOR,
  'fog-color': HAZE_COLOR,
  'sky-horizon-blend': 0.6,
  'horizon-fog-blend': 0.6,
  'fog-ground-blend': 0.3,
} as const;
export const LIGHT_SPEC = {
  anchor: 'map',
  position: [1.4, 210, 35],
  color: '#FFF4E0',
  intensity: 0.45,
} as const;

/** MapLibre's documented default light, restored when the style declared none (see mountAtmosphere). */
export const DEFAULT_LIGHT = {
  anchor: 'viewport',
  position: [1.15, 210, 30],
  color: '#ffffff',
  intensity: 0.5,
} as const;

/** Reports a best-effort failure; a logger that itself throws must not break the "never throws" contract. */
function report(logger: ClientLogger | undefined, step: string): void {
  try {
    logger?.log(buildPlaybackLog('PLAYBACK_ATMOSPHERE_UNAVAILABLE', {}));
    logger?.debug(`atmosphere.failed.${step}`);
  } catch {
    // Logging is itself best effort.
  }
}

function note(logger: ClientLogger | undefined, event: string): void {
  try {
    logger?.debug(event);
  } catch {
    // Logging is itself best effort.
  }
}

/** Runs `cleanup`; tolerates a removed map and reports any other fault instead of throwing. */
function safeCleanup(logger: ClientLogger | undefined, step: string, cleanup: () => void): void {
  try {
    tolerateRemovedMap(cleanup);
  } catch {
    report(logger, step);
  }
}

export interface AtmosphereMap {
  setSky?(sky: unknown): unknown;
  getSky?(): unknown;
  setLight?(light: unknown): unknown;
  getLight?(): unknown;
  on?(type: 'style.load', listener: () => void): unknown;
  off?(type: 'style.load', listener: () => void): unknown;
}

/**
 * Applies sky and light; the returned function restores the previous values. When the style had no
 * light, MapLibre's default light is restored (not left as LIGHT_SPEC). Never throws; failures go to
 * the optional logger.
 */
export function mountAtmosphere(map: AtmosphereMap, logger?: ClientLogger): () => void {
  let previousSky: unknown;
  let previousLight: unknown;
  let skySet = false;
  let lightSet = false;
  try {
    if (typeof map.setSky === 'function') {
      previousSky = map.getSky?.();
      map.setSky(SKY_SPEC);
      skySet = true;
    } else {
      note(logger, 'atmosphere.sky.unsupported');
    }
  } catch {
    // Best effort: an unsupported sky leaves the scene unchanged.
    report(logger, 'sky');
  }
  try {
    if (typeof map.setLight === 'function') {
      previousLight = map.getLight?.();
      map.setLight(LIGHT_SPEC);
      lightSet = true;
    } else {
      note(logger, 'atmosphere.light.unsupported');
    }
  } catch {
    // Best effort.
    report(logger, 'light');
  }
  // A style reload resets sky and light to the style's own; apply ours again.
  const reapply = (): void => {
    try {
      if (skySet) map.setSky?.(SKY_SPEC);
      if (lightSet) map.setLight?.(LIGHT_SPEC);
    } catch {
      report(logger, 'reapply');
    }
  };
  map.on?.('style.load', reapply);
  return () => {
    safeCleanup(logger, 'style-load-off', () => {
      map.off?.('style.load', reapply);
    });
    safeCleanup(logger, 'sky-restore', () => {
      if (skySet && map.setSky !== undefined) map.setSky(previousSky);
    });
    safeCleanup(logger, 'light-restore', () => {
      if (!lightSet || map.setLight === undefined) return;
      // setLight only touches the keys it is given, so a missing previous light is restored as the
      // full default, and a partial previous light is completed with defaults.
      const prior =
        typeof previousLight === 'object' && previousLight !== null ? previousLight : {};
      map.setLight({ ...DEFAULT_LIGHT, ...prior });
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
export function mountHillshade(map: HillshadeMap, logger?: ClientLogger): () => void {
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
    report(logger, 'hillshade');
    return () => undefined;
  }
  return () => {
    safeCleanup(logger, 'hillshade-remove', () => {
      if (map.getLayer?.(HILLSHADE_LAYER_ID) !== undefined) map.removeLayer?.(HILLSHADE_LAYER_ID);
    });
  };
}
