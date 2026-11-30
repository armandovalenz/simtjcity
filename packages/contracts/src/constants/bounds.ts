// Contract_Constants: the only source of numeric bounds (Requirement 20, design
// "Contract_Constants"). Values marked † in the design are starting values under
// A-09 and A-19. Loosening a bound is a MINOR change, tightening it is MAJOR.
//
// Derived constants are computed from their source constants so the two can
// never drift apart.

import { VEHICLE_CLASSES } from '../demand/vehicle-class.js';
import {
  MAX_SIGNAL_CHANGES_PER_CHUNK,
  MAX_SIGNAL_CHUNK_BYTES,
  MAX_SIGNAL_STATE_KEYS,
  MAX_SIGNALS_PER_CHUNK,
} from './signals.js';

// --- Requirement-fixed bounds (20.1, 20.6, 20.7, 20.8, 24.3) ---------------

export const MAX_OPERATIONS_PER_PATCH_SET = 200;
export const MAX_NAME_LENGTH = 120;
export const MAX_MESSAGE_LENGTH = 500;
export const MAX_RATIONALE_LENGTH = 2_000;
export const MAX_NARRATIVE_LENGTH = 8_000;
export const MAX_ASSUMPTIONS = 10;
export const MAX_FIELD_ERRORS = 50;
export const MAX_STOPS_PER_ROUTE = 100;
export const MAX_CANDIDATES_PER_PROPOSAL = 5;
export const MAX_COMPARISON_RUNS = 4;
export const MAX_FINDINGS = 50;
export const MAX_POLYGON_VERTICES = 1_000;
export const MAX_SUMO_ID_LENGTH = 128;
// DC-45: the AWS IoT Core hard limit is 131,072 bytes (128 KB) per message. A
// telemetry part is sized to ~120 KB worst case, so one sample is split into
// parts instead of capped. Arithmetic is in DECISIONS.md DC-45.
export const MAX_TELEMETRY_VEHICLES_PER_PART = 260; // DC-45 †
export const MAX_TELEMETRY_PARTS = 80; // DC-45 †
export const MAX_MQTT_PAYLOAD_BYTES = 131_072; // DC-45 (was 65,536, DC-3)
export const MAX_FRAMES_PER_TRAJECTORY_CHUNK = 200_000; // †
export const MAX_TRAJECTORY_KEYS = 9_999;
export const MAX_TRAJECTORY_CHUNK_INDEX = 9_999;
export const MAX_METADATA_ITEM_BYTES = 32_768;
// The data-label list of a ResultManifest / ComparisonResult holds the two
// DataLabel values and no duplicate (10.10, RF-08), so it caps at 2. Named so the
// `maxItems: 2` on `labels` carries an `x-simtj-bound` (20.2).
export const MAX_DATA_LABELS = 2;

export const MAX_ZONES = 40;
export const MAX_EDGES_PER_ZONE = 2_000; // †
export const MAX_TRAFFIC_INPUTS = 200; // †
export const MAX_OD_CELLS = MAX_ZONES * MAX_ZONES * VEHICLE_CLASSES.length; // 12,800
export const MAX_VEHICLES_PER_HOUR_PER_CELL = 10_000; // †
export const MAX_TIME_SLICES = 96; // †
export const MAX_UNROUTABLE_TRIP_IDS = 1_000; // †
// A `sliceShares` entry is a share in the unit interval [0, 1] (24.19). Named so
// the `maximum: 1` on the share field carries an `x-simtj-bound`, as 20.2
// requires of every maximum; it is a value ceiling, like MAX_LONGITUDE, not a
// size limit. Design-added (20.3), tracked under A-19.
export const MAX_SLICE_SHARE = 1;

export const MAX_EMAIL_LENGTH = 254;
export const MAX_EMAIL_LOCAL_PART_LENGTH = 64;
export const MAX_SEED = 2_147_483_647;
export const MIN_SIGNAL_PHASE_SECONDS = 1;
export const MAX_SIGNAL_PHASE_SECONDS = 300;
export const MAX_HEADWAY_MINUTES = 120;
export const MIN_RUN_DURATION_SECONDS = 60;
export const MAX_RUN_DURATION_SECONDS = 7_200;

// Bound no schema field: the 2d-editor patch set validator applies them to the
// sum of effective phase durations of a junction (20.6).
export const MIN_SIGNAL_CYCLE_SECONDS = 30;
export const MAX_SIGNAL_CYCLE_SECONDS = 300;

export const MAX_DISCLOSURES = 2 * MAX_COMPARISON_RUNS; // 8 (20.7)
export const MAX_COMPARISON_LIMITATIONS = 1;
export const MAX_PLANNING_NOTE_LENGTH = 500;
export const MAX_MEMBERS_PAGE = 100;
export const MAX_EVALUATION_REPORTS_PAGE = 50; // 20.8
// ai-evaluation-agent X-02 and ai-planning-agent additions (DC-33).
export const MAX_REPORT_TEXT_LENGTH = 1_000; // a caveat, a comparability note, the recommendation
export const MAX_CAVEATS = 10;
export const MAX_AI_VERSION_STRING_LENGTH = 128; // modelId, promptVersion, toolSetVersion
export const MAX_INSUFFICIENT_RUNS = 1 + MAX_COMPARISON_RUNS * 6; // 25
export const MAX_AI_ATTEMPTS = 10;
export const MAX_AI_TOKENS = 10_000_000;
export const MAX_AGENT_LATENCY_MS = 3_600_000; // one hour
export const MAX_RISKS = 10; // planning candidate risks
// scenario-comparison CR-05 / DC-31: the comparison list page and the longest
// scenario-version lineage walk of the comparison service.
export const MAX_COMPARISON_LIST_PAGE = 50;
export const MAX_LINEAGE_DEPTH = 50;
// AI Helper chat (DC-49): the chat extension of the planning product agent. All †.
export const MAX_HELPER_MESSAGE_LENGTH = 2_000;
export const MIN_HELPER_SESSION_ID_LENGTH = 16;
export const MAX_HELPER_SESSION_ID_LENGTH = 128;
// Selected edges, junctions and transit routes of the chat context, the routes of one
// highlight action and the records one clear request names.
export const MAX_HELPER_ID_LIST = 50;
export const MAX_HELPER_CITATIONS = 20;
export const MAX_HELPER_PLAYBACK_LAYERS = 5;
// The playback speed multiplier range of `PLAYBACK_SPEEDS` in `@simtj/playback` (0.25 to 16).
export const MIN_HELPER_PLAYBACK_RATE = 0.25;
export const MAX_HELPER_PLAYBACK_RATE = 16;
export const MAX_HELPER_UI_ACTIONS = 5;
export const MAX_HELPER_MEMORY_TEXT_LENGTH = 1_000;
export const MAX_HELPER_MEMORY_ID_LENGTH = 128;
export const MAX_HELPER_MEMORY_PAGE = 50;
// AI Helper map focus (DC-53): the camera the user is looking through. Zoom runs 0 to 24,
// bearing 0 to 360 degrees, pitch 0 to 85 degrees, and the visible bounds span at most
// 0.2 degrees on each axis. All †.
export const MAX_HELPER_FOCUS_ZOOM = 24;
export const MAX_HELPER_FOCUS_BEARING = 360;
export const MAX_HELPER_FOCUS_PITCH = 85;
export const MAX_HELPER_FOCUS_SPAN_DEGREES = 0.2;
// AI Helper scenario edits (DC-55): the most operations one Helper proposal carries.
// At most MAX_OPERATIONS_PER_PATCH_SET. Also the most Computed_Change entries (one per
// operation).
export const MAX_HELPER_PROPOSAL_OPERATIONS = 20;
// Recommendations (spin-agent-delegation). A place a recommendation refers to carries a
// display name of at most 100 characters and at most 2 cross streets; a recommendation
// names at most 4 places and one durable record holds at most 4 recommendations of at most
// 600 characters each. Sized so a worst-case Recommendation record (3 bytes per
// non-ASCII character) stays under MAX_METADATA_ITEM_BYTES: DynamoDB holds it, with no S3
// overflow.
export const MAX_RECOMMENDATION_TARGET_NAME_LENGTH = 100;
export const MAX_RECOMMENDATION_CROSS_STREETS = 2;
export const MAX_RECOMMENDATION_TARGETS = 4;
export const MAX_RECOMMENDATION_TEXT_LENGTH = 600;
export const MAX_RECOMMENDATIONS_PER_RECORD = 4;
// scenario-comparison CR-04 / DC-31: the largest |deltaPercent| a delta carries. A
// larger (or non-finite) percentage is not representable and is declared with
// `deltaPercentReason: "OUT_OF_RANGE"` and `deltaPercent: null`, never clamped.
export const MAX_DELTA_PERCENT = 1e15;
// 3d-playback A-01 / X-02 (DC-31): an edge's occupancy is a percentage of time.
export const MAX_OCCUPANCY_PERCENT = 100;

// Not a bound: the TTL offset of RF-34 (20.8). 30 days.
export const PROJECT_DELETION_RECORD_RETENTION_SECONDS = 30 * 86_400; // 2,592,000

// --- Design-added bounds (20.3), all † --------------------------------------

export const MAX_ID_SUFFIX_LENGTH = 48;
export const MIN_IDEMPOTENCY_KEY_LENGTH = 16;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
export const MAX_S3_KEY_LENGTH = 1_024;
export const MAX_ARN_LENGTH = 2_048;
export const MAX_JSON_POINTER_LENGTH = 512;
export const MAX_TEXT_ITEM_LENGTH = 500;
export const MAX_LIMITATIONS = 10;
export const MAX_VERSION_STRING_LENGTH = 32;
export const MAX_PROJECTION_LENGTH = 256;
export const MAX_ARTIFACTS = 32;
export const MAX_POLYGON_RINGS = 16;
export const MAX_INDEX_EDGES = 50_000;
export const MAX_INDEX_JUNCTIONS = 50_000;
export const MAX_INDEX_SIGNALS = 5_000;
export const MAX_PHASES_PER_SIGNAL = 32;
export const MAX_INDEX_TRANSIT_STOPS = 5_000;
export const MAX_INDEX_TRANSIT_ROUTES = 1_000;
export const MAX_VEHICLES_PER_TRAJECTORY_CHUNK = 20_000;
export const MAX_SIM_TIME_SECONDS = 86_400;
export const MAX_SPEED_MPS = 100;
// Heading in degrees is in [0, 360): the exclusive ceiling of a compass bearing
// (11.7, 12.2). Named so the `exclusiveMaximum: 360` on `headingDeg` carries an
// `x-simtj-bound`, as 20.2 requires of every maximum; it is a value ceiling like
// MAX_LONGITUDE, not a size limit.
export const MAX_HEADING_DEGREES = 360;
export const MAX_SAMPLE_INTERVAL_SECONDS = 60;
export const MAX_EVENT_SEQUENCE = Number.MAX_SAFE_INTEGER; // 9,007,199,254,740,991
// A run progress percentage is in [0, 100] (11.3). Named so the `maximum: 100`
// on `progressPercent` carries an `x-simtj-bound` (20.2); a value ceiling, not a
// size limit.
export const MAX_PROGRESS_PERCENT = 100;
export const MAX_TRIP_COUNT = 10_000_000;
export const MAX_ARTIFACT_BYTES = 5_497_558_138_880; // 5 TiB, S3 object limit
export const MAX_METRIC_VALUE = 1e12;
export const MAX_GATEWAY_TOLERANCE_METERS = 100;
// StudyArea.failure bounds (DC-26). Sized so the worst-case StudyArea serializes to
// less than MAX_METADATA_ITEM_BYTES: 5 reasons x (100-char reason + 16 SUMO ids of
// 128 chars + count) is about 24 KB, leaving room for the other fields.
export const MAX_FAILURE_REASONS = 5;
export const MAX_REASON_IDS = 16;
export const MAX_FAILURE_REASON_LENGTH = 100;
export const MAX_CODE_LENGTH = 64;
export const MAX_BUFFER_METERS = 5_000;
// simulation-lifecycle gaps X-01, A-03, A-13 (DC-30). All †.
// Ceiling of a run's wall-clock figures (stage timings, queue and wall-clock seconds,
// `maxRuntimeSeconds`): one day, matching MAX_SIM_TIME_SECONDS.
export const MAX_RUN_RUNTIME_SECONDS = 86_400;
// Highest exit code of the Sumo_Runner that carries a failure report (2 to 6).
export const MAX_RUNNER_EXIT_CODE = 6;
// `RunResultsView.urls`: the metrics file, every trajectory chunk, every signal-state chunk and
// the edge metrics file (DC-32, DC-44).
export const MAX_RESULT_URLS = MAX_TRAJECTORY_KEYS + MAX_SIGNAL_STATE_KEYS + 2; // 10,101
// `ResultManifest.artifactChecksums`: one entry per listed artifact, so it equals the URL ceiling (DC-44).
export const MAX_ARTIFACT_CHECKSUMS = MAX_RESULT_URLS;

// geospatial-persistence gaps X-03, X-04 and X-06 (DC-25). All †.
// Request body ceiling, enforced before JSON.parse (16.3, X-04). 2 MiB; the
// max-size builders in `request-body-size.test.ts` record what fits.
export const MAX_REQUEST_BODY_BYTES = 2_097_152;
// Ceiling of the configurable study area cap in km² (X-03, FixtureBoundaryResponse).
export const MAX_STUDY_AREA_KM2 = 10;
export const MAX_PRESIGNED_URL_LENGTH = 4_096;
// Page size ceiling of every list route; a route may allow less (X-03).
export const MAX_PAGE_LIMIT = 100;
// ConversionSettings (X-06).
export const MAX_NETCONVERT_OPTIONS = 2 * MAX_ARTIFACTS; // 64
export const MAX_TRANSIT_ROUTE_TYPES = 1;
export const MAX_EDGE_SHARE = 1;
// Network quality gates and metrics (DC-42). Gate thresholds and measured values of a real network
// stay far below these (dev network: 1 component, extent ratio 1.06, 1,590 lanes).
export const MAX_QUALITY_COMPONENTS = 1_000;
export const MAX_QUALITY_RATIO = 1_000;
export const MAX_ROAD_GAP_METERS = 1_000;
export const MAX_NETWORK_LENGTH_KM = 100_000;
// Id_Mapping and Feature_Index (X-06).
export const MAX_OSM_IDS_PER_FEATURE = 1_000;
export const MAX_POLYLINE_POSITIONS = 1_000;
export const MAX_GRID_AXIS_CELLS = 2_000;
export const MAX_FEATURE_INDEX_CELLS = 100_000;
export const MAX_FEATURES_PER_CELL = 1_000;
// Sidewalks_Document (sidewalk-geometry proposal, DC-46). The roads artifact caps at
// MAX_INDEX_EDGES + MAX_INDEX_JUNCTIONS + MAX_INDEX_TRANSIT_STOPS (105,000, owned by
// `packages/geospatial`). Sidewalk lines are at most one per side of each edge, and
// crossings sit on junction-adjacent OSM nodes, so the cap is two sides per edge plus
// one feature per junction: 150,000.
export const MAX_SIDEWALK_FEATURES = 2 * MAX_INDEX_EDGES + MAX_INDEX_JUNCTIONS;
// `sw:` (3) + a SUMO edge id (<= MAX_SUMO_ID_LENGTH) + `:L` or `:R` (2).
export const MAX_SIDEWALK_FEATURE_ID_LENGTH = 3 + MAX_SUMO_ID_LENGTH + 2; // 133
// Assumed lateral offset of a derived sidewalk from its host edge centerline. An assumption
// ceiling, not a surveyed value: the deriver (geo-agent) records the real offsets it uses.
export const MAX_SIDEWALK_OFFSET_METERS = 50;
// `highway=*` and `crossing=*` OSM values: lowercase letters and underscores.
export const MAX_OSM_TAG_VALUE_LENGTH = 64;

// NetworkGeometry (contracts-network-geometry, DC-41). All †. Sized from the real dev network
// (net-01m7png2vjecj53f7n9jnfjv2m, measured 2026-11: 1,590 normal lanes, 3,118 connections,
// 526 junctions, 2.0 MB of compact JSON) with an order of magnitude of headroom.
export const MAX_NETWORK_GEOMETRY_LANES = 20_000;
export const MAX_NETWORK_GEOMETRY_CONNECTIONS = 40_000;
export const MAX_NETWORK_GEOMETRY_JUNCTIONS = 10_000;
// Reader and producer ceiling for the one `network-geometry.json` artifact (32 MiB, about 16x
// the measured 2.0 MB). Not enforceable by a schema; readers check it before JSON.parse.
export const MAX_NETWORK_GEOMETRY_BYTES = 33_554_432;
export const MAX_LANES_PER_EDGE = 32;
export const MAX_LANE_WIDTH_METERS = 100;
export const MAX_LANE_LENGTH_METERS = 100_000;
// Number of members of the closed SUMO vClass subset (33); a test pins it to the list.
export const MAX_SUMO_VCLASSES = 33;
export const MAX_TLS_LINK_INDEX = 1_023;
// Links of one traffic light: link indices run 0..MAX_TLS_LINK_INDEX, so the count is one more (DC-44).
export const MAX_TLS_LINK_COUNT = MAX_TLS_LINK_INDEX + 1;
// Transit stop catalog (DC-48). One stop every MIN..MAX_STOP_SPACING_METERS along each original
// catalog route line; the catalog has 85 routes today. The stop count cap leaves headroom for
// 1,000 routes at the widest-used spacing (a 20 km line at 500 m is 40 stops).
export const MIN_STOP_SPACING_METERS = 100;
export const MAX_STOP_SPACING_METERS = 2_000;
export const MAX_STOP_CATALOG_ROUTES = 1_000;
export const MAX_STOP_CATALOG_STOPS = 20_000;
// `cstop-` (6) + a catalog route id (<= 64) + `-` (1) + a sequence (<= 6 digits).
export const MAX_STOP_CATALOG_STOP_ID_LENGTH = 6 + 64 + 1 + 6; // 77
export const MAX_CATALOG_ROUTE_ID_LENGTH = 64;
// Longest drawn catalog route line: 200 km, far beyond any urban route.
export const MAX_CATALOG_LINE_METERS = 200_000;
// WGS84 axis ranges of a GeoJSON position (2.1, 2.2). Named so that the
// position schema carries no inline numeric bound (20.2).
export const MIN_LONGITUDE = -180;
export const MAX_LONGITUDE = 180;
export const MIN_LATITUDE = -90;
export const MAX_LATITUDE = 90;

/** Number of D-02 comparison metrics (product.md D-02). */
const D02_METRIC_COUNT = 5;
export const MAX_DELTAS = MAX_COMPARISON_RUNS * D02_METRIC_COUNT; // 20
export const MAX_MISMATCHES = MAX_COMPARISON_RUNS * D02_METRIC_COUNT; // 20
export const MAX_COMPARISON_PARTICIPANTS = MAX_COMPARISON_RUNS + 1; // 5 (DC-16)
export const MAX_CURSOR_LENGTH = 2_048; // DC-16, 23.32
export const MAX_DELETED_COUNT = Number.MAX_SAFE_INTEGER; // 26.4

/** Epoch seconds of 9999-12-31T23:59:59Z, the largest UtcTimestamp. */
const MAX_UTC_TIMESTAMP_EPOCH_SECONDS = Date.UTC(9999, 11, 31, 23, 59, 59) / 1_000; // 253,402,300,799
export const MAX_EPOCH_SECONDS =
  MAX_UTC_TIMESTAMP_EPOCH_SECONDS + PROJECT_DELETION_RECORD_RETENTION_SECONDS; // 253,404,892,799

export const DELTA_RELATIVE_TOLERANCE = 1e-9; // RF-06
export const SLICE_SHARE_SUM_TOLERANCE = 0.0001; // 24.50

/**
 * Every Contract_Constant by name. The bounded* helpers take a key of this
 * object, and the Python constants generator emits each entry as a module-level
 * name in this declaration order.
 */
export const BOUNDS = Object.freeze({
  MAX_OPERATIONS_PER_PATCH_SET,
  MAX_NAME_LENGTH,
  MAX_MESSAGE_LENGTH,
  MAX_RATIONALE_LENGTH,
  MAX_NARRATIVE_LENGTH,
  MAX_ASSUMPTIONS,
  MAX_FIELD_ERRORS,
  MAX_STOPS_PER_ROUTE,
  MAX_CANDIDATES_PER_PROPOSAL,
  MAX_COMPARISON_RUNS,
  MAX_FINDINGS,
  MAX_POLYGON_VERTICES,
  MAX_SUMO_ID_LENGTH,
  MAX_TELEMETRY_VEHICLES_PER_PART,
  MAX_TELEMETRY_PARTS,
  MAX_MQTT_PAYLOAD_BYTES,
  MAX_FRAMES_PER_TRAJECTORY_CHUNK,
  MAX_TRAJECTORY_KEYS,
  MAX_TRAJECTORY_CHUNK_INDEX,
  MAX_METADATA_ITEM_BYTES,
  MAX_DATA_LABELS,
  MAX_ZONES,
  MAX_EDGES_PER_ZONE,
  MAX_TRAFFIC_INPUTS,
  MAX_OD_CELLS,
  MAX_VEHICLES_PER_HOUR_PER_CELL,
  MAX_TIME_SLICES,
  MAX_UNROUTABLE_TRIP_IDS,
  MAX_SLICE_SHARE,
  MAX_EMAIL_LENGTH,
  MAX_EMAIL_LOCAL_PART_LENGTH,
  MAX_SEED,
  MIN_SIGNAL_PHASE_SECONDS,
  MAX_SIGNAL_PHASE_SECONDS,
  MAX_HEADWAY_MINUTES,
  MIN_RUN_DURATION_SECONDS,
  MAX_RUN_DURATION_SECONDS,
  MIN_SIGNAL_CYCLE_SECONDS,
  MAX_SIGNAL_CYCLE_SECONDS,
  MAX_DISCLOSURES,
  MAX_COMPARISON_LIMITATIONS,
  MAX_PLANNING_NOTE_LENGTH,
  MAX_MEMBERS_PAGE,
  MAX_EVALUATION_REPORTS_PAGE,
  MAX_REPORT_TEXT_LENGTH,
  MAX_CAVEATS,
  MAX_AI_VERSION_STRING_LENGTH,
  MAX_INSUFFICIENT_RUNS,
  MAX_AI_ATTEMPTS,
  MAX_AI_TOKENS,
  MAX_AGENT_LATENCY_MS,
  MAX_RISKS,
  MAX_COMPARISON_LIST_PAGE,
  MAX_LINEAGE_DEPTH,
  MAX_HELPER_MESSAGE_LENGTH,
  MIN_HELPER_SESSION_ID_LENGTH,
  MAX_HELPER_SESSION_ID_LENGTH,
  MAX_HELPER_ID_LIST,
  MAX_HELPER_CITATIONS,
  MAX_HELPER_PLAYBACK_LAYERS,
  MIN_HELPER_PLAYBACK_RATE,
  MAX_HELPER_PLAYBACK_RATE,
  MAX_HELPER_UI_ACTIONS,
  MAX_HELPER_MEMORY_TEXT_LENGTH,
  MAX_HELPER_MEMORY_ID_LENGTH,
  MAX_HELPER_MEMORY_PAGE,
  MAX_HELPER_FOCUS_ZOOM,
  MAX_HELPER_FOCUS_BEARING,
  MAX_HELPER_FOCUS_PITCH,
  MAX_HELPER_FOCUS_SPAN_DEGREES,
  MAX_HELPER_PROPOSAL_OPERATIONS,
  MAX_RECOMMENDATION_TARGET_NAME_LENGTH,
  MAX_RECOMMENDATION_CROSS_STREETS,
  MAX_RECOMMENDATION_TARGETS,
  MAX_RECOMMENDATION_TEXT_LENGTH,
  MAX_RECOMMENDATIONS_PER_RECORD,
  MAX_DELTA_PERCENT,
  MAX_OCCUPANCY_PERCENT,
  PROJECT_DELETION_RECORD_RETENTION_SECONDS,
  MAX_ID_SUFFIX_LENGTH,
  MIN_IDEMPOTENCY_KEY_LENGTH,
  MAX_IDEMPOTENCY_KEY_LENGTH,
  MAX_S3_KEY_LENGTH,
  MAX_ARN_LENGTH,
  MAX_JSON_POINTER_LENGTH,
  MAX_TEXT_ITEM_LENGTH,
  MAX_LIMITATIONS,
  MAX_VERSION_STRING_LENGTH,
  MAX_PROJECTION_LENGTH,
  MAX_ARTIFACTS,
  MAX_POLYGON_RINGS,
  MAX_INDEX_EDGES,
  MAX_INDEX_JUNCTIONS,
  MAX_INDEX_SIGNALS,
  MAX_PHASES_PER_SIGNAL,
  MAX_INDEX_TRANSIT_STOPS,
  MAX_INDEX_TRANSIT_ROUTES,
  MAX_VEHICLES_PER_TRAJECTORY_CHUNK,
  MAX_SIM_TIME_SECONDS,
  MAX_SPEED_MPS,
  MAX_HEADING_DEGREES,
  MAX_SAMPLE_INTERVAL_SECONDS,
  MAX_EVENT_SEQUENCE,
  MAX_PROGRESS_PERCENT,
  MAX_TRIP_COUNT,
  MAX_ARTIFACT_BYTES,
  MAX_METRIC_VALUE,
  MAX_GATEWAY_TOLERANCE_METERS,
  MAX_FAILURE_REASONS,
  MAX_REASON_IDS,
  MAX_FAILURE_REASON_LENGTH,
  MAX_CODE_LENGTH,
  MAX_BUFFER_METERS,
  MAX_RUN_RUNTIME_SECONDS,
  MAX_RUNNER_EXIT_CODE,
  MAX_RESULT_URLS,
  MAX_ARTIFACT_CHECKSUMS,
  MAX_REQUEST_BODY_BYTES,
  MAX_STUDY_AREA_KM2,
  MAX_PRESIGNED_URL_LENGTH,
  MAX_PAGE_LIMIT,
  MAX_NETCONVERT_OPTIONS,
  MAX_TRANSIT_ROUTE_TYPES,
  MAX_EDGE_SHARE,
  MAX_QUALITY_COMPONENTS,
  MAX_QUALITY_RATIO,
  MAX_ROAD_GAP_METERS,
  MAX_NETWORK_LENGTH_KM,
  MAX_OSM_IDS_PER_FEATURE,
  MAX_POLYLINE_POSITIONS,
  MAX_GRID_AXIS_CELLS,
  MAX_FEATURE_INDEX_CELLS,
  MAX_FEATURES_PER_CELL,
  MAX_SIDEWALK_FEATURES,
  MAX_SIDEWALK_FEATURE_ID_LENGTH,
  MAX_SIDEWALK_OFFSET_METERS,
  MAX_OSM_TAG_VALUE_LENGTH,
  MAX_NETWORK_GEOMETRY_LANES,
  MAX_NETWORK_GEOMETRY_CONNECTIONS,
  MAX_NETWORK_GEOMETRY_JUNCTIONS,
  MAX_NETWORK_GEOMETRY_BYTES,
  MAX_LANES_PER_EDGE,
  MAX_LANE_WIDTH_METERS,
  MAX_LANE_LENGTH_METERS,
  MAX_SUMO_VCLASSES,
  MAX_TLS_LINK_INDEX,
  MAX_TLS_LINK_COUNT,
  MIN_STOP_SPACING_METERS,
  MAX_STOP_SPACING_METERS,
  MAX_STOP_CATALOG_ROUTES,
  MAX_STOP_CATALOG_STOPS,
  MAX_STOP_CATALOG_STOP_ID_LENGTH,
  MAX_CATALOG_ROUTE_ID_LENGTH,
  MAX_CATALOG_LINE_METERS,
  MAX_SIGNAL_STATE_KEYS,
  MAX_SIGNALS_PER_CHUNK,
  MAX_SIGNAL_CHANGES_PER_CHUNK,
  MAX_SIGNAL_CHUNK_BYTES,
  MIN_LONGITUDE,
  MAX_LONGITUDE,
  MIN_LATITUDE,
  MAX_LATITUDE,
  MAX_DELTAS,
  MAX_MISMATCHES,
  MAX_COMPARISON_PARTICIPANTS,
  MAX_CURSOR_LENGTH,
  MAX_DELETED_COUNT,
  MAX_EPOCH_SECONDS,
  DELTA_RELATIVE_TOLERANCE,
  SLICE_SHARE_SUM_TOLERANCE,
} as const);

export type BoundName = keyof typeof BOUNDS;
