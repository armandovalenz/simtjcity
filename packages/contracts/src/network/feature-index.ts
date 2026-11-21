// FeatureIndex (geospatial-persistence gap X-06, DC-25): the
// `feature-index.json` document, a precomputed grid over the edges and junctions
// of one network revision, so a point lookup does not scan the network and there
// is no PostGIS to fall back on (geospatial rules, "Tooling").
//
// - `grid` places a regular lon/lat grid; `cellSizeMeters` is fixed at 50, the
//   largest lookup tolerance (a hypothesis, measured in requirement 21.2).
// - `edges` and `junctions` list every feature once. Edge `bbox` is
//   `[minLon, minLat, maxLon, maxLat]`; `coordinates` is the WGS84
//   `[longitude, latitude]` polyline, at least 2 positions.
// - `cells` is sparse and written sorted by row, then column. A cell lists
//   indexes into `edges` and `junctions`.
//
// Not enforced by the contract, because the Python mirror would need the same
// check to keep parity: bbox ordering, cell index ranges and cell order. The
// reader (`lookupFeature` in `@simtj/geospatial`) treats an out-of-range index
// as an invalid index.

import { z } from 'zod';
import {
  boundedArray,
  boundedInt,
  boundedNumber,
  boundedPositiveNumber,
} from '../primitives/bounded.js';
import { PositionSchema } from '../primitives/geo.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { schemaVersionField } from '../primitives/schema-version.js';

/** The one cell size of the MVP, in meters. */
export const FEATURE_INDEX_CELL_SIZE_METERS = 50 as const;

/** `[minLon, minLat, maxLon, maxLat]`, each within the WGS84 range. */
const IndexBboxSchema = z.tuple([
  boundedNumber('MIN_LONGITUDE', 'MAX_LONGITUDE'),
  boundedNumber('MIN_LATITUDE', 'MAX_LATITUDE'),
  boundedNumber('MIN_LONGITUDE', 'MAX_LONGITUDE'),
  boundedNumber('MIN_LATITUDE', 'MAX_LATITUDE'),
]);

const GridSchema = z.strictObject({
  originLon: boundedNumber('MIN_LONGITUDE', 'MAX_LONGITUDE'),
  originLat: boundedNumber('MIN_LATITUDE', 'MAX_LATITUDE'),
  cellLonDeg: boundedPositiveNumber('MAX_LONGITUDE'),
  cellLatDeg: boundedPositiveNumber('MAX_LATITUDE'),
  cols: boundedInt(1, 'MAX_GRID_AXIS_CELLS'),
  rows: boundedInt(1, 'MAX_GRID_AXIS_CELLS'),
  cellSizeMeters: z.literal(FEATURE_INDEX_CELL_SIZE_METERS),
});

const IndexEdgeSchema = z.strictObject({
  edgeId: SumoIdSchema,
  allowsVehicles: z.boolean(),
  bbox: IndexBboxSchema,
  coordinates: boundedArray(PositionSchema, 'MAX_POLYLINE_POSITIONS', 2),
});

const IndexJunctionSchema = z.strictObject({
  junctionId: SumoIdSchema,
  position: PositionSchema,
});

const IndexCellSchema = z.strictObject({
  col: boundedInt(0, 'MAX_GRID_AXIS_CELLS'),
  row: boundedInt(0, 'MAX_GRID_AXIS_CELLS'),
  /** Indexes into `edges`. */
  edges: boundedArray(boundedInt(0, 'MAX_INDEX_EDGES'), 'MAX_FEATURES_PER_CELL'),
  /** Indexes into `junctions`. */
  junctions: boundedArray(boundedInt(0, 'MAX_INDEX_JUNCTIONS'), 'MAX_FEATURES_PER_CELL'),
});

export const FeatureIndexSchema = z.strictObject({
  schemaVersion: schemaVersionField('FeatureIndex'),
  networkRevisionId: ID_SCHEMAS.net,
  bboxWgs84: IndexBboxSchema,
  grid: GridSchema,
  edges: boundedArray(IndexEdgeSchema, 'MAX_INDEX_EDGES'),
  junctions: boundedArray(IndexJunctionSchema, 'MAX_INDEX_JUNCTIONS'),
  cells: boundedArray(IndexCellSchema, 'MAX_FEATURE_INDEX_CELLS'),
});

export type FeatureIndex = z.infer<typeof FeatureIndexSchema>;
