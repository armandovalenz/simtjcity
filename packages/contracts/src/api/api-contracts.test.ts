// Tests for the geospatial-persistence gaps X-01 to X-06 (DC-25): one happy path,
// one invalid input asserting the documented field code and path, and for the
// request body ceiling a measured max-size build (X-04). The cross-language
// parity of the same contracts is covered by the shared fixtures
// (`fixtures.test.ts`, `test_fixtures.py`) and the parity corpora.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { USER_STATUSES } from '../access/allowlist.js';
import {
  BOUNDS,
  MAX_EDGES_PER_ZONE,
  MAX_OD_CELLS,
  MAX_PAGE_LIMIT,
  MAX_POLYGON_VERTICES,
  MAX_REQUEST_BODY_BYTES,
  MAX_ZONES,
} from '../constants/bounds.js';
import { VEHICLE_CLASSES } from '../demand/vehicle-class.js';
import { FIELD_ERROR_MESSAGES } from '../errors/adapter.js';
import { ERROR_CODES, ERROR_CODE_TABLE, FIELD_ERROR_CODES } from '../errors/codes.js';
import { CONTRACTS } from '../registry.js';
import { parseContract } from '../validate.js';
import { pageResponseSchema } from './page.js';

const SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';
const TS = '2026-10-31T12:00:00Z';

function fieldErrors(name: string, doc: unknown): [string, string][] {
  const result = parseContract(name as keyof typeof CONTRACTS, doc);
  return result.ok ? [] : result.issues.fieldErrors.map((fe) => [fe.path, fe.code]);
}

describe('X-01: study area and zone field codes', () => {
  it.each(['ZONE_TOO_MANY_EDGES', 'OUTSIDE_FIXTURE_BOUNDARY', 'AREA_TOO_LARGE'])(
    '%s is a non-retryable field code with a fixed message',
    (code) => {
      expect(FIELD_ERROR_CODES).toHaveProperty(code);
      expect(FIELD_ERROR_CODES[code as keyof typeof FIELD_ERROR_CODES]).toEqual({
        retryable: false,
      });
      expect(FIELD_ERROR_MESSAGES[code as keyof typeof FIELD_ERROR_MESSAGES]).toMatch(/\S/);
    },
  );

  it('are not top-level error codes', () => {
    for (const code of ['ZONE_TOO_MANY_EDGES', 'OUTSIDE_FIXTURE_BOUNDARY', 'AREA_TOO_LARGE']) {
      expect(ERROR_CODES as readonly string[]).not.toContain(code);
    }
  });
});

describe('AMBIGUOUS_EMAIL field code', () => {
  it('is a non-retryable field code with a fixed message, not a top-level code', () => {
    expect(FIELD_ERROR_CODES.AMBIGUOUS_EMAIL).toEqual({ retryable: false });
    expect(FIELD_ERROR_MESSAGES.AMBIGUOUS_EMAIL).toMatch(/\S/);
    expect(ERROR_CODES as readonly string[]).not.toContain('AMBIGUOUS_EMAIL');
  });
});

describe('X-02: Scenario carries networkRevisionId and createdBy', () => {
  const scenario = {
    schemaVersion: '1.0.0',
    scenarioId: 'scn-001',
    projectId: 'prj-001',
    areaId: 'area-001',
    networkRevisionId: 'net-001',
    name: 'Baseline',
    headVersionId: 'v000001',
    createdBy: SUB,
    createdAt: TS,
  };

  it('accepts a scenario with both fields', () => {
    expect(parseContract('Scenario', scenario).ok).toBe(true);
  });

  it.each(['networkRevisionId', 'createdBy'])('rejects a scenario without %s', (key) => {
    const rest: Record<string, unknown> = { ...scenario };
    Reflect.deleteProperty(rest, key);
    expect(fieldErrors('Scenario', rest)).toEqual([[`/${key}`, 'REQUIRED']]);
  });

  it('rejects a createdBy that is not a Cognito sub', () => {
    expect(fieldErrors('Scenario', { ...scenario, createdBy: 'admin' })).toEqual([
      ['/createdBy', 'INVALID_FORMAT'],
    ]);
  });
});

describe('X-03: request bodies', () => {
  it('CreateStudyAreaRequest accepts a general Polygon and reports a bad ring at /boundary', () => {
    const triangle = {
      type: 'Polygon',
      coordinates: [
        [
          [-117.02, 32.51],
          [-117.01, 32.51],
          [-117.01, 32.52],
          [-117.02, 32.51],
        ],
      ],
    };
    expect(parseContract('CreateStudyAreaRequest', { name: 'Triangle', boundary: triangle }).ok).toBe(
      true,
    );
    const openRing = [...(triangle.coordinates[0] ?? []).slice(0, 3), [0, 0]];
    const open = { ...triangle, coordinates: [openRing] };
    expect(fieldErrors('CreateStudyAreaRequest', { name: 'Open', boundary: open })).toEqual([
      ['/boundary/coordinates/0', 'INVARIANT_VIOLATED'],
    ]);
  });

  it('CreateStudyAreaRequest rejects a creator field instead of trusting it', () => {
    const body = {
      name: 'Box',
      boundary: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] },
      createdBy: SUB,
    };
    expect(fieldErrors('CreateStudyAreaRequest', body)).toEqual([
      ['/createdBy', 'UNDECLARED_PROPERTY'],
    ]);
  });

  it('CreateMembershipRequest needs exactly one of userSub and email (RF-36)', () => {
    expect(parseContract('CreateMembershipRequest', { userSub: SUB }).ok).toBe(true);
    expect(parseContract('CreateMembershipRequest', { email: 'a@example.com' }).ok).toBe(true);
    expect(fieldErrors('CreateMembershipRequest', {}).sort()).toEqual([
      ['/email', 'INVARIANT_VIOLATED'],
      ['/userSub', 'INVARIANT_VIOLATED'],
    ]);
    expect(
      fieldErrors('CreateMembershipRequest', { userSub: SUB, email: 'a@example.com' }),
    ).toEqual([['/email', 'INVARIANT_VIOLATED']]);
  });

  it('Property: CreateMembershipRequest is valid iff exactly one identifier is present (Validates: RF-36)', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (withSub, withEmail) => {
        const body = {
          ...(withSub ? { userSub: SUB } : {}),
          ...(withEmail ? { email: 'member@example.com' } : {}),
        };
        expect(parseContract('CreateMembershipRequest', body).ok).toBe(withSub !== withEmail);
      }),
    );
  });

  it('ApproveCandidateRequest is exactly { expectedHeadVersionId } (23.4)', () => {
    expect(parseContract('ApproveCandidateRequest', { expectedHeadVersionId: 'v000002' }).ok).toBe(
      true,
    );
    expect(
      fieldErrors('ApproveCandidateRequest', {
        expectedHeadVersionId: 'v000002',
        operations: [],
      }),
    ).toEqual([['/operations', 'UNDECLARED_PROPERTY']]);
    expect(fieldErrors('ApproveCandidateRequest', { expectedHeadVersionId: 'v000000' })).toEqual([
      ['/expectedHeadVersionId', 'INVARIANT_VIOLATED'],
    ]);
  });

  it('CreateScenarioRequest rejects a malformed demand revision ID', () => {
    const body = { name: 'S', areaId: 'area-001', demandRevisionId: 'demand_001' };
    expect(fieldErrors('CreateScenarioRequest', body)).toEqual([
      ['/demandRevisionId', 'INVALID_FORMAT'],
    ]);
  });
});

describe('X-03: views and pointers', () => {
  it('DemandPointerView can only describe synthetic demand', () => {
    const view = {
      demandRevisionId: 'demand-001',
      networkRevisionId: 'net-001',
      zoneSetRevisionId: 'zones-001',
      synthetic: true,
      dataLabel: 'SYNTHETIC_DEMAND',
      createdAt: TS,
    };
    expect(parseContract('DemandPointerView', view).ok).toBe(true);
    expect(fieldErrors('DemandPointerView', { ...view, synthetic: false })).toEqual([
      ['/synthetic', 'INVALID_ENUM'],
    ]);
  });

  it('ZoneSetPointer is READY only and carries schemaVersion', () => {
    const pointer = {
      schemaVersion: '1.0.0',
      projectId: 'prj-001',
      areaId: 'area-001',
      zoneSetRevisionId: 'zones-001',
      parentZoneSetRevisionId: null,
      networkRevisionId: 'net-001',
      manifestS3Key: 'projects/prj-001/areas/area-001/zone-sets/zones-001/manifest.json',
      manifestChecksum: `sha256:${'a'.repeat(64)}`,
      status: 'READY',
      createdBy: SUB,
      createdAt: TS,
    };
    expect(parseContract('ZoneSetPointer', pointer).ok).toBe(true);
    expect(fieldErrors('ZoneSetPointer', { ...pointer, status: 'FAILED' })).toEqual([
      ['/status', 'INVALID_ENUM'],
    ]);
    // A well-formed version this reader cannot read is reported as unsupported.
    expect(fieldErrors('ZoneSetPointer', { ...pointer, schemaVersion: '2.0.0' })).toEqual([
      ['/schemaVersion', 'UNSUPPORTED_SCHEMA_VERSION'],
    ]);
  });

  it('PresignedArtifact rejects a role that is a path', () => {
    const artifact = { role: 'roads', url: 'https://example.test/a', expiresAt: TS };
    expect(parseContract('PresignedArtifact', artifact).ok).toBe(true);
    expect(fieldErrors('PresignedArtifact', { ...artifact, role: 'a/b' })).toEqual([
      ['/role', 'INVALID_FORMAT'],
    ]);
  });

  it('FixtureBoundaryResponse needs a box and a positive cap', () => {
    const response = {
      fixtureBoundary: {
        type: 'Polygon',
        coordinates: [
          [
            [-117.03, 32.5],
            [-117.0, 32.5],
            [-117.0, 32.53],
            [-117.03, 32.53],
            [-117.03, 32.5],
          ],
        ],
      },
      maxStudyAreaKm2: 4,
      areaMethod: 'WGS84_ELLIPSOID_GEODESIC',
    };
    expect(parseContract('FixtureBoundaryResponse', response).ok).toBe(true);
    expect(fieldErrors('FixtureBoundaryResponse', { ...response, maxStudyAreaKm2: 0 })).toEqual([
      ['/maxStudyAreaKm2', 'OUT_OF_RANGE'],
    ]);
  });
});

describe('X-03: page and query contracts', () => {
  it('PageQuery accepts no keys, and limit is 1..MAX_PAGE_LIMIT', () => {
    expect(parseContract('PageQuery', {}).ok).toBe(true);
    expect(parseContract('PageQuery', { limit: MAX_PAGE_LIMIT, cursor: 'c' }).ok).toBe(true);
    expect(fieldErrors('PageQuery', { limit: 0 })).toEqual([['/limit', 'OUT_OF_RANGE']]);
    expect(fieldErrors('PageQuery', { limit: MAX_PAGE_LIMIT + 1 })).toEqual([
      ['/limit', 'OUT_OF_RANGE'],
    ]);
  });

  it('ZoneSetQuery adds the zoneSetRevisionId filter', () => {
    expect(parseContract('ZoneSetQuery', { zoneSetRevisionId: 'zones-001' }).ok).toBe(true);
    expect(fieldErrors('ZoneSetQuery', { zoneSetRevisionId: 'zones' })).toEqual([
      ['/zoneSetRevisionId', 'INVALID_FORMAT'],
    ]);
  });

  it('pageResponseSchema bounds items and nextCursor', () => {
    const page = pageResponseSchema(CONTRACTS.PageQuery.schema);
    expect(page.safeParse({ items: [{}], nextCursor: null }).success).toBe(true);
    expect(page.safeParse({ items: [{ limit: 0 }], nextCursor: null }).success).toBe(false);
    expect(page.safeParse({ items: [] }).success).toBe(false);
    expect(
      page.safeParse({ items: new Array(MAX_PAGE_LIMIT + 1).fill({}), nextCursor: null }).success,
    ).toBe(false);
  });
});

describe('G-1: ProjectPage and AllowlistUserPage', () => {
  const project = {
    schemaVersion: '1.0.0',
    projectId: 'prj-001',
    createdBy: SUB,
    name: 'Zona Rio study',
    createdAt: TS,
  };
  const user = {
    userSub: SUB,
    email: 'user@example.com',
    role: 'simtj-player',
    enabled: true,
    userStatus: 'CONFIRMED',
    createdAt: TS,
  };

  it('are registered response views without a schema version', () => {
    expect(CONTRACTS.ProjectPage.kind).toBe('view');
    expect(CONTRACTS.ProjectPage.currentVersion).toBeNull();
    expect(CONTRACTS.AllowlistUserPage.kind).toBe('view');
    expect(CONTRACTS.AllowlistUserPage.currentVersion).toBeNull();
  });

  it('accept a page and an empty last page', () => {
    expect(parseContract('ProjectPage', { items: [project], nextCursor: 'c' }).ok).toBe(true);
    expect(parseContract('ProjectPage', { items: [], nextCursor: null }).ok).toBe(true);
    expect(parseContract('AllowlistUserPage', { items: [user], nextCursor: null }).ok).toBe(true);
  });

  it('reject an invalid item at its path, a missing cursor and an oversized page', () => {
    expect(
      fieldErrors('ProjectPage', { items: [{ ...project, name: '' }], nextCursor: null }),
    ).toEqual([['/items/0/name', 'TOO_SHORT']]);
    expect(fieldErrors('AllowlistUserPage', { items: [] })).toEqual([['/nextCursor', 'REQUIRED']]);
    expect(
      fieldErrors('ProjectPage', {
        items: new Array(MAX_PAGE_LIMIT + 1).fill(project),
        nextCursor: null,
      }),
    ).toEqual([['/items', 'TOO_MANY_ITEMS']]);
  });
});

describe('X-05: AllowlistUser.userStatus', () => {
  const user = {
    userSub: SUB,
    email: 'user@example.com',
    role: 'simtj-player',
    enabled: true,
    userStatus: 'FORCE_CHANGE_PASSWORD',
    createdAt: TS,
  };

  it('accepts every Cognito user status', () => {
    for (const userStatus of USER_STATUSES) {
      expect(parseContract('AllowlistUser', { ...user, userStatus }).ok).toBe(true);
    }
  });

  it('rejects a status Cognito does not report', () => {
    expect(fieldErrors('AllowlistUser', { ...user, userStatus: 'ACTIVE' })).toEqual([
      ['/userStatus', 'INVALID_ENUM'],
    ]);
  });

  it('ROLE_CONFLICT is a 409, non-retryable top-level code', () => {
    expect(ERROR_CODE_TABLE.ROLE_CONFLICT).toEqual({ http: 409, retryable: false });
  });
});

describe('X-06: network artifact documents', () => {
  it('IdMapping: INHERITED needs OSM ids, GENERATED needs a reason', () => {
    const base = {
      schemaVersion: '1.0.0',
      networkRevisionId: 'net-001',
      junctions: [],
      transitStops: [],
    };
    const edges = [
      { edgeId: 'e1', provenance: 'INHERITED', osmWayIds: [1] },
      { edgeId: 'e1#1', provenance: 'GENERATED', reason: 'EDGE_SPLIT', osmWayIds: [] },
    ];
    expect(parseContract('IdMapping', { ...base, edges }).ok).toBe(true);
    expect(
      fieldErrors('IdMapping', {
        ...base,
        edges: [{ edgeId: 'e1', provenance: 'INHERITED', osmWayIds: [] }],
      }),
    ).toEqual([['/edges/0/osmWayIds', 'TOO_FEW_ITEMS']]);
    expect(
      fieldErrors('IdMapping', {
        ...base,
        edges: [{ edgeId: 'e1#1', provenance: 'GENERATED', osmWayIds: [] }],
      }),
    ).toEqual([['/edges/0/reason', 'INVALID_ENUM']]);
  });

  it('FeatureIndex rejects a latitude-first position', () => {
    const index = {
      schemaVersion: '1.0.0',
      networkRevisionId: 'net-001',
      bboxWgs84: [-117.03, 32.5, -117.0, 32.53],
      grid: {
        originLon: -117.03,
        originLat: 32.5,
        cellLonDeg: 0.0005,
        cellLatDeg: 0.00045,
        cols: 60,
        rows: 67,
        cellSizeMeters: 50,
      },
      edges: [],
      junctions: [{ junctionId: 'j1', position: [-117.02, 32.51] }],
      cells: [],
    };
    expect(parseContract('FeatureIndex', index).ok).toBe(true);
    expect(
      fieldErrors('FeatureIndex', {
        ...index,
        junctions: [{ junctionId: 'j1', position: [32.51, -117.02] }],
      }),
    ).toEqual([['/junctions/0/position/1', 'OUT_OF_RANGE']]);
  });

  it('ConversionSettings fixes the permitted class and bounds the headway', () => {
    const settings = {
      schemaVersion: '1.0.0',
      settingsVersion: '1.0.0',
      projection: '+proj=utm +zone=11 +datum=WGS84 +units=m +no_defs',
      bufferMeters: 300,
      highwayTypes: ['primary'],
      includeTransit: true,
      maxUnreachableEdgeShare: 0,
      vehiclePermittedClass: 'passenger',
      netconvertVersion: '1.20.0',
      netconvertOptions: [],
      transitRouteTypes: ['bus'],
      defaultHeadwayMinutes: 15,
      transitRouteHeadwaySources: [],
      excludedTransitRoutes: [],
    };
    expect(parseContract('ConversionSettings', settings).ok).toBe(true);
    expect(fieldErrors('ConversionSettings', { ...settings, defaultHeadwayMinutes: 121 })).toEqual(
      [['/defaultHeadwayMinutes', 'OUT_OF_RANGE']],
    );
  });
});

describe('X-04: MAX_REQUEST_BODY_BYTES', () => {
  const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

  /** A coordinate that needs 17 significant digits, the longest a JS double prints. */
  const lon = (i: number): number => -117.01234567890123 + i * 1e-9;
  const lat = (i: number): number => 32.51234567890123 + i * 1e-9;

  /** A closed ring of exactly MAX_POLYGON_VERTICES positions. */
  function ring(): [number, number][] {
    const positions: [number, number][] = [];
    for (let i = 0; i < MAX_POLYGON_VERTICES - 1; i += 1) positions.push([lon(i), lat(i)]);
    positions.push([lon(0), lat(0)]);
    return positions;
  }

  it('is 2 MiB and bounds no schema field', () => {
    expect(MAX_REQUEST_BODY_BYTES).toBe(2_097_152);
    expect(BOUNDS.MAX_REQUEST_BODY_BYTES).toBe(MAX_REQUEST_BODY_BYTES);
  });

  it('fits MAX_ZONES zones of MAX_POLYGON_VERTICES full-precision positions', () => {
    const features = Array.from({ length: MAX_ZONES }, (_, z) => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring()] },
      properties: {
        zoneId: `zone-${String(z)}`,
        name: `Zone ${String(z)}`,
        kind: 'INTERNAL',
        gatewayEdgeIds: [],
      },
    }));
    const body = {
      zones: { type: 'FeatureCollection', features },
      parentZoneSetRevisionId: null,
    };
    const result = parseContract('CreateZoneSetRequest', body);
    expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
    const size = bytes(body);
    // Measured, not assumed: recorded in DECISIONS.md (DC-25).
    expect(size).toBeLessThanOrEqual(MAX_REQUEST_BODY_BYTES);
  });

  it('fits MAX_OD_CELLS OD cells', () => {
    const zones = Array.from({ length: MAX_ZONES }, (_, z) => `zone-${String(z)}`);
    const odMatrix = zones.flatMap((origin) =>
      zones.flatMap((destination) =>
        VEHICLE_CLASSES.map((vehicleClass) => ({
          originZoneId: origin,
          destinationZoneId: destination,
          vehicleClass,
          vehiclesPerHour: 10_000,
        })),
      ),
    );
    expect(odMatrix).toHaveLength(MAX_OD_CELLS);
    const body = {
      zoneSetRevisionId: 'zones-0001',
      trafficInputs: [],
      odMatrix,
      timeProfile: {
        timeWindow: { startSeconds: 0, endSeconds: 3600 },
        sliceSeconds: 3600,
        sliceShares: [1],
      },
      seed: 1337,
    };
    const result = parseContract('CreateDemandBuildRequest', body);
    // OD cells between a zone and itself are valid for INTERNAL zones; the
    // contract itself does not know zone kinds, so this parses on shape alone.
    expect(result.ok ? [] : result.issues.fieldErrors).toEqual([]);
    expect(bytes(body)).toBeLessThanOrEqual(MAX_REQUEST_BODY_BYTES);
  });

  it('does NOT fit when every zone also carries the maximum edge ID lists', () => {
    // A statement about the bound, not a gap: the HTTP pipeline answers
    // PAYLOAD_TOO_LARGE (413) before parsing, so a body like this never reaches
    // the Contract. 40 zones x MAX_EDGES_PER_ZONE gateway IDs of 12 characters.
    const gateways = Array.from({ length: MAX_EDGES_PER_ZONE }, (_, i) =>
      `gw-${String(i).padStart(8, '0')}`,
    );
    const features = Array.from({ length: MAX_ZONES }, (_, z) => ({
      type: 'Feature',
      geometry: { type: 'Polygon', coordinates: [ring()] },
      properties: {
        zoneId: `zone-${String(z)}`,
        name: `Zone ${String(z)}`,
        kind: 'SURROUNDING',
        gatewayEdgeIds: gateways,
      },
    }));
    expect(bytes({ zones: { type: 'FeatureCollection', features } })).toBeGreaterThan(
      MAX_REQUEST_BODY_BYTES,
    );
  });
});
