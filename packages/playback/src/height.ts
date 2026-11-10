// Height_Placement (Requirements 14.10 to 14.12, 14.20, 14.21). Pure functions on
// plain numbers: the terrain exaggeration is applied exactly once, here.

export type LngLat = readonly [longitude: number, latitude: number];
/** Terrain elevation in metres at a position, without exaggeration; `undefined` when unknown. */
export type ElevationSampler = (p: LngLat) => number | undefined;

/**
 * One entry per input position, in input order. Terrain off: every entry is `0`
 * and the sampler is not called (14.11). Terrain on: `sample × exaggeration`, or
 * `undefined` where the sampler has no value (14.20).
 */
export function placeHeights(
  sampler: ElevationSampler,
  exaggeration: number,
  terrainOn: boolean,
  positions: readonly LngLat[],
): (number | undefined)[] {
  if (!terrainOn) return positions.map(() => 0);
  return positions.map((p) => {
    const elevation = sampler(p);
    return elevation === undefined ? undefined : elevation * exaggeration;
  });
}

/**
 * Fills each `undefined` with the vehicle's last known height (or 0), records every
 * defined value in `last`, and leaves `last` unchanged for undefined entries (14.12).
 * Mutates `last`.
 */
export function resolveBaseHeights(
  placed: readonly (number | undefined)[],
  vehicleIds: readonly string[],
  last: Map<string, number>,
): Float64Array {
  const out = new Float64Array(placed.length);
  placed.forEach((height, i) => {
    const id = vehicleIds[i] as string;
    if (height === undefined) {
      out[i] = last.get(id) ?? 0;
    } else {
      out[i] = height;
      last.set(id, height);
    }
  });
  return out;
}
