// Property 28 (design "Correctness Properties"; Requirements 22.6, 24.44):
// `parseKey` inverts every S3 Key_Builder. For any S3 builder and any valid
// arguments, `parseKey(build(args))` returns `{ kind: <that builder>, args }`.
// The DynamoDB key functions of Requirement 26 are outside `parseKey` (DC-19),
// so they are not exercised here.
//
// The generator draws one builder at a time together with valid arguments for
// exactly the parameters that builder's template consumes. Arguments are built
// from independent generators written here (prefixed IDs, scenario version IDs,
// run-input names, chunk indices), not by reading the key module, so the test
// does not merely mirror the implementation.
//
// One wrinkle from the module contract: an S3 builder accepts `chunkIndex` as a
// number, but `parseKey` returns every captured argument as the string that
// appears in the key, so the trajectory key's `chunkIndex` round-trips as its
// 4-digit zero-padded numeral. The expected-args map encodes that, so the round
// trip is compared against the documented string form.
//
// Validates: Requirements 22.6, 24.44

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  aiResultKey,
  evaluationReportKey,
  comparisonResultKey,
  demandBuildInputsKey,
  demandManifestKey,
  demandOdInputsKey,
  demandRoutesKey,
  demandTripsKey,
  demandVtypesKey,
  networkBoundaryKey,
  networkConversionSettingsKey,
  networkFeatureIndexKey,
  networkGeometryKey,
  networkIdIndexKey,
  networkIdMappingKey,
  networkManifestKey,
  networkNetXmlKey,
  networkRoadsKey,
  networkSidewalksKey,
  networkSourceOsmKey,
  parseKey,
  runInputKey,
  runMetricsKey,
  runResultManifestKey,
  runTrajectoryKey,
  scenarioInterventionsKey,
  scenarioManifestKey,
  zoneSetGeojsonKey,
  zoneSetManifestKey,
  zoneSetTazKey,
  type S3KeyKind,
} from './keys.js';
import type { IdPrefix } from '../primitives/ids.js';

// --- Valid-argument generators, written from the module's stated rules -------

// A prefixed ID: `<prefix>-` then 1..48 of [a-z0-9-] starting with a letter or
// digit (19.1/19.2). Capped short for corpus use; the length bound itself is
// covered elsewhere.
function idArbitrary(prefix: IdPrefix): fc.Arbitrary<string> {
  const head = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split(''));
  const tail = fc
    .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789-'.split('')), {
      minLength: 0,
      maxLength: 8,
    })
    .map((cs) => cs.join(''));
  return fc.tuple(head, tail).map(([h, t]) => `${prefix}-${h}${t}`);
}

// A scenario version ID: `v` then exactly 6 digits, excluding `v000000`
// (19.2, RF-27).
const scenarioVersionIdArbitrary: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 999999 })
  .map((n) => `v${String(n).padStart(6, '0')}`);

// A run-input object name: `^[a-z0-9][a-z0-9._-]{0,127}$`, and no `..`
// (design "Key_Builder"). Kept short, and the `..` guard is applied after.
const runInputNameArbitrary: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789'.split('')),
    fc
      .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789._-'.split('')), {
        minLength: 0,
        maxLength: 12,
      })
      .map((cs) => cs.join('')),
  )
  .map(([h, t]) => `${h}${t}`)
  .filter((name) => !name.includes('..'));

// A trajectory chunk index: an integer 1..9999 (22.3), formatted as 4 digits in
// the key.
const chunkIndexArbitrary: fc.Arbitrary<number> = fc.integer({ min: 1, max: 9999 });

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

// --- One case per builder: the build call and the args parseKey must recover --

interface BuilderCase {
  readonly kind: S3KeyKind;
  readonly arbitrary: fc.Arbitrary<{ key: string; expectedArgs: Record<string, string> }>;
}

const networkRevisionArgs = fc.record({
  projectId: idArbitrary('prj'),
  areaId: idArbitrary('area'),
  networkRevisionId: idArbitrary('net'),
});

const scenarioVersionArgs = fc.record({
  projectId: idArbitrary('prj'),
  scenarioId: idArbitrary('scn'),
  scenarioVersionId: scenarioVersionIdArbitrary,
});

const runArgs = fc.record({
  projectId: idArbitrary('prj'),
  runId: idArbitrary('run'),
});

const demandRevisionArgs = fc.record({
  projectId: idArbitrary('prj'),
  demandRevisionId: idArbitrary('demand'),
});

const zoneSetArgs = fc.record({
  projectId: idArbitrary('prj'),
  areaId: idArbitrary('area'),
  zoneSetRevisionId: idArbitrary('zones'),
});

// Each entry pairs the builder's key output with the exact args `parseKey` must
// return. `expectedArgs` is every string value the builder embedded, in the
// builder's own argument names.
const CASES: readonly BuilderCase[] = [
  { kind: 'networkBoundary', arbitrary: networkRevisionArgs.map((a) => ({ key: networkBoundaryKey(a), expectedArgs: a })) },
  { kind: 'networkSourceOsm', arbitrary: networkRevisionArgs.map((a) => ({ key: networkSourceOsmKey(a), expectedArgs: a })) },
  { kind: 'networkRoads', arbitrary: networkRevisionArgs.map((a) => ({ key: networkRoadsKey(a), expectedArgs: a })) },
  { kind: 'networkNetXml', arbitrary: networkRevisionArgs.map((a) => ({ key: networkNetXmlKey(a), expectedArgs: a })) },
  { kind: 'networkManifest', arbitrary: networkRevisionArgs.map((a) => ({ key: networkManifestKey(a), expectedArgs: a })) },
  { kind: 'networkConversionSettings', arbitrary: networkRevisionArgs.map((a) => ({ key: networkConversionSettingsKey(a), expectedArgs: a })) },
  { kind: 'networkIdMapping', arbitrary: networkRevisionArgs.map((a) => ({ key: networkIdMappingKey(a), expectedArgs: a })) },
  { kind: 'networkIdIndex', arbitrary: networkRevisionArgs.map((a) => ({ key: networkIdIndexKey(a), expectedArgs: a })) },
  { kind: 'networkFeatureIndex', arbitrary: networkRevisionArgs.map((a) => ({ key: networkFeatureIndexKey(a), expectedArgs: a })) },
  { kind: 'networkSidewalks', arbitrary: networkRevisionArgs.map((a) => ({ key: networkSidewalksKey(a), expectedArgs: a })) },

  { kind: 'networkGeometry', arbitrary: networkRevisionArgs.map((a) => ({ key: networkGeometryKey(a), expectedArgs: a })) },
  { kind: 'scenarioInterventions', arbitrary: scenarioVersionArgs.map((a) => ({ key: scenarioInterventionsKey(a), expectedArgs: a })) },
  { kind: 'scenarioManifest', arbitrary: scenarioVersionArgs.map((a) => ({ key: scenarioManifestKey(a), expectedArgs: a })) },

  {
    kind: 'runInput',
    arbitrary: fc
      .tuple(runArgs, runInputNameArbitrary)
      .map(([a, name]) => ({ key: runInputKey({ ...a, name }), expectedArgs: { ...a, name } })),
  },
  { kind: 'runMetrics', arbitrary: runArgs.map((a) => ({ key: runMetricsKey(a), expectedArgs: a })) },
  { kind: 'runResultManifest', arbitrary: runArgs.map((a) => ({ key: runResultManifestKey(a), expectedArgs: a })) },
  {
    kind: 'runTrajectory',
    arbitrary: fc
      .tuple(runArgs, chunkIndexArbitrary)
      .map(([a, chunkIndex]) => ({
        key: runTrajectoryKey({ ...a, chunkIndex }),
        // parseKey returns the captured 4-digit numeral, not the input number.
        expectedArgs: { ...a, chunkIndex: pad4(chunkIndex) },
      })),
  },

  {
    kind: 'aiResult',
    arbitrary: fc
      .record({ projectId: idArbitrary('prj'), requestId: idArbitrary('req') })
      .map((a) => ({ key: aiResultKey(a), expectedArgs: a })),
  },

  {
    kind: 'evaluationReport',
    arbitrary: fc
      .record({ projectId: idArbitrary('prj'), reportId: idArbitrary('rep') })
      .map((a) => ({ key: evaluationReportKey(a), expectedArgs: a })),
  },
  { kind: 'demandManifest', arbitrary: demandRevisionArgs.map((a) => ({ key: demandManifestKey(a), expectedArgs: a })) },
  { kind: 'demandOdInputs', arbitrary: demandRevisionArgs.map((a) => ({ key: demandOdInputsKey(a), expectedArgs: a })) },
  { kind: 'demandVtypes', arbitrary: demandRevisionArgs.map((a) => ({ key: demandVtypesKey(a), expectedArgs: a })) },
  { kind: 'demandTrips', arbitrary: demandRevisionArgs.map((a) => ({ key: demandTripsKey(a), expectedArgs: a })) },
  { kind: 'demandRoutes', arbitrary: demandRevisionArgs.map((a) => ({ key: demandRoutesKey(a), expectedArgs: a })) },
  {
    kind: 'demandBuildInputs',
    arbitrary: fc
      .record({ projectId: idArbitrary('prj'), demandBuildId: idArbitrary('dbuild') })
      .map((a) => ({ key: demandBuildInputsKey(a), expectedArgs: a })),
  },

  { kind: 'zoneSetGeojson', arbitrary: zoneSetArgs.map((a) => ({ key: zoneSetGeojsonKey(a), expectedArgs: a })) },
  { kind: 'zoneSetTaz', arbitrary: zoneSetArgs.map((a) => ({ key: zoneSetTazKey(a), expectedArgs: a })) },
  { kind: 'zoneSetManifest', arbitrary: zoneSetArgs.map((a) => ({ key: zoneSetManifestKey(a), expectedArgs: a })) },

  {
    kind: 'comparisonResult',
    arbitrary: fc
      .record({ projectId: idArbitrary('prj'), comparisonId: idArbitrary('cmp') })
      .map((a) => ({ key: comparisonResultKey(a), expectedArgs: a })),
  },
];

describe('Feature: data-contracts', () => {
  it('Property 28: `parseKey` inverts every builder (Validates: Requirements 22.6, 24.44)', () => {
    // Guard the finite builder set so a future refactor cannot silently shrink
    // what the property covers.
    const covered = new Set(CASES.map((c) => c.kind));
    expect(covered.size).toBe(CASES.length);

    for (const testCase of CASES) {
      fc.assert(
        fc.property(testCase.arbitrary, ({ key, expectedArgs }) => {
          const parsed = parseKey(key);
          expect(parsed).not.toBeNull();
          expect(parsed?.kind).toBe(testCase.kind);
          expect(parsed?.args).toEqual(expectedArgs);
        }),
      );
    }
  });
});
