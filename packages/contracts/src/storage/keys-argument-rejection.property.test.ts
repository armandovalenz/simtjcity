// Property 26 (design "Correctness Properties"; Requirements 22.4, 26.16):
// Key_Builder rejects bad arguments and names them.
//
// For any Key_Builder function, any one of its arguments, and any replacement
// value that contains `/`, `..`, whitespace or a control character, or fails the
// argument's ID pattern, the call throws `KeyBuilderError` whose `argument` is
// that parameter's name. This includes the two DynamoDB key functions
// `projectDeletionRecordKey` and `projectItemsPartitionValue` (DC-19).
//
// The test is table-driven: each builder is listed once with a valid base
// argument set and a description of each of its parameters. For a drawn target
// parameter, the generator produces a "bad" replacement value for that one
// parameter while every other parameter keeps a freshly drawn *valid* value, so
// the only defect in the call is the target argument. The call must throw
// `KeyBuilderError` and name exactly the target parameter. The paired positive
// invariant — the all-valid base set builds without throwing — is asserted too,
// so a builder that rejected everything could not pass by accident.
//
// Validates: Requirements 22.4, 26.16

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  KeyBuilderError,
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
  projectDeletionRecordKey,
  projectItemsPartitionValue,
  runInputKey,
  runMetricsKey,
  runResultManifestKey,
  runTrajectoryKey,
  scenarioInterventionsKey,
  scenarioManifestKey,
  zoneSetGeojsonKey,
  zoneSetManifestKey,
  zoneSetTazKey,
} from './keys.js';

/**
 * The kinds of argument the builders accept. Each kind knows how to draw a valid
 * value and a set of "bad" values that the builder must reject, where "bad" means
 * the value fails the argument's own pattern or carries a forbidden character.
 */
type ArgKind =
  | { readonly kind: 'id'; readonly prefix: string }
  | { readonly kind: 'scenarioVersionId' }
  | { readonly kind: 'name' }
  | { readonly kind: 'chunkIndex' };

/** A valid ID of a given prefix: `<prefix>-<suffix>` with `[a-z0-9-]`. */
function validIdArbitrary(prefix: string): fc.Arbitrary<string> {
  return fc.stringMatching(/^[a-z0-9][a-z0-9-]{0,12}$/).map((suffix) => `${prefix}-${suffix}`);
}

/** A valid scenario version id `v` + 6 digits, never `v000000`. */
const validScenarioVersionIdArbitrary: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 999999 })
  .map((n) => `v${String(n).padStart(6, '0')}`);

/** A valid run-input name `^[a-z0-9][a-z0-9._-]{0,127}$` with no `..`. */
const validNameArbitrary: fc.Arbitrary<string> = fc
  .stringMatching(/^[a-z0-9][a-z0-9._-]{0,16}$/)
  .filter((s) => !s.includes('..'));

/** A valid chunk index, 1..9999. */
const validChunkIndexArbitrary: fc.Arbitrary<number> = fc.integer({ min: 1, max: 9999 });

/** Draw a valid value for an argument of the given kind. */
function validArgValue(arg: ArgKind): fc.Arbitrary<string | number> {
  switch (arg.kind) {
    case 'id':
      return validIdArbitrary(arg.prefix);
    case 'scenarioVersionId':
      return validScenarioVersionIdArbitrary;
    case 'name':
      return validNameArbitrary;
    case 'chunkIndex':
      return validChunkIndexArbitrary;
  }
}

/**
 * A character the shared rule forbids anywhere in a string argument: `/`,
 * whitespace (space, tab, newline, carriage return, form feed, vertical tab) and
 * a control character (C0 range and DEL).
 */
const FORBIDDEN_CHAR = fc.constantFrom(
  '/',
  ' ',
  '\t',
  '\n',
  '\r',
  '\f',
  '\v',
  '\u0000',
  '\u0001',
  '\u001f',
  '\u007f',
);

/**
 * Draw a "bad" replacement value for a string argument of the given kind. Every
 * branch produces a value the builder must reject: it either injects a forbidden
 * character or the `..` sequence into an otherwise-valid value, or supplies a
 * value that simply fails the argument's pattern (wrong prefix, empty, uppercase,
 * out-of-range version). Numbers are never produced here, so these all apply to
 * the string-shaped kinds.
 */
function badStringArgValue(arg: ArgKind): fc.Arbitrary<string> {
  const valid = validArgValue(arg) as fc.Arbitrary<string>;

  // Inject a forbidden character at a drawn position in an otherwise-valid value.
  const withForbiddenChar = fc.tuple(valid, FORBIDDEN_CHAR, fc.nat()).map(([base, ch, pos]) => {
    const at = base.length === 0 ? 0 : pos % (base.length + 1);
    return base.slice(0, at) + ch + base.slice(at);
  });

  // Inject the traversal sequence `..` into an otherwise-valid value.
  const withDotDot = fc.tuple(valid, fc.nat()).map(([base, pos]) => {
    const at = base.length === 0 ? 0 : pos % (base.length + 1);
    return `${base.slice(0, at)}..${base.slice(at)}`;
  });

  // Values that fail the argument's own pattern, with no forbidden character.
  const patternFailures: fc.Arbitrary<string>[] = [fc.constant('')];
  switch (arg.kind) {
    case 'id':
      // Wrong prefix, an uppercase letter, or a bare suffix with no prefix.
      patternFailures.push(
        fc.constant('zzz-oops'),
        fc.constant(`${arg.prefix}-ABC`),
        fc.constant(`${arg.prefix}_nounderscore`),
        fc.constant('nohyphenhere'),
      );
      break;
    case 'scenarioVersionId':
      // Wrong length, the forbidden floor, or a non-digit body.
      patternFailures.push(
        fc.constant('v000000'),
        fc.constant('v12345'),
        fc.constant('v1234567'),
        fc.constant('vxxxxxx'),
      );
      break;
    case 'name':
      // Leading punctuation, uppercase, over length.
      patternFailures.push(
        fc.constant('.leadingdot'),
        fc.constant('UPPER'),
        fc.constant('a'.repeat(200)),
      );
      break;
    case 'chunkIndex':
      // No string pattern failures for a numeric argument.
      break;
  }

  return fc.oneof(withForbiddenChar, withDotDot, ...patternFailures);
}

/** A bad numeric value for the chunk index: 0, 10000, negative, or non-integer. */
const badChunkIndexArbitrary: fc.Arbitrary<number> = fc.oneof(
  fc.constant(0),
  fc.constant(10000),
  fc.integer({ min: -100, max: -1 }),
  fc.integer({ min: 10001, max: 99999 }),
  fc.constant(1.5),
);

/** A builder entry: the call, its valid base args, and each parameter's kind. */
interface BuilderEntry {
  readonly label: string;
  readonly build: (args: Record<string, string | number>) => unknown;
  readonly params: Readonly<Record<string, ArgKind>>;
}

const builders: readonly BuilderEntry[] = [
  // Network revision builders: projectId, areaId, networkRevisionId.
  ...(
    [
      ['networkBoundaryKey', networkBoundaryKey],
      ['networkSourceOsmKey', networkSourceOsmKey],
      ['networkRoadsKey', networkRoadsKey],
      ['networkNetXmlKey', networkNetXmlKey],
      ['networkManifestKey', networkManifestKey],
      ['networkConversionSettingsKey', networkConversionSettingsKey],
      ['networkIdMappingKey', networkIdMappingKey],
      ['networkIdIndexKey', networkIdIndexKey],
      ['networkFeatureIndexKey', networkFeatureIndexKey],
      ['networkSidewalksKey', networkSidewalksKey],
      ['networkGeometryKey', networkGeometryKey],
    ] as const
  ).map(([label, fn]): BuilderEntry => ({
    label,
    build: (args) => fn(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      areaId: { kind: 'id', prefix: 'area' },
      networkRevisionId: { kind: 'id', prefix: 'net' },
    },
  })),

  // Scenario version builders: projectId, scenarioId, scenarioVersionId.
  ...(
    [
      ['scenarioInterventionsKey', scenarioInterventionsKey],
      ['scenarioManifestKey', scenarioManifestKey],
    ] as const
  ).map(([label, fn]): BuilderEntry => ({
    label,
    build: (args) => fn(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      scenarioId: { kind: 'id', prefix: 'scn' },
      scenarioVersionId: { kind: 'scenarioVersionId' },
    },
  })),

  // Run builders without extra args: projectId, runId.
  ...(
    [
      ['runMetricsKey', runMetricsKey],
      ['runResultManifestKey', runResultManifestKey],
    ] as const
  ).map(([label, fn]): BuilderEntry => ({
    label,
    build: (args) => fn(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      runId: { kind: 'id', prefix: 'run' },
    },
  })),

  // Run input: projectId, runId, name.
  {
    label: 'runInputKey',
    build: (args) => runInputKey(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      runId: { kind: 'id', prefix: 'run' },
      name: { kind: 'name' },
    },
  },

  // Run trajectory: projectId, runId, chunkIndex.
  {
    label: 'runTrajectoryKey',
    build: (args) => runTrajectoryKey(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      runId: { kind: 'id', prefix: 'run' },
      chunkIndex: { kind: 'chunkIndex' },
    },
  },

  // AI result: projectId, requestId.
  {
    label: 'aiResultKey',
    build: (args) => aiResultKey(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      requestId: { kind: 'id', prefix: 'req' },
    },
  },

  // Demand revision builders: projectId, demandRevisionId.
  ...(
    [
      ['demandManifestKey', demandManifestKey],
      ['demandOdInputsKey', demandOdInputsKey],
      ['demandVtypesKey', demandVtypesKey],
      ['demandTripsKey', demandTripsKey],
      ['demandRoutesKey', demandRoutesKey],
    ] as const
  ).map(([label, fn]): BuilderEntry => ({
    label,
    build: (args) => fn(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      demandRevisionId: { kind: 'id', prefix: 'demand' },
    },
  })),

  // Demand build inputs: projectId, demandBuildId.
  {
    label: 'demandBuildInputsKey',
    build: (args) => demandBuildInputsKey(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      demandBuildId: { kind: 'id', prefix: 'dbuild' },
    },
  },

  // Zone set builders: projectId, areaId, zoneSetRevisionId.
  ...(
    [
      ['zoneSetGeojsonKey', zoneSetGeojsonKey],
      ['zoneSetTazKey', zoneSetTazKey],
      ['zoneSetManifestKey', zoneSetManifestKey],
    ] as const
  ).map(([label, fn]): BuilderEntry => ({
    label,
    build: (args) => fn(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      areaId: { kind: 'id', prefix: 'area' },
      zoneSetRevisionId: { kind: 'id', prefix: 'zones' },
    },
  })),

  // Evaluation report: projectId, reportId.
  {
    label: 'evaluationReportKey',
    build: (args) => evaluationReportKey(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      reportId: { kind: 'id', prefix: 'rep' },
    },
  },
  // Comparison result: projectId, comparisonId.
  {
    label: 'comparisonResultKey',
    build: (args) => comparisonResultKey(args as never),
    params: {
      projectId: { kind: 'id', prefix: 'prj' },
      comparisonId: { kind: 'id', prefix: 'cmp' },
    },
  },

  // DynamoDB key functions (DC-19): both take only projectId.
  {
    label: 'projectDeletionRecordKey',
    build: (args) => projectDeletionRecordKey(args as never),
    params: { projectId: { kind: 'id', prefix: 'prj' } },
  },
  {
    label: 'projectItemsPartitionValue',
    build: (args) => projectItemsPartitionValue(args as never),
    params: { projectId: { kind: 'id', prefix: 'prj' } },
  },
];

/** Build a valid args arbitrary for a builder (every parameter valid). */
function validArgsArbitrary(entry: BuilderEntry): fc.Arbitrary<Record<string, string | number>> {
  const names = Object.keys(entry.params);
  return fc
    .tuple(...names.map((name) => validArgValue(entry.params[name] as ArgKind)))
    .map((values) => {
      const args: Record<string, string | number> = {};
      names.forEach((name, i) => {
        args[name] = values[i] as string | number;
      });
      return args;
    });
}

/**
 * Draw a rejection case for a given builder: a target parameter, a valid base
 * argument set, and a bad replacement value for the target.
 */
function rejectionCaseArbitrary(entry: BuilderEntry): fc.Arbitrary<{
  target: string;
  args: Record<string, string | number>;
  badValue: string | number;
}> {
  const paramNames = Object.keys(entry.params);
  return fc.constantFrom(...paramNames).chain((target) => {
    const targetKind = entry.params[target] as ArgKind;
    const badTarget: fc.Arbitrary<string | number> =
      targetKind.kind === 'chunkIndex' ? badChunkIndexArbitrary : badStringArgValue(targetKind);
    return fc.tuple(validArgsArbitrary(entry), badTarget).map(([baseArgs, badValue]) => ({
      target,
      args: { ...baseArgs, [target]: badValue },
      badValue,
    }));
  });
}

describe('Feature: data-contracts', () => {
  it('Property 26: Key_Builder rejects bad arguments and names them (Validates: Requirements 22.4, 26.16)', () => {
    const builderIndex = fc.integer({ min: 0, max: builders.length - 1 });

    // Paired positive invariant: for every builder, an all-valid argument set
    // builds without throwing, so the rejection property below is about the
    // injected defect, not a builder that refuses everything.
    fc.assert(
      fc.property(
        builderIndex.chain((i) =>
          validArgsArbitrary(builders[i] as BuilderEntry).map((args) => ({ i, args })),
        ),
        ({ i, args }) => {
          const entry = builders[i] as BuilderEntry;
          expect(() => entry.build(args)).not.toThrow();
        },
      ),
    );

    // Rejection: for a drawn builder and a drawn target parameter, replace only
    // that parameter with a bad value (every other parameter stays valid). The
    // call throws KeyBuilderError naming exactly the target parameter, and the
    // rejected value never leaks into the error message.
    fc.assert(
      fc.property(
        builderIndex.chain((i) =>
          rejectionCaseArbitrary(builders[i] as BuilderEntry).map((c) => ({ i, ...c })),
        ),
        ({ i, target, args, badValue }) => {
          const entry = builders[i] as BuilderEntry;
          let thrown: unknown;
          try {
            entry.build(args);
          } catch (error) {
            thrown = error;
          }
          expect(thrown).toBeInstanceOf(KeyBuilderError);
          expect((thrown as KeyBuilderError).argument).toBe(target);
          // An empty string is skipped because every string contains the empty
          // string; for any other value the message must not echo it.
          const rendered = String(badValue);
          if (rendered.length > 0) {
            expect((thrown as KeyBuilderError).message).not.toContain(rendered);
          }
        },
      ),
    );
    // Measured 0.6 s alone, 2.8 s with root `pnpm test` plus web tests running
    // in parallel; the 5 s default left under 2x headroom.
  }, 15_000);
});
