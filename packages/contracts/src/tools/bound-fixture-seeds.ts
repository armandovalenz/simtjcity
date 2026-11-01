// Seed documents for the bound fixture generator (Requirement 20.5). Each seed
// is a valid document of its Contract. `tools/bound-fixtures.ts` takes the
// first seed field that carries a bound and pushes it one element, character or
// unit past the bound. Every registered Contract that uses a bound needs seeds
// that reach each of its bounded fields; generation fails otherwise.
//
// Contract families add their seeds here as they land. A seed reaches a field
// inside an array only when the array holds at least one item, and a field of
// an optional or nullable property only when the seed sets it.

import type { Growth } from './growth-rules.js';
import type { JsonValue } from './json-schema.js';

export interface BoundFixtureSeed {
  readonly document: JsonValue;
  /**
   * Builds item `index` when an array at `pointer` is grown past its bound.
   * Defaults to a copy of the last seed item; set it when the items must stay
   * distinct, so the bound is the only defect (for example unique IDs).
   */
  readonly arrayItem?: (pointer: string, index: number, template: JsonValue) => JsonValue;
  /**
   * Growth rule (`tools/growth-rules.ts`) per JSON Pointer of a bounded field.
   * When set, the fixture for that field is built by the rule, whether it is
   * committed as a document or as a recipe. A fixture over
   * `MAX_COMMITTED_FIXTURE_BYTES` without an entry uses `pad-ascii` for
   * strings and `repeat-last-item` for arrays (design DC-23). `arrayItem` is
   * not serializable, so a recipe never uses it: give a growth rule instead.
   */
  readonly growth?: Readonly<Record<string, Growth>>;
}

const CORRELATION_ID = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

/** A valid Cognito `sub` (lowercase UUID). */
const USER_SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
const ADDED_BY = '1c7f2d4f-7b5f-4e3c-8a2b-3d4e5f6a7b8c';
const ADDED_AT = '2026-01-02T03:04:05.000Z';
/** A member view whose nullable fields are present, so a seed reaches their bounds. */
const MEMBER_VIEW = {
  userSub: USER_SUB,
  email: 'member@example.com',
  displayName: 'Member One',
  role: 'simtj-player',
  addedBy: ADDED_BY,
  addedAt: ADDED_AT,
};

/**
 * A small Axis_Aligned_Box well inside SERVICE_REGION_BBOX_WGS84, with room to
 * spare on every side. The ring is closed and its extent equals the bbox below.
 * The box sits far enough from the service-region edges that growing a longitude
 * or latitude one unit past its bound (181 / 91) leaves it outside the region,
 * so the position bound is the only defect the generator can reach there.
 */
const STUDY_AREA_RING = [
  [-117.0, 32.4],
  [-116.9, 32.4],
  [-116.9, 32.5],
  [-117.0, 32.5],
  [-117.0, 32.4],
];
const STUDY_AREA_BBOX = [-117.0, 32.4, -116.9, 32.5];

/** A small closed Polygon ring for a Zone feature (RF-11); independent of the service region. */
const ZONE_RING = [
  [-117.02, 32.42],
  [-117.0, 32.42],
  [-117.0, 32.44],
  [-117.02, 32.44],
  [-117.02, 32.42],
];

/** A valid Zone feature (SURROUNDING, so `gatewayEdgeIds` is non-empty) for the Zone seed. */
const ZONE_SEED_DOCUMENT: JsonValue = {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [ZONE_RING] },
  properties: {
    zoneId: 'zone-otay',
    name: 'Otay',
    kind: 'SURROUNDING',
    gatewayEdgeIds: ['gw1', 'gw2'],
    sourceEdgeIds: ['gw1'],
    sinkEdgeIds: ['gw2'],
  },
};

/** The ZoneInput feature: a Zone feature without the two derived edge lists (24.6). */
const ZONE_INPUT_SEED_DOCUMENT: JsonValue = {
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [ZONE_RING] },
  properties: {
    zoneId: 'zone-otay',
    name: 'Otay',
    kind: 'SURROUNDING',
    gatewayEdgeIds: ['gw1', 'gw2'],
  },
};

/**
 * `arrayItem` for a Zone/ZoneInput seed: when `gatewayEdgeIds` is grown past
 * MAX_EDGES_PER_ZONE, each appended edge gets a distinct ID so RF-16 uniqueness
 * is not a second defect, and because the extra values are gateways the
 * source/sink subset relation (RF-16) still holds.
 */
function zoneEdgeArrayItem(pointer: string, index: number, template: JsonValue): JsonValue {
  if (pointer.endsWith('/gatewayEdgeIds')) return `gw${String(index)}`;
  return JSON.parse(JSON.stringify(template)) as JsonValue;
}

/**
 * `arrayItem` for the ZoneSet / CreateZoneSetRequest seeds: when the feature
 * list is grown past MAX_ZONES, each appended feature gets a distinct `zoneId`
 * and `name` so RF-17 uniqueness is not a second defect; when a feature's
 * `gatewayEdgeIds` is grown, delegate to the edge rule.
 */
function zoneSetArrayItem(pointer: string, index: number, template: JsonValue): JsonValue {
  if (pointer.endsWith('/gatewayEdgeIds')) return `gw${String(index)}`;
  if (pointer === '/features' || pointer === '/zones/features') {
    const feature = JSON.parse(JSON.stringify(template)) as Record<string, JsonValue>;
    const properties = { ...(feature['properties'] as Record<string, JsonValue>) };
    properties['zoneId'] = `zone-${String(index)}`;
    properties['name'] = `Zone ${String(index)}`;
    feature['properties'] = properties;
    return feature;
  }
  return JSON.parse(JSON.stringify(template)) as JsonValue;
}

/**
 * `arrayItem` for the demand-draft seeds (`CreateDemandBuildRequest`,
 * `DemandRequest`): a grown `trafficInputs` entry gets a distinct `edgeId` so
 * RF-20 is not a second defect, and a grown `odMatrix` cell gets a distinct
 * `originZoneId` so its OD_Key stays unique (RF-19). `sliceShares` grows with a
 * copy of the last share (any value in [0, 1] is fine).
 */
function demandDraftArrayItem(pointer: string, index: number, template: JsonValue): JsonValue {
  if (pointer === '/trafficInputs') {
    const base = template as Record<string, JsonValue>;
    const edgeId = typeof base['edgeId'] === 'string' ? base['edgeId'] : 'gw';
    return { ...base, edgeId: `${edgeId}${String(index)}` };
  }
  if (pointer === '/odMatrix') {
    const cell = JSON.parse(JSON.stringify(template)) as Record<string, JsonValue>;
    cell['originZoneId'] = `zone-${String(index)}`;
    return cell;
  }
  return JSON.parse(JSON.stringify(template)) as JsonValue;
}

export const BOUND_FIXTURE_SEEDS: Readonly<Record<string, readonly BoundFixtureSeed[]>> =
  Object.freeze({
    ErrorEnvelope: [
      {
        document: {
          code: 'VALIDATION_ERROR',
          message: 'The request failed validation.',
          correlationId: CORRELATION_ID,
          retryable: false,
          fieldErrors: [{ path: '/name', code: 'REQUIRED', message: 'This field is required.' }],
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so that padding the bound fixture by
    // repeating the last character keeps the reader pattern matching (the only
    // defect is TOO_LONG, not a format failure).
    ProjectMembership: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          userSub: USER_SUB,
          addedBy: ADDED_BY,
          addedAt: ADDED_AT,
        },
      },
    ],
    AllowlistUser: [
      {
        document: {
          userSub: USER_SUB,
          email: 'user@example.com',
          role: 'simtj-scenario-admin',
          enabled: true,
          createdAt: ADDED_AT,
          lastSignInAt: ADDED_AT,
        },
      },
    ],
    CreateAllowlistUserRequest: [
      {
        document: {
          email: 'user@example.com',
          role: 'simtj-scenario-runner',
        },
      },
    ],
    ProjectMemberView: [{ document: { ...MEMBER_VIEW } }],
    ProjectMemberListResponse: [
      {
        document: {
          items: [{ ...MEMBER_VIEW }],
          nextCursor: 'cursor-0',
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so padding the fixture keeps the
    // reader pattern matching; TOO_LONG is then the only defect.
    Project: [
      {
        document: {
          schemaVersion: '1.0.1',
          projectId: 'prj-001',
          createdBy: USER_SUB,
          name: 'Zona Rio study',
          createdAt: ADDED_AT,
          deleting: false,
        },
      },
    ],
    CreateProjectRequest: [
      {
        document: {
          name: 'Zona Rio study',
        },
      },
    ],
    // A FAILED study area, so `failure` is present and the generator reaches the
    // bounds inside it. The box is well inside the service region (see
    // STUDY_AREA_RING), so growing a coordinate past its bound is the only
    // defect at that position.
    StudyArea: [
      {
        document: {
          schemaVersion: '1.0.1',
          areaId: 'area-001',
          projectId: 'prj-001',
          name: 'Zona Rio study',
          boundary: { type: 'Polygon', coordinates: [STUDY_AREA_RING] },
          bboxWgs84: STUDY_AREA_BBOX,
          boundaryS3Key: 'projects/prj-001/areas/area-001/boundary.geojson',
          status: 'FAILED',
          failure: {
            code: 'NETWORK_PARSE_FAILED',
            reasons: [{ reason: 'netconvert could not parse the extract', ids: ['e1'], count: 1 }],
          },
        },
      },
    ],
    // schemaVersion ends in a non-zero digit so padding the fixture keeps the
    // reader pattern matching. `artifacts` holds one entry so the generator
    // reaches `s3Key` and the array bound; `arrayItem` gives each grown entry a
    // distinct `s3Key`, so RF-28 (unique keys) is not a second defect when the
    // array is pushed past MAX_ARTIFACTS.
    NetworkRevisionManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          projectId: 'prj-001',
          areaId: 'area-001',
          source: {
            provider: 'Geofabrik',
            extractDate: '2026-01-02',
            license: 'ODbL-1.0',
            attribution: 'OpenStreetMap contributors',
          },
          extractionOptions: {
            highwayTypes: ['primary'],
            includeTransit: true,
          },
          bufferMeters: 300,
          projection: '+proj=utm +zone=11 +datum=WGS84',
          netconvertVersion: '1.20.0',
          edgeCount: 10,
          junctionCount: 8,
          bboxWgs84: STUDY_AREA_BBOX,
          idMappingS3Key: 'projects/prj-001/areas/area-001/revisions/net-001/id-mapping.json',
          idMappingChecksum: `sha256:${'0'.repeat(64)}`,
          artifacts: [
            {
              role: 'boundary',
              s3Key: 'projects/prj-001/areas/area-001/revisions/net-001/boundary.geojson',
              checksum: `sha256:${'1'.repeat(64)}`,
              bytes: 1024,
            },
          ],
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/artifacts') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // schemaVersion ends in a non-zero digit; each ID list and the signalized
    // junction list hold one item so the generator reaches every list bound and
    // the SumoId item bounds.
    NetworkIdIndex: [
      {
        document: {
          schemaVersion: '1.0.1',
          networkRevisionId: 'net-001',
          edgeIds: ['e1'],
          junctionIds: ['j1'],
          signalizedJunctionIds: [{ junctionId: 'j1', phaseIds: ['p1'] }],
          transitStopIds: ['s1'],
          transitRouteIds: ['r1'],
        },
      },
    ],
    // A SURROUNDING zone, so `gatewayEdgeIds` is non-empty and the generator can
    // reach MAX_EDGES_PER_ZONE there; the source/sink lists are a subset of the
    // gateways (RF-16). The generator grows the first MAX_EDGES_PER_ZONE field
    // in document order, `gatewayEdgeIds`; `zoneEdgeArrayItem` gives each grown
    // edge a distinct ID, so RF-16 uniqueness is not a second defect and the
    // subset relation still holds. The polygon has one closed ring, so growing
    // its ring or ring count stays a valid Polygon and only the bound fails.
    // `zoneId` is the first SumoId in document order.
    Zone: [{ document: ZONE_SEED_DOCUMENT, arrayItem: zoneEdgeArrayItem }],
    ZoneInput: [{ document: ZONE_INPUT_SEED_DOCUMENT, arrayItem: zoneEdgeArrayItem }],
    // A FeatureCollection of one ZoneInput feature. MAX_ZONES grows
    // `/zones/features`; `zoneSetArrayItem` gives each grown feature a distinct
    // `zoneId` and `name` so RF-17 is not a second defect. MAX_EDGES_PER_ZONE
    // grows the first feature's `gatewayEdgeIds`.
    CreateZoneSetRequest: [
      {
        document: {
          zones: { type: 'FeatureCollection', features: [ZONE_INPUT_SEED_DOCUMENT] },
          parentZoneSetRevisionId: null,
        },
        arrayItem: zoneSetArrayItem,
      },
    ],
    // The `zones.geojson` document. MAX_ZONES grows `/features`, which
    // FIELD_CODE_RULES maps to TOO_MANY_ZONES at `/features` (24.11);
    // `zoneSetArrayItem` keeps `zoneId` and `name` distinct so the bound is the
    // only defect.
    ZoneSet: [
      {
        document: {
          schemaVersion: '1.0.1',
          zoneSetRevisionId: 'zones-001',
          networkRevisionId: 'net-001',
          type: 'FeatureCollection',
          features: [ZONE_SEED_DOCUMENT],
        },
        arrayItem: zoneSetArrayItem,
      },
    ],
    // schemaVersion ends in a non-zero digit. `artifacts` holds the two required
    // roles so RF-18 passes and the generator reaches `s3Key` and the array
    // bound; `arrayItem` gives each grown artifact a distinct `s3Key` so RF-28
    // is not a second defect past MAX_ARTIFACTS. `zoneCount` is in 1..MAX_ZONES.
    ZoneSetManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          zoneSetRevisionId: 'zones-001',
          parentZoneSetRevisionId: null,
          networkRevisionId: 'net-001',
          areaId: 'area-001',
          zoneCount: 2,
          gatewayToleranceMeters: 20,
          artifacts: [
            {
              role: 'zonesGeojson',
              s3Key: 'projects/prj-001/zones/zones-001/zones.geojson',
              checksum: `sha256:${'0'.repeat(64)}`,
              bytes: 2048,
            },
            {
              role: 'zonesTaz',
              s3Key: 'projects/prj-001/zones/zones-001/zones.taz.xml',
              checksum: `sha256:${'1'.repeat(64)}`,
              bytes: 1024,
            },
          ],
          createdBy: USER_SUB,
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/artifacts') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // Demand inputs (Requirement 24). `TrafficInput` and `OdCell` carry only
    // SumoId and integer bounds.
    TrafficInput: [
      {
        document: { edgeId: 'gw1', zoneId: 'zone-otay', direction: 'SOURCE' },
      },
    ],
    OdCell: [
      {
        document: {
          originZoneId: 'zone-centro',
          destinationZoneId: 'zone-otay',
          vehicleClass: 'passenger',
          vehiclesPerHour: 100,
        },
      },
    ],
    // A standalone OdMatrix (a root array) of one cell, so the generator reaches
    // the SumoId/integer bounds of the item and the MAX_OD_CELLS array bound.
    // Growing the array gives each appended cell a distinct originZoneId so the
    // OD_Key stays unique (RF-19 is not a second defect).
    OdMatrix: [
      {
        document: [
          {
            originZoneId: 'zone-centro',
            destinationZoneId: 'zone-otay',
            vehicleClass: 'passenger',
            vehiclesPerHour: 100,
          },
        ],
        arrayItem: (_pointer, index, template) => {
          const cell = JSON.parse(JSON.stringify(template)) as Record<string, JsonValue>;
          cell['originZoneId'] = `zone-${String(index)}`;
          return cell;
        },
        // The MAX_OD_CELLS fixture is large and committed as a recipe; a recipe
        // uses a growth rule, not `arrayItem`. `distinct-ids` keeps each cell's
        // originZoneId unique so RF-19 is not a second defect.
        growth: {
          '': { rule: 'distinct-ids', params: { idPointer: '/originZoneId', prefix: 'zone-' } },
        },
      },
    ],
    // A TimeProfile. The window end is below MAX_SIM_TIME_SECONDS with room so
    // growing any of startSeconds/endSeconds/sliceSeconds past the bound leaves
    // RF-21 (end > start) satisfied, and the base max failure on that one field
    // suppresses the object refinement anyway. `sliceShares` holds one share so
    // the MAX_TIME_SLICES array bound and the MAX_SLICE_SHARE item bound are
    // both reached.
    TimeProfile: [
      {
        document: {
          timeWindow: { startSeconds: 0, endSeconds: 3600 },
          sliceSeconds: 900,
          sliceShares: [1],
        },
      },
    ],
    // The Demand_Draft. `trafficInputs` and `odMatrix` hold one item so every
    // nested bound is reached; `timeProfile` is present so its bounds are
    // reached too. Grown traffic inputs get a distinct edgeId (RF-20) and grown
    // OD cells a distinct originZoneId (RF-19), so neither uniqueness rule is a
    // second defect.
    CreateDemandBuildRequest: [
      {
        document: {
          zoneSetRevisionId: 'zones-001',
          trafficInputs: [{ edgeId: 'gw1', zoneId: 'zone-otay', direction: 'SOURCE' }],
          odMatrix: [
            {
              originZoneId: 'zone-centro',
              destinationZoneId: 'zone-otay',
              vehicleClass: 'passenger',
              vehiclesPerHour: 100,
            },
          ],
          timeProfile: {
            timeWindow: { startSeconds: 0, endSeconds: 3600 },
            sliceSeconds: 900,
            sliceShares: [1],
          },
          seed: 42,
        },
        arrayItem: demandDraftArrayItem,
        // Large MAX_OD_CELLS fixture committed as a recipe uses distinct-ids on
        // odMatrix so RF-19 is not a second defect; the traffic-input list is
        // small enough to stay a document (arrayItem suffices).
        growth: {
          '/odMatrix': {
            rule: 'distinct-ids',
            params: { idPointer: '/originZoneId', prefix: 'zone-' },
          },
        },
      },
    ],
    // The stored Demand_Request (inputs.json, DC-9). Same draft fields plus the
    // server-set projectId/networkRevisionId and schemaVersion ending in a
    // non-zero digit so padding keeps the reader pattern matching.
    DemandRequest: [
      {
        document: {
          schemaVersion: '1.0.1',
          zoneSetRevisionId: 'zones-001',
          trafficInputs: [{ edgeId: 'gw1', zoneId: 'zone-otay', direction: 'SOURCE' }],
          odMatrix: [
            {
              originZoneId: 'zone-centro',
              destinationZoneId: 'zone-otay',
              vehicleClass: 'passenger',
              vehiclesPerHour: 100,
            },
          ],
          timeProfile: {
            timeWindow: { startSeconds: 0, endSeconds: 3600 },
            sliceSeconds: 900,
            sliceShares: [1],
          },
          seed: 42,
          projectId: 'prj-001',
          networkRevisionId: 'net-001',
          correlationId: CORRELATION_ID,
        },
        arrayItem: demandDraftArrayItem,
        growth: {
          '/odMatrix': {
            rule: 'distinct-ids',
            params: { idPointer: '/originZoneId', prefix: 'zone-' },
          },
        },
      },
    ],
    DemandSwitch: [
      {
        document: {
          fromDemandRevisionId: 'demand-001',
          toDemandRevisionId: 'demand-002',
          selectedBy: USER_SUB,
          selectedAt: ADDED_AT,
        },
      },
    ],
    DemandSwitchRequest: [
      {
        document: { expectedHeadVersionId: 'v000001', demandRevisionId: 'demand-002' },
      },
    ],
    // A FAILED DemandBuild, so `failure` is present and the generator reaches the
    // bounds inside it (message, details.totalTrips/byVehicleClass, details.tool);
    // no `demandRevisionId`, so RF-22 passes. The code is non-retryable and
    // `retryable` matches the table (RF-15). Growing any one bounded field fires
    // the base max/length failure, which suppresses the object refinement, so the
    // bound stays the only defect. schemaVersion ends in a non-zero digit so
    // padding keeps the reader pattern matching.
    DemandBuild: [
      {
        document: {
          schemaVersion: '1.0.1',
          demandBuildId: 'dbuild-001',
          projectId: 'prj-001',
          zoneSetRevisionId: 'zones-001',
          networkRevisionId: 'net-001',
          inputsS3Key: 'projects/prj-001/demand-builds/dbuild-001/inputs.json',
          status: 'FAILED',
          synthetic: true,
          dataLabel: 'SYNTHETIC_DEMAND',
          createdBy: USER_SUB,
          correlationId: CORRELATION_ID,
          createdAt: ADDED_AT,
          failure: {
            code: 'DEMAND_TOOL_FAILED',
            message: 'The demand build tool failed.',
            retryable: false,
            details: {
              totalTrips: 100,
              byVehicleClass: {
                passenger: 10,
                taxi: 10,
                motorcycle: 10,
                delivery: 10,
                truck: 10,
                trailer: 10,
                coach: 10,
                bicycle: 10,
              },
              tool: 'duarouter',
            },
          },
        },
      },
    ],
    // A balanced DemandRevisionManifest (RF-25): each per-class block is
    // requested=1, routed=1, unroutable=0; the totals are the sum over the eight
    // classes (8, 8, 0); tripCount equals routedTrips (8);
    // assumptions.zoneSetRevisionId equals the manifest zoneSetRevisionId; and
    // the four artifact roles are each present once with distinct S3 keys.
    // Growing any one bounded field fires the base failure, which suppresses the
    // object refinement, so the bound is the only defect. schemaVersion ends in a
    // non-zero digit. unroutableTripIds holds one ID so the MAX_UNROUTABLE_TRIP_IDS
    // array bound and the SumoId item bound are reached.
    DemandRevisionManifest: [
      {
        document: {
          schemaVersion: '1.0.1',
          demandRevisionId: 'demand-001',
          networkRevisionId: 'net-001',
          zoneSetRevisionId: 'zones-001',
          generator: { name: 'od2trips+duarouter', version: '1.20.0' },
          seed: 42,
          timeWindow: { startSeconds: 0, endSeconds: 3600 },
          tripCount: 8,
          assumptions: {
            method: 'ZONES_OD2TRIPS_DUAROUTER',
            zoneSetRevisionId: 'zones-001',
            odTotalsByVehicleClass: {
              passenger: 1,
              taxi: 1,
              motorcycle: 1,
              delivery: 1,
              truck: 1,
              trailer: 1,
              coach: 1,
              bicycle: 1,
            },
            vTypeDefaultsVersion: '1.0.0',
            timeProfile: {
              timeWindow: { startSeconds: 0, endSeconds: 3600 },
              sliceSeconds: 900,
              sliceShares: [1],
            },
            sumoVersion: '1.20.0',
          },
          routability: {
            requestedTrips: 8,
            routedTrips: 8,
            unroutableTrips: 0,
            byVehicleClass: {
              passenger: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              taxi: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              motorcycle: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              delivery: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              truck: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              trailer: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              coach: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
              bicycle: { requestedTrips: 1, routedTrips: 1, unroutableTrips: 0 },
            },
            unroutableTripIds: ['trip-0'],
          },
          dataLabel: 'SYNTHETIC_DEMAND',
          provenance: { correlationId: CORRELATION_ID, inputFingerprint: `sha256:${'0'.repeat(64)}` },
          synthetic: true,
          artifacts: [
            {
              role: 'odInputs',
              s3Key: 'projects/prj-001/demand/demand-001/od-inputs.json',
              checksum: `sha256:${'0'.repeat(64)}`,
              bytes: 1024,
            },
            {
              role: 'vtypes',
              s3Key: 'projects/prj-001/demand/demand-001/vtypes.add.xml',
              checksum: `sha256:${'1'.repeat(64)}`,
              bytes: 512,
            },
            {
              role: 'trips',
              s3Key: 'projects/prj-001/demand/demand-001/trips.trips.xml',
              checksum: `sha256:${'2'.repeat(64)}`,
              bytes: 2048,
            },
            {
              role: 'routes',
              s3Key: 'projects/prj-001/demand/demand-001/routes.rou.xml',
              checksum: `sha256:${'3'.repeat(64)}`,
              bytes: 4096,
            },
          ],
          createdAt: ADDED_AT,
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/artifacts') {
            const base = template as Record<string, JsonValue>;
            const s3Key = typeof base['s3Key'] === 'string' ? base['s3Key'] : '';
            return { ...base, s3Key: `${s3Key}#${String(index)}` };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A PatchSet with one operation of each kind that carries a bound, so the
    // generator reaches every nested bound: a REVERSE_DIRECTION (its `edgeId` is
    // the first SumoId in document order, reached for MAX_SUMO_ID_LENGTH), a
    // SET_SIGNAL_PHASE (`durationSeconds` for MAX_SIGNAL_PHASE_SECONDS), and an
    // UPSERT_TRANSIT_ROUTE (`name` for MAX_NAME_LENGTH, `stopIds` for
    // MAX_STOPS_PER_ROUTE, `headwayMinutes` for MAX_HEADWAY_MINUTES). The three
    // operations have distinct `opId` (RF-01) and distinct Operation_Target_Keys
    // (RF-02), so neither patch-set refinement is a second defect. Growing any
    // one bounded field fires the base max/length failure; the object
    // refinements see an out-of-range field and stay silent, so the bound is the
    // only defect. schemaVersion ends in a non-zero digit so padding keeps the
    // reader pattern matching. MAX_OPERATIONS_PER_PATCH_SET grows `/operations`;
    // `arrayItem` gives each appended operation a distinct `opId` and `edgeId`
    // (hence a distinct target key), so RF-01 and RF-02 are not second defects.
    PatchSet: [
      {
        document: {
          schemaVersion: '1.0.1',
          baseNetworkRevisionId: 'net-001',
          operations: [
            { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
            {
              opId: 'op-002',
              type: 'SET_SIGNAL_PHASE',
              junctionId: 'j1',
              phaseId: 'p1',
              durationSeconds: 30,
            },
            {
              opId: 'op-003',
              type: 'UPSERT_TRANSIT_ROUTE',
              routeId: 'r1',
              name: 'Route 1',
              mode: 'BUS',
              stopIds: ['s1', 's2'],
              headwayMinutes: 10,
            },
          ],
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
    // A Scenario: schemaVersion ends in a non-zero digit so padding keeps the
    // reader pattern matching, and `name` reaches MAX_NAME_LENGTH.
    Scenario: [
      {
        document: {
          schemaVersion: '1.0.1',
          scenarioId: 'scn-001',
          projectId: 'prj-001',
          areaId: 'area-001',
          name: 'Zona Rio scenario',
          headVersionId: 'v000003',
          createdAt: ADDED_AT,
        },
      },
    ],
    // A later ScenarioVersion (versionId v000002, parent v000001, so RF-04 holds)
    // created by a USER, with no demandSwitch (RF-24 vacuous). schemaVersion ends
    // in a non-zero digit. `interventionsS3Key` reaches MAX_S3_KEY_LENGTH and
    // `operationCount` MAX_OPERATIONS_PER_PATCH_SET. Growing any one bounded field
    // fires the base failure, which suppresses the object refinement, so the
    // bound stays the only defect.
    ScenarioVersion: [
      {
        document: {
          schemaVersion: '1.0.1',
          versionId: 'v000002',
          scenarioId: 'scn-001',
          projectId: 'prj-001',
          parentVersionId: 'v000001',
          networkRevisionId: 'net-001',
          demandRevisionId: 'demand-001',
          interventionsS3Key:
            'projects/prj-001/scenarios/scn-001/versions/v000002/interventions.json',
          interventionsChecksum: `sha256:${'0'.repeat(64)}`,
          operationCount: 1,
          createdBy: { kind: 'USER', userId: USER_SUB },
          createdAt: ADDED_AT,
          status: 'READY',
        },
      },
    ],
    // A CreateScenarioVersionRequest. Its only bounds are inside the nested
    // patchSet; the one REVERSE_DIRECTION operation reaches the nested SumoId
    // bound, and `/patchSet/operations` reaches MAX_OPERATIONS_PER_PATCH_SET.
    // Grown operations get a distinct opId and edgeId (RF-01, RF-02 not second
    // defects).
    CreateScenarioVersionRequest: [
      {
        document: {
          parentVersionId: 'v000001',
          expectedHeadVersionId: 'v000001',
          demandRevisionId: 'demand-001',
          patchSet: {
            schemaVersion: '1.0.1',
            baseNetworkRevisionId: 'net-001',
            operations: [
              { opId: 'op-001', type: 'REVERSE_DIRECTION', edgeId: 'e1' },
              {
                opId: 'op-002',
                type: 'SET_SIGNAL_PHASE',
                junctionId: 'j1',
                phaseId: 'p1',
                durationSeconds: 30,
              },
              {
                opId: 'op-003',
                type: 'UPSERT_TRANSIT_ROUTE',
                routeId: 'r1',
                name: 'Route 1',
                mode: 'BUS',
                stopIds: ['s1', 's2'],
                headwayMinutes: 10,
              },
            ],
          },
        },
        arrayItem: (pointer, index, template) => {
          if (pointer === '/patchSet/operations') {
            return {
              opId: `op-g${String(index)}`,
              type: 'REVERSE_DIRECTION',
              edgeId: `eg${String(index)}`,
            };
          }
          return JSON.parse(JSON.stringify(template)) as JsonValue;
        },
      },
    ],
  });
