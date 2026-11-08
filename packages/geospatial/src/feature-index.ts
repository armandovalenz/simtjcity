// Feature_Index shape and grid helpers (Requirement 7, design "Network revision artifact shapes").
//
// Feature_Index shape comes from @simtj/contracts (X-06); this module only adds grid helpers.

import type { FeatureIndex } from '@simtj/contracts';

export type { FeatureIndex };
export type FeatureIndexGrid = FeatureIndex['grid'];
export type FeatureIndexEdge = FeatureIndex['edges'][number];
export type FeatureIndexJunction = FeatureIndex['junctions'][number];
export type FeatureIndexCell = FeatureIndex['cells'][number];

export interface CellRange {
  readonly colMin: number;
  readonly colMax: number;
  readonly rowMin: number;
  readonly rowMax: number;
}

/**
 * Inclusive column and row ranges of the grid cells that intersect `bbox`
 * ([minLon, minLat, maxLon, maxLat]), clamped to the grid. Returns `null` when the bbox
 * does not overlap the grid at all or an input is non-finite.
 */
export function cellRange(
  grid: Pick<
    FeatureIndexGrid,
    'originLon' | 'originLat' | 'cellLonDeg' | 'cellLatDeg' | 'cols' | 'rows'
  >,
  bbox: readonly [number, number, number, number],
): CellRange | null {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  if (![minLon, minLat, maxLon, maxLat].every(Number.isFinite)) return null;
  if (grid.cols <= 0 || grid.rows <= 0 || !(grid.cellLonDeg > 0) || !(grid.cellLatDeg > 0)) {
    return null;
  }
  const colLow = Math.floor((minLon - grid.originLon) / grid.cellLonDeg);
  const colHigh = Math.floor((maxLon - grid.originLon) / grid.cellLonDeg);
  const rowLow = Math.floor((minLat - grid.originLat) / grid.cellLatDeg);
  const rowHigh = Math.floor((maxLat - grid.originLat) / grid.cellLatDeg);
  if (colHigh < 0 || rowHigh < 0 || colLow > grid.cols - 1 || rowLow > grid.rows - 1) return null;
  return {
    colMin: Math.max(0, colLow),
    colMax: Math.min(grid.cols - 1, colHigh),
    rowMin: Math.max(0, rowLow),
    rowMax: Math.min(grid.rows - 1, rowHigh),
  };
}
