// NetworkGeometry (contracts-network-geometry, DC-41): the `network-geometry.json`
// document, a per-network-revision artifact that carries the network the way SUMO
// understands it, so the 2D editor can draw lanes, junction shapes and the turn
// movements inside junctions without re-deriving them from `roads.geojson` (one clipped
// LineString per edge, no lanes, no junctions, no internal lanes).
//
// Coordinates are WGS84 `[longitude, latitude]` and are written rounded to
// `NETWORK_GEOMETRY_COORDINATE_DECIMALS` (7) decimals. SUMO local x/y never appears.
// Ids are SUMO ids scoped to `networkRevisionId` and reuse `SumoIdSchema` (1 to
// `MAX_SUMO_ID_LENGTH` characters).
//
// - `lanes[]`: every lane of every normal edge. `laneId` is `<edgeId>_<index>`.
//   `allow` lists the canonical SUMO vClasses the lane permits, already resolved from
//   SUMO's `allow` / `disallow` attributes (never the deprecated aliases such as
//   `public_transport`, `cityrail` or `rail_slow`). An empty list is a closed lane.
// - `connections[]`: every turn movement, drawn along its internal lane (`viaLaneId`,
//   `:<junction>_...`), so the picture is continuous through a junction. `id` is
//   unique; producers use the via lane id. `tlsId` and `tlsLinkIndex` are both set
//   (a traffic-light controlled link) or both `null`.
// - `junctions[]`: every non-internal junction. `position` is always present.
//   `shape` is a closed Polygon, or `null` when SUMO gave a degenerate shape (fewer
//   than three distinct vertices, so no area): draw the `position` point instead.
//   The Point fallback is `position`, not a union type, so a reader has one shape
//   to handle. `signalized` is true exactly when `tlsId` is set.
// - `counts`, `bboxWgs84` and `generatedFrom` (the `sha256:` of `network.net.xml`)
//   describe the document.
//
// Refinements (each has a Python twin in `refinements.check_network_geometry`):
// - `lanes[].laneId`, `connections[].id` and `junctions[].junctionId` are unique
//   (`DUPLICATE` at the later occurrence).
// - a connection's `tlsId` and `tlsLinkIndex` are both null or both set
//   (`INVARIANT_VIOLATED` at `tlsId`).
// - `signalized` equals `tlsId !== null` (`INVARIANT_VIOLATED` at `signalized`).
//
// Not enforced by the contract, because every one needs a cross-array check the
// bound-fixture generator cannot grow one defect at a time (the FeatureIndex
// precedent, DC-25): `laneId === edgeId_index`, `counts` equal to the array lengths,
// connection lane references resolving to a lane or junction in this document, the
// 7-decimal rounding and `MAX_NETWORK_GEOMETRY_BYTES`. The producer guarantees them;
// a reader treats the arrays as authoritative and checks the byte ceiling before
// `JSON.parse`.
import { z } from 'zod';
import { boundedArray, boundedInt, boundedPositiveNumber } from '../primitives/bounded.js';
import { Sha256ChecksumSchema } from '../primitives/checksum.js';
import { BboxWgs84Schema, PolygonSchema, PositionSchema } from '../primitives/geo.js';
import { ID_SCHEMAS, SumoIdSchema } from '../primitives/ids.js';
import { addRefinementIssue } from '../primitives/refinement.js';
import { schemaVersionField } from '../primitives/schema-version.js';
import { SumoVersionSchema } from '../run/run.js';
/** Decimal places of every coordinate the producer writes (about 1 cm). */
export const NETWORK_GEOMETRY_COORDINATE_DECIMALS = 7 as const;
/**
 * The closed SUMO vClass subset a lane may allow: the canonical classes netconvert 1.28
 * writes in `allow` / `disallow`. The deprecated aliases (`public_emergency`,
 * `public_authority`, `public_army`, `public_transport`, `transport`, `lightrail`,
 * `cityrail`, `rail_slow`) are not members: sumolib's `getPermissions()` returns them, so
 * a producer must resolve `allow` itself.
 */
export const SUMO_VEHICLE_CLASSES = [
  'private',
  'emergency',
  'authority',
  'army',
  'vip',
  'passenger',
  'hov',
  'taxi',
  'bus',
  'coach',
  'delivery',
  'truck',
  'trailer',
  'tram',
  'rail_urban',
  'rail',
  'rail_electric',
  'rail_fast',
  'motorcycle',
  'moped',
  'bicycle',
  'pedestrian',
  'evehicle',
  'ship',
  'container',
  'cable_car',
  'subway',
  'aircraft',
  'wheelchair',
  'scooter',
  'drone',
  'custom1',
  'custom2',
] as const;
export type SumoVehicleClass = (typeof SUMO_VEHICLE_CLASSES)[number];
export const SumoVehicleClassSchema = z.enum(SUMO_VEHICLE_CLASSES);
/** SUMO junction types of a non-internal junction. `internal`, `district` and `unknown` are not members. */
export const NETWORK_JUNCTION_TYPES = [
  'priority',
  'traffic_light',
  'right_before_left',
  'unregulated',
  'priority_stop',
  'traffic_light_unregulated',
  'allway_stop',
  'rail_signal',
  'zipper',
  'traffic_light_right_on_red',
  'rail_crossing',
  'dead_end',
] as const;
export type NetworkJunctionType = (typeof NETWORK_JUNCTION_TYPES)[number];
export const NetworkJunctionTypeSchema = z.enum(NETWORK_JUNCTION_TYPES);
/** SUMO connection directions: straight, left, right, turn, partially left, partially right. */
export const CONNECTION_DIRECTIONS = ['s', 'l', 'r', 't', 'L', 'R'] as const;
export type ConnectionDirection = (typeof CONNECTION_DIRECTIONS)[number];
export const ConnectionDirectionSchema = z.enum(CONNECTION_DIRECTIONS);
/**
 * SUMO link states (`LinkState`): `M` major, `m` minor, `=` equal, `s` stop, `w` all-way
 * stop, `Z` zipper, `-` dead end, `O` off (no signal), `o` off (blinking) and the
 * traffic-light states `G`, `g`, `r`, `u`, `Y`, `y`.
 */
export const CONNECTION_STATES = [
  'M',
  'm',
  '=',
  's',
  'w',
  'Z',
  '-',
  'O',
  'o',
  'G',
  'g',
  'r',
  'u',
  'Y',
  'y',
] as const;
export type ConnectionState = (typeof CONNECTION_STATES)[number];
export const ConnectionStateSchema = z.enum(CONNECTION_STATES);
/** A GeoJSON LineString of 2 to `MAX_POLYLINE_POSITIONS` WGS84 positions. */
export const LineStringSchema = z.strictObject({
  type: z.literal('LineString'),
  coordinates: boundedArray(PositionSchema, 'MAX_POLYLINE_POSITIONS', 2),
});
export type LineString = z.infer<typeof LineStringSchema>;
const NetworkLaneSchema = z.strictObject({
  laneId: SumoIdSchema,
  edgeId: SumoIdSchema,
  index: boundedInt(0, 'MAX_LANES_PER_EDGE'),
  shape: LineStringSchema,
  widthMeters: boundedPositiveNumber('MAX_LANE_WIDTH_METERS'),
  speedMps: boundedPositiveNumber('MAX_SPEED_MPS'),
  allow: boundedArray(SumoVehicleClassSchema, 'MAX_SUMO_VCLASSES'),
  lengthMeters: boundedPositiveNumber('MAX_LANE_LENGTH_METERS'),
});
const NetworkConnectionSchema = z.strictObject({
  id: SumoIdSchema,
  fromLaneId: SumoIdSchema,
  toLaneId: SumoIdSchema,
  viaLaneId: SumoIdSchema,
  junctionId: SumoIdSchema,
  shape: LineStringSchema,
  direction: ConnectionDirectionSchema,
  state: ConnectionStateSchema,
  tlsLinkIndex: boundedInt(0, 'MAX_TLS_LINK_INDEX').nullable(),
  tlsId: SumoIdSchema.nullable(),
});
const NetworkJunctionSchema = z.strictObject({
  junctionId: SumoIdSchema,
  type: NetworkJunctionTypeSchema,
  position: PositionSchema,
  shape: PolygonSchema.nullable(),
  signalized: z.boolean(),
  tlsId: SumoIdSchema.nullable(),
});
const CountsSchema = z.strictObject({
  edges: boundedInt(0, 'MAX_INDEX_EDGES'),
  lanes: boundedInt(0, 'MAX_NETWORK_GEOMETRY_LANES'),
  connections: boundedInt(0, 'MAX_NETWORK_GEOMETRY_CONNECTIONS'),
  junctions: boundedInt(0, 'MAX_NETWORK_GEOMETRY_JUNCTIONS'),
});
function refineUnique(
  items: readonly Record<string, unknown>[],
  collection: string,
  field: string,
  ctx: z.RefinementCtx,
): void {
  const seen = new Set<unknown>();
  items.forEach((item, index) => {
    const id = item[field];
    if (seen.has(id)) {
      addRefinementIssue(
        ctx,
        [collection, index, field],
        { fieldCode: 'DUPLICATE' },
        'This ID duplicates an earlier item.',
      );
    } else {
      seen.add(id);
    }
  });
}
export const NetworkGeometrySchema = z
  .strictObject({
    schemaVersion: schemaVersionField('NetworkGeometry'),
    networkRevisionId: ID_SCHEMAS.net,
    sumoVersion: SumoVersionSchema,
    /** `sha256:` of the `network.net.xml` this document was derived from. */
    generatedFrom: Sha256ChecksumSchema,
    counts: CountsSchema,
    bboxWgs84: BboxWgs84Schema,
    lanes: boundedArray(NetworkLaneSchema, 'MAX_NETWORK_GEOMETRY_LANES'),
    connections: boundedArray(NetworkConnectionSchema, 'MAX_NETWORK_GEOMETRY_CONNECTIONS'),
    junctions: boundedArray(NetworkJunctionSchema, 'MAX_NETWORK_GEOMETRY_JUNCTIONS'),
  })
  .superRefine((value, ctx) => {
    refineUnique(value.lanes, 'lanes', 'laneId', ctx);
    refineUnique(value.connections, 'connections', 'id', ctx);
    refineUnique(value.junctions, 'junctions', 'junctionId', ctx);
    value.connections.forEach((connection, index) => {
      if ((connection.tlsId === null) !== (connection.tlsLinkIndex === null)) {
        addRefinementIssue(
          ctx,
          ['connections', index, 'tlsId'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A connection has both tlsId and tlsLinkIndex, or neither.',
        );
      }
    });
    value.junctions.forEach((junction, index) => {
      if (junction.signalized !== (junction.tlsId !== null)) {
        addRefinementIssue(
          ctx,
          ['junctions', index, 'signalized'],
          { fieldCode: 'INVARIANT_VIOLATED' },
          'A junction is signalized exactly when it has a tlsId.',
        );
      }
    });
  });
export type NetworkGeometry = z.infer<typeof NetworkGeometrySchema>;
