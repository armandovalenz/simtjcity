import fc from 'fast-check';
import {
  MAX_RUN_DURATION_SECONDS,
  MIN_RUN_DURATION_SECONDS,
  type StudyArea,
} from '@simtj/contracts';
import { geodesicAreaKm2 } from '@simtj/geospatial';
import { describe, expect, it } from 'vitest';
import { PROJECT_ID, SCENARIO_ID, VERSION_ID, fixture } from '../../test/world.js';
import { SimulationError, toSafeEnvelope } from '../errors/safe-error.js';
import {
  admissionError,
  decideAdmission,
  type AdmissionDecision,
  type AdmissionFacts,
} from './admission.js';
import type { Limits } from './limits.js';

const LIMITS: Limits = {
  maxConcurrentRuns: 2,
  maxRunsPerUserPerDay: 20,
  maxRunDurationSeconds: 7200,
  maxStudyAreaKm2: 4,
  maxUnroutableFraction: '0.02',
  runTaskTimeoutSeconds: 3600,
};

type Full = AdmissionFacts & {
  scenario: NonNullable<AdmissionFacts['scenario']>;
  version: NonNullable<AdmissionFacts['version']>;
  studyArea: StudyArea;
  demand: { ready: boolean; manifest: NonNullable<AdmissionFacts['demand']['manifest']> };
};

function baseFacts(): Full {
  const scenario = {
    ...fixture('scenario', 'basic'),
    projectId: PROJECT_ID,
    areaId: 'area-zona-rio',
    networkRevisionId: 'net-0001',
  };
  const version = {
    ...fixture('scenario-version', 'user-first-version'),
    projectId: PROJECT_ID,
    networkRevisionId: 'net-0001',
    demandRevisionId: 'demand-0001',
  };
  return {
    request: { projectId: PROJECT_ID, scenarioId: SCENARIO_ID, scenarioVersionId: VERSION_ID },
    project: { exists: true },
    scenario: scenario as unknown as Full['scenario'],
    version: version as unknown as Full['version'],
    studyArea: fixture('study-area', 'ready') as unknown as StudyArea,
    demand: {
      ready: true,
      manifest: fixture(
        'demand-revision-manifest',
        'ready',
      ) as unknown as Full['demand']['manifest'],
    },
    durationSeconds: 3600,
    limits: LIMITS,
  };
}

const fail = (d: AdmissionDecision) => (d.ok ? undefined : d);
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

describe('decideAdmission: one fixture per rule (7.1 to 7.4, 7.7)', () => {
  it('accepts a complete, in-range request', () => {
    expect(decideAdmission(baseFacts())).toEqual({ ok: true });
  });

  it('404 for a missing project, scenario, version or study area', () => {
    for (const patch of [
      { project: { exists: false } },
      { scenario: null },
      { version: null },
      { studyArea: null },
    ]) {
      expect(fail(decideAdmission({ ...baseFacts(), ...patch }))).toMatchObject({
        status: 404,
        code: 'NOT_FOUND',
      });
    }
  });

  it('404 when the version belongs to another scenario or project', () => {
    const f = baseFacts();
    expect(
      fail(decideAdmission({ ...f, version: { ...f.version, scenarioId: 'scn-other' } })),
    ).toMatchObject({ status: 404 });
    expect(
      fail(decideAdmission({ ...f, version: { ...f.version, projectId: 'prj-other' } })),
    ).toMatchObject({ status: 404 });
  });

  it('409 VALIDATION_ERROR naming the status for a version that is not READY', () => {
    const f = baseFacts();
    const d = fail(decideAdmission({ ...f, version: { ...f.version, status: 'PENDING' } }));
    expect(d).toMatchObject({ status: 409, code: 'VALIDATION_ERROR', statusName: 'PENDING' });
    const envelope = toSafeEnvelope(
      admissionError(must(d)),
      '11111111-2222-3333-4444-555555555555',
    );
    expect(envelope.message).toBe(
      'The scenario version is not ready to run. Its status is PENDING.',
    );
  });

  it('409 NETWORK_REVISION_MISMATCH for a demand that is not ready or built for another network', () => {
    const f = baseFacts();
    expect(fail(decideAdmission({ ...f, demand: { ready: false, manifest: null } }))).toMatchObject(
      {
        status: 409,
        code: 'NETWORK_REVISION_MISMATCH',
      },
    );
    expect(
      fail(
        decideAdmission({
          ...f,
          demand: {
            ready: true,
            manifest: { ...f.demand.manifest, networkRevisionId: 'net-9999' },
          },
        }),
      ),
    ).toMatchObject({ status: 409, code: 'NETWORK_REVISION_MISMATCH' });
  });

  it('400 at /durationSeconds below the minimum and above min(MAX, maxRunDurationSeconds)', () => {
    const f = baseFacts();
    for (const durationSeconds of [MIN_RUN_DURATION_SECONDS - 1, 7201]) {
      expect(fail(decideAdmission({ ...f, durationSeconds }))).toMatchObject({
        status: 400,
        path: '/durationSeconds',
      });
    }
    const lowered = { ...f, limits: { ...LIMITS, maxRunDurationSeconds: 600 } };
    expect(decideAdmission({ ...lowered, durationSeconds: 600 })).toEqual({ ok: true });
    expect(fail(decideAdmission({ ...lowered, durationSeconds: 601 }))).toMatchObject({
      status: 400,
    });
  });

  it('409 VALIDATION_ERROR when the study area is above maxStudyAreaKm2', () => {
    const f = baseFacts();
    const km2 = geodesicAreaKm2(f.studyArea.boundary);
    expect(decideAdmission({ ...f, limits: { ...LIMITS, maxStudyAreaKm2: km2 } })).toEqual({
      ok: true,
    });
    const d = fail(decideAdmission({ ...f, limits: { ...LIMITS, maxStudyAreaKm2: km2 - 0.001 } }));
    expect(d).toMatchObject({
      status: 409,
      code: 'VALIDATION_ERROR',
      messageKey: 'STUDY_AREA_TOO_LARGE',
    });
  });

  it('admissionError carries the decision status as the HTTP status', () => {
    const f = baseFacts();
    const d = must(fail(decideAdmission({ ...f, durationSeconds: 10 })));
    const error = admissionError(d);
    expect(error).toBeInstanceOf(SimulationError);
    expect(error.httpStatus).toBe(400);
  });
});

describe('Feature: simulation-lifecycle', () => {
  const facts = fc.record({
    projectExists: fc.boolean(),
    scenarioPresent: fc.boolean(),
    versionPresent: fc.boolean(),
    areaPresent: fc.boolean(),
    belongs: fc.boolean(),
    versionStatus: fc.constantFrom('READY', 'READY', 'READY', 'PENDING', 'FAILED'),
    demandReady: fc.boolean(),
    manifestPresent: fc.boolean(),
    networkMatches: fc.boolean(),
    durationSeconds: fc.integer({ min: -10, max: 9000 }),
    maxRunDurationSeconds: fc.integer({ min: 60, max: 7200 }),
    widthDegrees: fc.double({ min: 0.001, max: 0.08, noNaN: true }),
    maxStudyAreaKm2: fc.double({ min: 0.1, max: 10, noNaN: true }),
  });

  it('property 29: Admission decisions follow the rule order (Validates: Requirements 7.2, 7.3, 7.4, 7.7)', () => {
    fc.assert(
      fc.property(facts, (g) => {
        const f = baseFacts();
        const area = f.studyArea;
        const west = -117.03;
        const boundary = {
          type: 'Polygon' as const,
          coordinates: [
            [
              [west, 32.52],
              [west + g.widthDegrees, 32.52],
              [west + g.widthDegrees, 32.53],
              [west, 32.53],
              [west, 32.52],
            ],
          ],
        } as StudyArea['boundary'];
        const input: AdmissionFacts = {
          request: f.request,
          project: { exists: g.projectExists },
          scenario: g.scenarioPresent ? f.scenario : null,
          version: g.versionPresent
            ? {
                ...f.version,
                status: g.versionStatus,
                scenarioId: g.belongs ? SCENARIO_ID : 'scn-x',
              }
            : null,
          studyArea: g.areaPresent ? { ...area, boundary } : null,
          demand: {
            ready: g.demandReady,
            manifest: g.manifestPresent
              ? {
                  ...f.demand.manifest,
                  networkRevisionId: g.networkMatches ? 'net-0001' : 'net-0002',
                }
              : null,
          },
          durationSeconds: g.durationSeconds,
          limits: {
            ...LIMITS,
            maxRunDurationSeconds: g.maxRunDurationSeconds,
            maxStudyAreaKm2: g.maxStudyAreaKm2,
          },
        };

        // Reference model: the first failing rule, written out as a plain cascade.
        const maxDuration = Math.min(MAX_RUN_DURATION_SECONDS, g.maxRunDurationSeconds);
        const km2 = geodesicAreaKm2(boundary);
        let expected: string;
        if (
          !g.projectExists ||
          !g.scenarioPresent ||
          !g.versionPresent ||
          !g.areaPresent ||
          !g.belongs
        ) {
          expected = '404 NOT_FOUND';
        } else if (g.versionStatus !== 'READY') {
          expected = '409 VERSION_NOT_READY';
        } else if (!g.demandReady || !g.manifestPresent || !g.networkMatches) {
          expected = '409 NETWORK_REVISION_MISMATCH';
        } else if (
          g.durationSeconds < MIN_RUN_DURATION_SECONDS ||
          g.durationSeconds > maxDuration
        ) {
          expected = '400 /durationSeconds';
        } else if (km2 > g.maxStudyAreaKm2) {
          expected = '409 STUDY_AREA_TOO_LARGE';
        } else {
          expected = 'ok';
        }

        const d = decideAdmission(input);
        const actual = d.ok
          ? 'ok'
          : d.status === 400
            ? `400 ${d.path ?? ''}`
            : d.messageKey === 'VERSION_NOT_READY' || d.messageKey === 'STUDY_AREA_TOO_LARGE'
              ? `${String(d.status)} ${d.messageKey}`
              : `${String(d.status)} ${d.code}`;
        expect(actual).toBe(expected);
      }),
    );
  });
});
