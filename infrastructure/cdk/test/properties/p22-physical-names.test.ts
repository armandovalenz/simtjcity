// Feature: infrastructure-security, Property 22: Physical names follow the prefix rule and its single exception
//
// Property 22 (design "Correctness Properties"; Requirements 8.5, 13.1):
// `checkPhysicalName(kind, name, env)` accepts a physical name exactly when it
// satisfies the prefix rule for its `NameKind` in its `Env`, and rejects it with
// a `RangeError` otherwise.
//
// The rule, re-derived here independently from the requirements:
//   - 8.5: every physical name begins with the Env_Prefix `SimTJ-<Env>-` (mixed
//     case) or, where the service requires lowercase, `simtj-<env>-`. The single
//     exception is an AgentCore runtime name.
//   - 13.1: an AgentCore runtime name begins with the underscore prefix
//     `simtj_<env>_`, contains no hyphen, and matches `[a-zA-Z][a-zA-Z0-9_]{0,47}`.
//
// For `stack` and `mixedCase` the accepting condition is a `SimTJ-<Env>-` prefix;
// for `lowercase` it is a `simtj-<env>-` prefix; for `agentCoreRuntime` it is the
// underscore prefix AND no hyphen AND the full-string regex. The reference
// predicate below encodes this from scratch — it never calls the function under
// test — and the test asserts the function agrees on both the accept branch
// (returns `name` unchanged) and the reject branch (throws `RangeError`).
//
// The generators drive every branch of that rule: both Environments (`dev`,
// `demo`), every `NameKind`, underscore and hyphen separators, and lengths around
// the 48-character boundary of the AgentCore constraint so the regex's upper
// bound is exercised from below, at, and above the limit.
//
// Validates: Requirements 8.5, 13.1

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPhysicalName, type Env, type NameKind } from '../../lib/naming.js';

const ENVS: readonly Env[] = ['dev', 'demo'];
const KINDS: readonly NameKind[] = ['stack', 'mixedCase', 'lowercase', 'agentCoreRuntime'];

/** The mixed-case Env_Prefix, re-derived from 8.5 without importing the helper. */
function expectedEnvPrefix(env: Env): string {
  return env === 'dev' ? 'SimTJ-Dev-' : 'SimTJ-Demo-';
}

/** The lowercase prefix, re-derived from 8.5. */
function expectedLowerPrefix(env: Env): string {
  return env === 'dev' ? 'simtj-dev-' : 'simtj-demo-';
}

/** The underscore AgentCore prefix, re-derived from 13.1. */
function expectedRuntimePrefix(env: Env): string {
  return env === 'dev' ? 'simtj_dev_' : 'simtj_demo_';
}

/** Independent reference predicate: does the rule accept this (kind, name, env)? */
function ruleAccepts(kind: NameKind, name: string, env: Env): boolean {
  switch (kind) {
    case 'stack':
    case 'mixedCase':
      return name.startsWith(expectedEnvPrefix(env));
    case 'lowercase':
      return name.startsWith(expectedLowerPrefix(env));
    case 'agentCoreRuntime':
      return (
        name.startsWith(expectedRuntimePrefix(env)) &&
        !name.includes('-') &&
        /^[a-zA-Z][a-zA-Z0-9_]{0,47}$/.test(name)
      );
  }
}

/**
 * A body of characters appended after a prefix. Draws from letters, digits,
 * underscores and hyphens so both the hyphen ban and the regex's character set
 * are exercised. The length range (0..52) straddles the 48-character ceiling of
 * the AgentCore constraint, so a runtime name with the underscore prefix lands
 * below, at, and above the limit as the body length varies.
 */
const nameBody: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'Z', '0', '9', '_', '-'), { minLength: 0, maxLength: 52 })
  .map((chars) => chars.join(''));

/** Every candidate prefix: both Environments' mixed, lower and underscore forms, plus none. */
function candidatePrefixes(env: Env): readonly string[] {
  const other: Env = env === 'dev' ? 'demo' : 'dev';
  return [
    expectedEnvPrefix(env),
    expectedLowerPrefix(env),
    expectedRuntimePrefix(env),
    expectedEnvPrefix(other),
    expectedLowerPrefix(other),
    expectedRuntimePrefix(other),
    '', // no prefix at all
  ];
}

describe('Feature: infrastructure-security', () => {
  it('Property 22: Physical names follow the prefix rule and its single exception (Validates: Requirements 8.5, 13.1)', () => {
    // A single arbitrary that yields (kind, env, name). The name is a chosen
    // prefix (correct, wrong-Environment, wrong-separator, or none) concatenated
    // with a random body, so hyphen placement and length around 48 all vary and
    // fast-check can shrink any counterexample.
    const candidate = fc
      .record({
        kind: fc.constantFrom(...KINDS),
        env: fc.constantFrom(...ENVS),
        body: nameBody,
      })
      .chain(({ kind, env, body }) =>
        fc
          .constantFrom(...candidatePrefixes(env))
          .map((prefix) => ({ kind, env, name: `${prefix}${body}` })),
      );

    fc.assert(
      fc.property(candidate, ({ kind, env, name }) => {
        const shouldAccept = ruleAccepts(kind, name, env);
        if (shouldAccept) {
          expect(checkPhysicalName(kind, name, env)).toBe(name);
        } else {
          expect(() => checkPhysicalName(kind, name, env)).toThrow(RangeError);
        }
      }),
    );
  });
});
