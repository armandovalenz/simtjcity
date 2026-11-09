// Terrain source registration (design D-13). `3d-playback` owns setTerrain and exaggeration.
import type { MlMap } from './maplibre';
import { withTileKey } from './tile-url';

export const TERRAIN_SOURCE_ID = 'simtj-terrain';

/** Adds the `raster-dem` source when `terrainSourceUrl` is present; returns its ID, else `null`. */
export function registerTerrainSource(
  map: MlMap,
  terrainSourceUrl: string | undefined,
  key: string,
): string | null {
  if (terrainSourceUrl === undefined) return null;
  if (map.getSource(TERRAIN_SOURCE_ID) === undefined) {
    map.addSource(TERRAIN_SOURCE_ID, {
      type: 'raster-dem',
      url: withTileKey(terrainSourceUrl, key),
      encoding: 'mapbox',
      tileSize: 512,
    });
  }
  return TERRAIN_SOURCE_ID;
}
