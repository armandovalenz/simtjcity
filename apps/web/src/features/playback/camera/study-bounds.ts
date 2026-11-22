// Study_Area_Bounds (Requirement 21.3, PB-34). The feature reads no bounding box today, so the bounds
// are the extent of the roads collection; until the roads are loaded, the service region (the
// widest box that can hold any study area).
import { SERVICE_REGION_BBOX_WGS84, type BboxWgs84 } from '@simtj/contracts';
import type { RoadsIndex } from '../session/roads';

export function studyBoundsOf(roads: RoadsIndex | null): BboxWgs84 {
  let minLon = Infinity;
  let minLat = Infinity;
  let maxLon = -Infinity;
  let maxLat = -Infinity;
  for (const f of roads?.features ?? []) {
    const points = f.geometry.type === 'Point' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const [lon, lat] of points) {
      minLon = Math.min(minLon, lon);
      maxLon = Math.max(maxLon, lon);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
  }
  if (!(minLon < maxLon && minLat < maxLat)) {
    return [...SERVICE_REGION_BBOX_WGS84] as unknown as BboxWgs84;
  }
  return [minLon, minLat, maxLon, maxLat];
}
