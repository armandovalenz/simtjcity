// Placement (Requirement 3). WGS84 `[longitude, latitude]` to metres relative to one study-area
// origin on the flat Web Mercator map. Metres are origin metres: east = +x, north = +y, up = +z.
// Origin-relative values keep float32 precision where absolute Mercator values (about 0.27, 0.42)
// lose centimetres. There is no SUMO x/y code here: trajectory frames are already WGS84 (3.1).
import { MercatorCoordinate } from 'maplibre-gl';

export type LngLat = readonly [longitude: number, latitude: number];

export interface Placement {
  readonly origin: MercatorCoordinate;
  /** Mercator units per metre at the origin latitude. */
  readonly metersToMercator: number;
  /** Column-major 4x4: translate(origin) * scale(m, -m, m). Applied once per frame to the camera. */
  readonly originMatrix: readonly number[];
}

export function createPlacement(origin: LngLat): Placement {
  const mercator = MercatorCoordinate.fromLngLat([origin[0], origin[1]], 0);
  const m = mercator.meterInMercatorCoordinateUnits();
  return {
    origin: mercator,
    metersToMercator: m,
    // The Mercator y axis grows south, so the -m on y and the negation in `lngLatToLocal` cancel.
    originMatrix: [m, 0, 0, 0, 0, -m, 0, 0, 0, 0, m, 0, mercator.x, mercator.y, mercator.z, 1],
  };
}

/** Local `meterInMercatorCoordinateUnits()` over the origin's: a mesh keeps its true length (3.2). */
export function scaleAt(p: Placement, lngLat: LngLat): number {
  const local = MercatorCoordinate.fromLngLat([lngLat[0], lngLat[1]], 0);
  return local.meterInMercatorCoordinateUnits() / p.metersToMercator;
}

/**
 * Writes east, north, up (origin metres) into `out`. `heightM` is true metres above the ground and
 * is scaled like the footprint so a vehicle on terrain keeps its proportions.
 */
export function lngLatToLocal(
  p: Placement,
  lngLat: LngLat,
  heightM: number,
  out: Float64Array,
): void {
  const m = MercatorCoordinate.fromLngLat([lngLat[0], lngLat[1]], 0);
  out[0] = (m.x - p.origin.x) / p.metersToMercator;
  out[1] = -(m.y - p.origin.y) / p.metersToMercator;
  out[2] = heightM * (m.meterInMercatorCoordinateUnits() / p.metersToMercator);
}

/** Inverse of `lngLatToLocal` for height 0. */
export function localToLngLat(p: Placement, local: ArrayLike<number>): [number, number] {
  const x = p.origin.x + (local[0] as number) * p.metersToMercator;
  const y = p.origin.y - (local[1] as number) * p.metersToMercator;
  const { lng, lat } = new MercatorCoordinate(x, y, 0).toLngLat();
  return [lng, lat];
}

/** Heading is degrees clockwise from north; a mesh whose nose points +y turns by -heading (3.3). */
export function headingToRotationZ(headingDeg: number): number {
  return (-headingDeg * Math.PI) / 180;
}

/**
 * Front-bumper reference (3d-sumo-scene 11.3). A trajectory frame position is the front of the
 * vehicle (the SUMO FCD convention); the mesh is centred on its own origin, so its centre sits
 * `lengthMeters / 2` behind the position, along the heading (`-length / 2` forward). Moves
 * `local[0]` (east) and `local[1]` (north) in place; `lengthMeters` is in origin metres, so a
 * caller that scales the mesh by `scaleAt` passes the scaled length.
 */
export function offsetToFrontBumper(
  local: Float64Array,
  headingDeg: number,
  lengthMeters: number,
): void {
  const rad = (headingDeg * Math.PI) / 180;
  const back = lengthMeters / 2;
  local[0] = (local[0] as number) - Math.sin(rad) * back;
  local[1] = (local[1] as number) - Math.cos(rad) * back;
}
