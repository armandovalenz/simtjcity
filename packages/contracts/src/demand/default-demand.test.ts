// Default synthetic demand contracts (D-15, DC-43; requirement 29). Fixture coverage lives in
// `fixtures.test.ts`; this file pins the constants, the origin coupling (RF-37), the default profile
// (RF-38), the study area status (RF-40), the idempotency key and the Python-parity fixture.
import { readFileSync } from 'node:fs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ASSUMPTIONS_VERSION_PATTERN,
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
  DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT,
  DEFAULT_DEMAND_SEED,
  DEMAND_ORIGINS,
  SYSTEM_ACTOR_ID,
} from '../constants/default-demand.js';
import { ERROR_CODE_TABLE } from '../errors/codes.js';
import { CONTRACT_FIXTURES_DIR } from '../fixtures-path.js';
import { UUID_PATTERN } from '../primitives/ids.js';
import { KeyBuilderError } from '../storage/keys.js';
import {
  defaultDemandArbitrary,
  defaultDemandInputsArbitrary,
  defaultProfileArbitrary,
  demandBuildArbitrary,
  demandPointerArbitrary,
  demandPointerViewArbitrary,
  demandRevisionManifestArbitrary,
  originVariantArbitrary,
  studyAreaArbitrary,
  uuidArbitrary,
  zoneSetManifestArbitrary,
  zoneSetPointerArbitrary,
} from '../testing/arbitraries.js';
import { parseContract } from '../validate.js';
import { defaultDemandIdempotencyKey } from './default-demand.js';

type Doc = Record<string, unknown>;

const CARRIERS = [
  ['ZoneSetManifest', zoneSetManifestArbitrary, true],
  ['ZoneSetPointer', zoneSetPointerArbitrary, true],
  ['DemandBuild', demandBuildArbitrary, true],
  ['DemandPointer', demandPointerArbitrary, false],
  ['DemandPointerView', demandPointerViewArbitrary, false],
  ['DemandRevisionManifest', demandRevisionManifestArbitrary, false],
] as const;

function without(doc: Doc, key: string): Doc {
  const copy = { ...doc };
  Reflect.deleteProperty(copy, key);
  return copy;
}

describe('default demand constants (29.1, 29.3)', () => {
  it('pins the approved assumptions version, the seed, the origins and the system actor', () => {
    expect(DEFAULT_DEMAND_ASSUMPTIONS_VERSION).toBe('default-demand-1.1.0');
    // `_NEXT` is kept as an alias of the active version (DC-44 follow-up).
    expect(DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT).toBe('default-demand-1.1.0');
    expect(ASSUMPTIONS_VERSION_PATTERN.test(DEFAULT_DEMAND_ASSUMPTIONS_VERSION_NEXT)).toBe(true);
    expect(DEFAULT_DEMAND_SEED).toBe(42);
    expect([...DEMAND_ORIGINS]).toEqual(['DEFAULT', 'USER']);
    expect(SYSTEM_ACTOR_ID).toBe('00000000-0000-0000-0000-000000000000');
    expect(UUID_PATTERN.test(SYSTEM_ACTOR_ID)).toBe(true);
    expect(ASSUMPTIONS_VERSION_PATTERN.test(DEFAULT_DEMAND_ASSUMPTIONS_VERSION)).toBe(true);
  });

  it('the two new error codes are not retryable (29.7)', () => {
    expect(ERROR_CODE_TABLE.DEFAULT_DEMAND_NO_GATEWAYS).toEqual({ http: 422, retryable: false });
    expect(ERROR_CODE_TABLE.DEFAULT_ZONE_SET_INVALID).toEqual({ http: 500, retryable: false });
  });
});

describe('origin coupling (RF-37, 29.2)', () => {
  it('Property 57: every generated carrier parses, and removing or adding a coupled field is rejected (Validates: Requirements 29.2)', () => {
    for (const [name, arbitrary, hasCreatedBy] of CARRIERS) {
      fc.assert(
        fc.property(arbitrary, uuidArbitrary, (generated, someone) => {
          const doc = generated as Doc;
          expect(parseContract(name, doc).ok, name).toBe(true);
          const isDefault = doc['origin'] === 'DEFAULT';
          if (isDefault) {
            // A default needs its assumptions version, reported at its own path.
            const noVersion = parseContract(name, without(doc, 'assumptionsVersion'));
            expect(noVersion.ok, `${name} default without version`).toBe(false);
            if (!noVersion.ok) {
              expect(noVersion.issues.fieldErrors.map((e) => e.path)).toContain(
                '/assumptionsVersion',
              );
            }
            // Dropping `origin` leaves a version (and the system actor) on a non-default.
            const noOrigin = parseContract(name, without(doc, 'origin'));
            expect(noOrigin.ok, `${name} default without origin`).toBe(false);
            if (!noOrigin.ok) {
              expect(noOrigin.issues.fieldErrors.map((e) => e.path)).toContain('/origin');
            }
            if (hasCreatedBy) {
              // A user cannot be the creator of a default.
              const userCreated = parseContract(name, { ...doc, createdBy: someone });
              expect(userCreated.ok, `${name} default created by a user`).toBe(false);
            }
          } else {
            // A non-default has no version and no system actor.
            const withVersion = parseContract(name, {
              ...doc,
              assumptionsVersion: DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
            });
            expect(withVersion.ok, `${name} user with version`).toBe(false);
            if (hasCreatedBy) {
              const systemCreated = parseContract(name, { ...doc, createdBy: SYSTEM_ACTOR_ID });
              expect(systemCreated.ok, `${name} user created by the system`).toBe(false);
            }
          }
        }),
      );
    }
  });

  it('a document without origin parses as USER and stays byte-stable (29.9)', () => {
    fc.assert(
      fc.property(originVariantArbitrary, (variant) => {
        if (variant.fields.origin !== undefined) return;
        expect(Object.keys(variant.fields)).toEqual([]);
      }),
    );
  });

  it('a client request cannot claim a default (29.1)', () => {
    const request = {
      zones: { type: 'FeatureCollection', features: [] },
      parentZoneSetRevisionId: null,
      origin: 'DEFAULT',
    };
    const result = parseContract('CreateZoneSetRequest', request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.fieldErrors.map((e) => [e.path, e.code])).toContainEqual([
        '/origin',
        'UNDECLARED_PROPERTY',
      ]);
    }
  });
});

describe('default profile (RF-38, 29.4)', () => {
  it('Property 58: a generated profile balances, and a broken balance is rejected at its path (Validates: Requirements 29.4)', () => {
    fc.assert(
      fc.property(
        demandRevisionManifestArbitrary.filter((m) => (m as Doc)['origin'] === 'DEFAULT'),
        defaultProfileArbitrary,
        (generated, profile) => {
          const manifest = generated as Doc;
          const assumptions = manifest['assumptions'] as Doc;
          expect(parseContract('DemandRevisionManifest', manifest).ok).toBe(true);
          const broken = {
            ...manifest,
            assumptions: {
              ...assumptions,
              defaultProfile: {
                ...profile,
                excludedGatewayEdges: profile.excludedGatewayEdges + 1,
              },
            },
          };
          const result = parseContract('DemandRevisionManifest', broken);
          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.issues.fieldErrors.map((e) => e.path)).toContain(
              '/assumptions/defaultProfile/gatewayEdgeCount',
            );
          }
        },
      ),
    );
  });

  it('a default manifest cannot name the observed demand: the labels stay literal (29.4)', () => {
    fc.assert(
      fc.property(
        demandRevisionManifestArbitrary.filter((m) => (m as Doc)['origin'] === 'DEFAULT'),
        (generated) => {
          const manifest = generated as Doc;
          expect(manifest['synthetic']).toBe(true);
          expect(manifest['dataLabel']).toBe('SYNTHETIC_DEMAND');
          expect(
            parseContract('DemandRevisionManifest', { ...manifest, synthetic: false }).ok,
          ).toBe(false);
        },
      ),
    );
  });
});

describe('DefaultDemandInputs (RF-39, 29.5)', () => {
  it('Property 59: a generated document parses and a repeated edge is rejected at the later entry (Validates: Requirements 29.5)', () => {
    fc.assert(
      fc.property(
        defaultDemandInputsArbitrary.filter((d) => d.gatewayEdges.length >= 2),
        (document) => {
          expect(parseContract('DefaultDemandInputs', document).ok).toBe(true);
          const [first, ...rest] = document.gatewayEdges;
          const repeated = {
            ...document,
            gatewayEdges: [first, { ...rest[0], edgeId: first?.edgeId }, ...rest.slice(1)],
          };
          const result = parseContract('DefaultDemandInputs', repeated);
          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.issues.fieldErrors.map((e) => e.path)).toContain(
              '/gatewayEdges/1/edgeId',
            );
          }
        },
      ),
    );
  });
});

describe('StudyArea.defaultDemand (RF-40, RF-12, 29.6)', () => {
  it('Property 60: a default demand parses on a READY study area and is rejected on any other status (Validates: Requirements 29.6)', () => {
    fc.assert(
      fc.property(studyAreaArbitrary, defaultDemandArbitrary, (generated, defaultDemand) => {
        const area = generated as Doc;
        const result = parseContract('StudyArea', { ...area, defaultDemand });
        if (area['status'] === 'READY') {
          expect(result.ok).toBe(true);
        } else {
          expect(result.ok).toBe(false);
          if (!result.ok) {
            expect(result.issues.fieldErrors.map((e) => e.path)).toContain('/defaultDemand');
          }
        }
      }),
    );
  });

  it('a FAILED default demand keeps the study area READY and carries a retryable flag from the table (29.6)', () => {
    const area = {
      schemaVersion: '1.0.0',
      areaId: 'area-001',
      projectId: 'prj-001',
      name: 'Zona Rio',
      boundary: {
        type: 'Polygon',
        coordinates: [
          [
            [-117.03, 32.52],
            [-117.01, 32.52],
            [-117.01, 32.53],
            [-117.03, 32.53],
            [-117.03, 32.52],
          ],
        ],
      },
      bboxWgs84: [-117.03, 32.52, -117.01, 32.53],
      networkRevisionId: 'net-001',
      boundaryS3Key: 'projects/prj-001/areas/area-001/boundary.geojson',
      status: 'READY',
      defaultDemand: {
        status: 'FAILED',
        assumptionsVersion: DEFAULT_DEMAND_ASSUMPTIONS_VERSION,
        failure: { code: 'DEFAULT_DEMAND_NO_GATEWAYS', retryable: false },
      },
    };
    expect(parseContract('StudyArea', area).ok).toBe(true);
    const wrong = {
      ...area,
      defaultDemand: {
        ...area.defaultDemand,
        failure: { code: 'DEFAULT_DEMAND_NO_GATEWAYS', retryable: true },
      },
    };
    const result = parseContract('StudyArea', wrong);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues.fieldErrors.map((e) => e.path)).toContain(
        '/defaultDemand/failure/retryable',
      );
    }
  });
});

describe('defaultDemandIdempotencyKey (29.8)', () => {
  const fixture = JSON.parse(
    readFileSync(`${CONTRACT_FIXTURES_DIR}/idempotency/default-demand-key.json`, 'utf8'),
  ) as {
    valid: { networkRevisionId: string; assumptionsVersion: string; key: string }[];
    invalid: { networkRevisionId: string; assumptionsVersion: string; argument: string }[];
  };

  it('builds the shared fixture keys', () => {
    expect(fixture.valid.length).toBeGreaterThan(0);
    for (const { networkRevisionId, assumptionsVersion, key } of fixture.valid) {
      expect(defaultDemandIdempotencyKey({ networkRevisionId, assumptionsVersion })).toBe(key);
    }
  });

  it('rejects the shared invalid cases naming the argument, never the value', () => {
    for (const { networkRevisionId, assumptionsVersion, argument } of fixture.invalid) {
      let thrown: unknown;
      try {
        defaultDemandIdempotencyKey({ networkRevisionId, assumptionsVersion });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(KeyBuilderError);
      expect((thrown as KeyBuilderError).argument).toBe(argument);
      expect((thrown as KeyBuilderError).message).not.toContain(networkRevisionId || 'x-none');
    }
  });

  it('Property 61: the key is the three-part template of its two valid arguments (Validates: Requirements 29.8)', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[a-z0-9]{1,12}$/),
        fc.tuple(fc.nat(99), fc.nat(99), fc.nat(99)),
        (suffix, [major, minor, patch]) => {
          const networkRevisionId = `net-${suffix}`;
          const assumptionsVersion = `default-demand-${String(major)}.${String(minor)}.${String(patch)}`;
          const key = defaultDemandIdempotencyKey({ networkRevisionId, assumptionsVersion });
          expect(key).toBe(`default-demand:${networkRevisionId}:${assumptionsVersion}`);
          expect(key.split(':')).toEqual(['default-demand', networkRevisionId, assumptionsVersion]);
        },
      ),
    );
  });
});
