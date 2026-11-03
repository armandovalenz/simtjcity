// Feature: infrastructure-security, Property 6: Numeric bounds and Limits_Parameters
//
// Property 6 (design "Correctness Properties"; Requirements 5.5, 5.8, 14.12,
// 22.7, 22.8): the numeric-bound resolvers accept exactly the values the
// Limits_Parameters table and the compute-key rules declare, resolve an absent
// value to its default, and reject every out-of-range, non-integer-where-
// required, non-multiple or unknown name with the matching `ConfigError` whose
// message is just the key and never the rejected value.
//
// Two units are exercised:
//
//   1. `resolveLimits(overrides)` over `LIMIT_DEFINITIONS`. Each limit name
//      resolves to its default when absent and to the (validated) override when
//      present: a value is valid iff it is a finite number in `[min, max]`,
//      integral when `integer` is set, and a multiple of `multipleOf` when that
//      is set. Any other value, and any unknown override name, throws
//      `SIMTJ_CONFIG_INVALID: limits.<name>` (or `limits` for a non-object
//      override). (5.5, 5.8, 22.7, 22.8)
//
//   2. The `loadConfig` IS-15 cross-field rule (14.12): the resolved
//      `maxProjectDeletionSeconds` must be `<= projectDeleteTimeoutSeconds`,
//      else `SIMTJ_CONFIG_INVALID: limits.maxProjectDeletionSeconds`.
//
// The reference is INDEPENDENT: it reads `LIMIT_DEFINITIONS` only as data and
// re-derives the valid/invalid classification from `min`/`max`/`integer`/
// `multipleOf` in the test. It never calls `resolveLimits` to compute the oracle.
//
// The generators drive every branch per limit: below-min, the exact min, an
// in-range value, the exact max, above-max, a non-integer where integer is
// required, and a non-multiple where `multipleOf` is set, plus unknown override
// names and non-object override containers; and, for IS-15, every
// `projectDeleteTimeoutSeconds` / `maxProjectDeletionSeconds` ordering.
//
// Validates: Requirements 5.5, 5.8, 14.12, 22.7, 22.8

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  ConfigError,
  type ContextReader,
  type EnvName,
  loadConfig,
} from '../../lib/config.js';
import { LIMIT_DEFINITIONS, resolveLimits } from '../../lib/limits.js';

// ---------------------------------------------------------------------------
// Independent reference over LIMIT_DEFINITIONS (read as data only)
// ---------------------------------------------------------------------------

/** One definition row, read as plain data (not through `resolveLimits`). */
interface Def {
  readonly name: string;
  readonly default: number;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
  readonly multipleOf?: number;
}

const DEFS: readonly Def[] = LIMIT_DEFINITIONS.map((d) => ({
  name: d.name,
  default: d.default,
  min: d.min,
  max: d.max,
  integer: d.integer,
  ...((d as { multipleOf?: number }).multipleOf !== undefined
    ? { multipleOf: (d as { multipleOf?: number }).multipleOf }
    : {}),
}));

const DEF_NAMES: readonly string[] = DEFS.map((d) => d.name);

/**
 * Re-derived validity predicate for one limit value. Mirrors the documented
 * rule (finite number, in `[min, max]`, integral when required, multiple when
 * required) without calling the unit under test.
 */
function isValidValue(def: Def, value: number): boolean {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (def.integer && !Number.isInteger(value)) return false;
  if (value < def.min || value > def.max) return false;
  if (def.multipleOf !== undefined && value % def.multipleOf !== 0) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Generators for a single limit override value, one per documented branch.
// ---------------------------------------------------------------------------

type OverrideKind =
  | 'belowMin'
  | 'min'
  | 'inRange'
  | 'max'
  | 'aboveMax'
  | 'nonInteger'
  | 'nonMultiple';

/** Build a concrete override value of the given kind for one definition. */
function overrideValueFor(def: Def, kind: OverrideKind): number {
  switch (kind) {
    case 'belowMin':
      return def.min - (def.integer ? 1 : 0.5);
    case 'min':
      return def.min;
    case 'inRange': {
      // A representative in-range value: the midpoint snapped to the grid the
      // definition requires (integer and/or multipleOf).
      const mid = (def.min + def.max) / 2;
      if (def.multipleOf !== undefined) {
        const step = def.multipleOf;
        const snapped = Math.round(mid / step) * step;
        const clamped = Math.min(Math.max(snapped, def.min), def.max);
        // Snap back onto a valid multiple inside the range.
        return clamped % step === 0 ? clamped : def.min;
      }
      if (def.integer) {
        const r = Math.round(mid);
        return Math.min(Math.max(r, def.min), def.max);
      }
      return mid;
    }
    case 'max':
      return def.max;
    case 'aboveMax':
      return def.max + (def.integer ? 1 : 0.5);
    case 'nonInteger':
      // Only meaningful when integer is required; otherwise fall back to min.
      return def.integer ? def.min + 0.5 : def.min;
    case 'nonMultiple':
      // Only meaningful when multipleOf is set; otherwise fall back to min.
      return def.multipleOf !== undefined ? def.min + 1 : def.min;
  }
}

const overrideKindArb: fc.Arbitrary<OverrideKind> = fc.constantFrom(
  'belowMin',
  'min',
  'inRange',
  'max',
  'aboveMax',
  'nonInteger',
  'nonMultiple',
);

/**
 * A `ContextReader` over a top-level `-c` override map plus an `environments`
 * block, exactly as CDK merges `cdk.json` context with `-c` flags.
 */
function reader(
  top: Record<string, unknown>,
  environments?: Record<string, unknown>,
): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return environments;
      return top[key];
    },
  };
}

/** Assert the thunk throws a `ConfigError` with the given kind and key. */
function expectConfigError(
  fn: () => unknown,
  kind: 'INVALID' | 'MISSING',
  key: string,
): ConfigError {
  let thrown: unknown;
  try {
    fn();
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(ConfigError);
  const err = thrown as ConfigError;
  expect(err.kind).toBe(kind);
  expect(err.key).toBe(key);
  expect(err.message).toBe(`SIMTJ_CONFIG_${kind}: ${key}`);
  return err;
}

describe('Feature: infrastructure-security', () => {
  it('Property 6: Numeric bounds and Limits_Parameters (Validates: Requirements 5.5, 5.8, 14.12, 22.7, 22.8)', () => {
    // ---- Part A: resolveLimits over LIMIT_DEFINITIONS ----------------------
    //
    // Each scenario picks, per limit, either "absent" (take the default) or one
    // override kind; it may also inject an unknown override name. The reference
    // re-derives the expected outcome from the definition data.
    const perLimitChoice = fc.record({
      present: fc.boolean(),
      kind: overrideKindArb,
    });

    const limitsScenario = fc.record({
      // One choice per definition, in table order. A fixed-length array keeps
      // the element type homogeneous (`PerLimitChoice`), zipped with DEFS below.
      choices: fc.array(perLimitChoice, {
        minLength: DEFS.length,
        maxLength: DEFS.length,
      }),
      // An unknown override name that is not a real limit. Prototype keys
      // (`__proto__`, `constructor`, `prototype`) are excluded: a bracket
      // assignment with those names does not create an own enumerable property,
      // so they cannot represent a real override key and `Object.keys` (which
      // `resolveLimits` iterates) would never see them.
      unknownName: fc.option(
        fc
          .string({ minLength: 1, maxLength: 12 })
          .filter(
            (s) =>
              !DEF_NAMES.includes(s) &&
              !/[.\s]/.test(s) &&
              s !== '__proto__' &&
              s !== 'constructor' &&
              s !== 'prototype',
          ),
        { nil: undefined },
      ),
    });

    fc.assert(
      fc.property(limitsScenario, (s) => {
        // Pair each definition with its per-limit choice, so element access is
        // typed as present (not `T | undefined` under noUncheckedIndexedAccess).
        const plan: { def: Def; present: boolean; kind: OverrideKind }[] = DEFS.map(
          (def, i) => {
            const choice = s.choices[i] ?? { present: false, kind: 'min' as OverrideKind };
            return { def, present: choice.present, kind: choice.kind };
          },
        );

        const overrides: Record<string, unknown> = {};
        for (const p of plan) {
          if (p.present) overrides[p.def.name] = overrideValueFor(p.def, p.kind);
        }
        if (s.unknownName !== undefined) {
          overrides[s.unknownName] = 1;
        }

        // Reference: an unknown name fails first (INVALID: limits.<unknownName>).
        if (s.unknownName !== undefined) {
          expectConfigError(
            () => resolveLimits(overrides),
            'INVALID',
            `limits.${s.unknownName}`,
          );
          return;
        }

        // Reference: the first present-and-invalid limit, in table order, fails.
        let firstInvalid: string | undefined;
        for (const p of plan) {
          if (!p.present) continue;
          const value = overrides[p.def.name] as number;
          if (!isValidValue(p.def, value)) {
            firstInvalid = p.def.name;
            break;
          }
        }

        if (firstInvalid !== undefined) {
          const err = expectConfigError(
            () => resolveLimits(overrides),
            'INVALID',
            `limits.${firstInvalid}`,
          );
          // 22.8: the rejected value never appears in the message.
          expect(err.message).toBe(`SIMTJ_CONFIG_INVALID: limits.${firstInvalid}`);
          return;
        }

        // Reference: everything resolves. Absent → default; present → the value.
        const resolved = resolveLimits(overrides);
        const keys = Object.keys(resolved).sort();
        expect(keys).toEqual([...DEF_NAMES].sort());
        for (const p of plan) {
          const expected = p.present ? (overrides[p.def.name] as number) : p.def.default;
          expect(resolved[p.def.name as keyof typeof resolved]).toBe(expected);
        }
      }),
    );

    // ---- Part B: non-object override containers ----------------------------
    fc.assert(
      fc.property(
        fc.oneof(
          fc.integer(),
          fc.string(),
          fc.boolean(),
          fc.array(fc.integer(), { maxLength: 3 }),
        ),
        (bad) => {
          // null/undefined resolve to the all-default map; everything else here
          // is a non-object (or array) container and is rejected as `limits`.
          expectConfigError(() => resolveLimits(bad), 'INVALID', 'limits');
        },
      ),
    );

    // null and undefined → all defaults, no throw.
    for (const nil of [null, undefined]) {
      const resolved = resolveLimits(nil);
      for (const def of DEFS) {
        expect(resolved[def.name as keyof typeof resolved]).toBe(def.default);
      }
    }

    // ---- Part C: loadConfig IS-15 cross-field rule (14.12) -----------------
    //
    // maxProjectDeletionSeconds (60..900) must be <= projectDeleteTimeoutSeconds
    // (60..900). Generate every ordering and assert the rule fires exactly when
    // the deletion budget exceeds the timeout.
    const secondsArb = fc.integer({ min: 60, max: 900 });

    fc.assert(
      fc.property(
        fc.record({
          projectDeleteTimeoutSeconds: secondsArb,
          maxProjectDeletionSeconds: secondsArb,
        }),
        (s) => {
          const environments = {
            dev: validBlock('dev', {
              projectDeleteTimeoutSeconds: s.projectDeleteTimeoutSeconds,
              limits: { maxProjectDeletionSeconds: s.maxProjectDeletionSeconds },
            }),
          };
          const top: Record<string, unknown> = { env: 'dev', region: 'us-west-2' };

          if (s.maxProjectDeletionSeconds > s.projectDeleteTimeoutSeconds) {
            expectConfigError(
              () => loadConfig(reader(top, environments), {}),
              'INVALID',
              'limits.maxProjectDeletionSeconds',
            );
          } else {
            const cfg = loadConfig(reader(top, environments), {});
            expect(cfg.compute.projectDeleteTimeoutSeconds).toBe(
              s.projectDeleteTimeoutSeconds,
            );
            expect(cfg.limits.maxProjectDeletionSeconds).toBe(
              s.maxProjectDeletionSeconds,
            );
          }
        },
      ),
    );
  });
});

/**
 * A minimal valid env block that passes every other `loadConfig` rule, so the
 * outcome is decided by the keys under test. Extra keys override the defaults.
 */
function validBlock(
  env: EnvName,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    webDomainName: env === 'dev' ? 'dev.simtjcity.forkork.com' : 'simtjcity.forkork.com',
    webHostedZoneName: 'forkork.com',
    webOrigins:
      env === 'dev'
        ? ['https://dev.simtjcity.forkork.com', 'http://localhost:5173']
        : ['https://simtjcity.forkork.com'],
    sesSenderDomain: 'forkork.com',
    sesSenderLocalPart: 'noreply',
    sesExistingIdentity: true,
    monthlyBudgetUsd: 100,
    alertEmails: ['alerts@forkork.com'],
    bedrockModelArns: [
      'arn:aws:bedrock:us-west-2:000000000000:inference-profile/claude-sonnet',
    ],
    tileStyleUrl: 'https://api.maptiler.com/maps/streets-v2/style.json',
    tileAttribution: '© MapTiler © OpenStreetMap contributors',
    iotLoggingOwner: 'demo',
    githubRepo: 'forkork/simtjcity',
    ...extra,
  };
}
