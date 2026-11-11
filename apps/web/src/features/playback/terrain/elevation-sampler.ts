// Elevation_Sampler (PB-2, A-14, Requirements 14.9, 14.12). Returns terrain elevation in metres
// WITHOUT exaggeration, because Height_Placement applies the exaggeration exactly once.
//
// Verified against the pinned maplibre-gl 6.17.0 (apps/web/node_modules/maplibre-gl d.ts,
// `Map.queryTerrainElevation`): "the value returned here will be reflective of (multiplied by) that
// exaggeration value". The sampler therefore divides by the active exaggeration. Re-verify this
// comment when `maplibre-gl` is upgraded (risk R-01).
import type { ElevationSampler } from '@simtj/playback';
import { TERRAIN_SOURCE_ID } from '../../../shared';

export interface SamplerMap {
  getTerrain(): { source: string; exaggeration?: number } | null;
  queryTerrainElevation(lngLat: [number, number]): number | null;
  isSourceLoaded(id: string): boolean;
}

export function createElevationSampler(map: SamplerMap): ElevationSampler {
  return (p) => {
    const spec = map.getTerrain();
    if (spec === null) return undefined;
    const raw = map.queryTerrainElevation([p[0], p[1]]);
    if (raw === null) return undefined;
    // 0 is what MapLibre gives for want of DEM data. Zona Río lies above sea level (R-05), so a
    // real 0 m reading does not occur; while the DEM source is not loaded a 0 means "no value".
    if (raw === 0 && !map.isSourceLoaded(TERRAIN_SOURCE_ID)) return undefined;
    const exaggeration = spec.exaggeration ?? 1;
    return exaggeration === 0 ? undefined : raw / exaggeration;
  };
}
