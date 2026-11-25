export const PACKAGE_NAME = '@simtj/geospatial' as const;
export { GeoValidationError } from './errors.js';
export {
  distanceMeters,
  localFrame,
  pointToSegmentDistanceMeters,
  type LocalFrame,
  type LonLat,
} from './metric.js';
export { AREA_METHOD, geodesicAreaKm2 } from './area.js';
export {
  boxExtent,
  canonicalBox,
  canonicalBoxBytes,
  isAxisAlignedBox,
  isInsideBox,
  ringSelfIntersects,
  validateStudyAreaBox,
  type BoxCode,
  type BoxExtent,
} from './box.js';
export {
  cellRange,
  type CellRange,
  type FeatureIndex,
  type FeatureIndexCell,
  type FeatureIndexEdge,
  type FeatureIndexGrid,
  type FeatureIndexJunction,
} from './feature-index.js';
export {
  DEFAULT_TOLERANCE_METERS,
  MAX_TOLERANCE_METERS,
  MIN_TOLERANCE_METERS,
  lookupFeature,
  type LookupMatch,
  type LookupResult,
} from './spatial-lookup.js';
export {
  BASE_TRANSIT_ROUTE_ID_PATTERN,
  BaseTransitRouteSchema,
  EdgeFeatureSchema,
  JunctionFeatureSchema,
  ROADS_SCHEMA_VERSION_PATTERN,
  RoadsFeatureCollectionSchema,
  RoadsFeatureSchema,
  SignalPhaseSchema,
  StopFeatureSchema,
  type BaseTransitRoute,
  type RoadsFeature,
  type RoadsFeatureCollection,
  type SignalPhase,
} from './roads.js';
export {
  MAX_REPORTED_IDS,
  readSidewalks,
  type SidewalksCounts,
  type SidewalksFailureCode,
  type SidewalksReadContext,
  type SidewalksReadResult,
} from './sidewalks.js';
export {
  AREA_EPSILON_DEG2,
  clipToBox,
  pointInPolygon,
  polygonArea,
  segmentCrossings,
  type PointLocation,
  type Segment,
  type SegmentCrossing,
} from './zones/polygon-ops.js';
export { deriveZoneMemberEdges } from './zones/zone-edge-deriver.js';
export {
  DEFAULT_GATEWAY_TOLERANCE_METERS,
  validateZones,
  type ValidatedZone,
  type ZoneFailure,
  type ZoneFailureCode,
  type ZoneValidatorInput,
  type ZoneValidatorResult,
} from './zones/zone-validator.js';
export { gatewayCandidateEdges } from './zones/gateway-candidates.js';
export {
  BOX_SIDES,
  GATEWAY_GROUP_GAP_METERS,
  INTERNAL_ZONE_ID,
  INTERNAL_ZONE_NAME,
  buildDefaultZoneSet,
  type BoxSide,
  type DefaultZoneFeature,
  type DefaultZoneSet,
  type DefaultZoneSetInput,
} from './zones/default-zone-set.js';
export { writeTaz, type TazZone } from './zones/taz-writer.js';
export { parseTaz, type ParsedTazZone } from './zones/taz-parser.js';
export { createProjection, EPSG_32611_PROJ, type Projection } from './projection.js';
