// Feature: infrastructure-security, Property 2: Missing required keys are named
//
// Property 2 (design "Correctness Properties"; Requirements 5.3, 14.19):
// starting from an otherwise-valid `environments.<env>` block, removing any one
// required key makes `loadConfig` throw a `ConfigError` whose message names that
// key — exactly `SIMTJ_CONFIG_<KIND>: <key>` with the key's documented KIND —
// and whose message leaks none of the committed context values (no domain name,
// email address, repository slug, Bedrock ARN, tile style URL or attribution
// string that the block carried). Requirement 5.3 fixes the message grammar to
// the stable code plus the key name; 14.19 forbids the rejected configuration
// value from reaching the message, so a mistyped secret never lands in CI logs.
//
// Required keys and their KIND-when-absent, re-derived independently here from
// `lib/config.ts`'s resolution rules so this property does not share the
// expected outcome with the code under test:
//
//   - webDomainName   INVALID  — `asString(undefined, 'webDomainName')` rejects a
//                                non-string before the DNS/subdomain checks.
//   - webOrigins      MISSING  — `resolveWebOrigins(undefined, …)` throws MISSING
//                                when the list is absent.
//   - monthlyBudgetUsd MISSING — an absent budget is MISSING (a non-positive one
//                                would be INVALID, but absence is the case here).
//   - alertEmails     MISSING  — `resolveAlertEmails(undefined)` throws MISSING
//                                for an absent (or empty) list.
//   - bedrockModelArns INVALID — `resolveBedrock(undefined)` throws INVALID for
//                                an absent list.
//   - tileStyleUrl    INVALID  — `asString(undefined, 'tileStyleUrl')` rejects a
//                                non-string before the https check.
//   - tileAttribution INVALID  — `asString(undefined, 'tileAttribution')` rejects
//                                a non-string.
//
// Each rule fires in source order, and every other required key stays present
// and valid, so removing exactly one key makes that key's own rule the first to
// fail — the failure names the removed key, never an earlier or later one.
//
// `region` is resolved from the process environment / `-c` rather than the env
// block, so it is not a block key this property removes; its MISSING path is
// covered by Property 1.
//
// Validates: Requirements 5.3, 14.19

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ConfigError, type ContextReader, type EnvName, loadConfig } from '../../lib/config.js';

/**
 * A `ContextReader` over a top-level `-c` override map plus an `environments`
 * block, exactly as CDK merges `cdk.json` context with `-c key=value` flags: a
 * top-level key wins over the env block. Same shape as `lib/config.test.ts`.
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

/**
 * A minimal valid env block that passes every rule on its own. Mirrors the
 * `validBlock` helper in `lib/config.test.ts`. Every string value it carries is
 * a candidate for leaking into an error message, so the property asserts that
 * none of them appears there.
 */
function validBlock(env: EnvName): Record<string, unknown> {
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
    bedrockModelArns: ['arn:aws:bedrock:us-west-2:000000000000:inference-profile/claude-sonnet'],
    tileStyleUrl: 'https://api.maptiler.com/maps/streets-v2/style.json',
    tileAttribution: '© MapTiler © OpenStreetMap contributors',
    iotLoggingOwner: 'demo',
    githubRepo: 'forkork/simtjcity',
    githubOwnerId: 60020693,
    githubRepoId: 1440599644,
  };
}

/** The documented KIND for each required block key when it is absent. */
const REQUIRED_KEYS: ReadonlyArray<{ key: string; kind: 'INVALID' | 'MISSING' }> = [
  { key: 'webDomainName', kind: 'INVALID' },
  { key: 'webOrigins', kind: 'MISSING' },
  { key: 'monthlyBudgetUsd', kind: 'MISSING' },
  { key: 'alertEmails', kind: 'MISSING' },
  { key: 'bedrockModelArns', kind: 'INVALID' },
  { key: 'tileStyleUrl', kind: 'INVALID' },
  { key: 'tileAttribution', kind: 'INVALID' },
];

const ENVS: readonly EnvName[] = ['dev', 'demo'];

/**
 * Every leaf string value reachable in a block, collected so the property can
 * assert that none of them appears in the thrown message (14.19). Strings of
 * length 0 or 1 are dropped: a single character ("©" or a digit) occurs
 * incidentally and is not what "leaking the value" means.
 */
function committedStringValues(block: Record<string, unknown>): string[] {
  const out: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      if (value.length > 1) out.push(value);
    } else if (Array.isArray(value)) {
      for (const item of value) walk(item);
    } else if (value !== null && typeof value === 'object') {
      for (const item of Object.values(value)) walk(item);
    }
  };
  walk(block);
  return out;
}

describe('Feature: infrastructure-security', () => {
  it('Property 2: Missing required keys are named (Validates: Requirements 5.3, 14.19)', () => {
    const scenario = fc.record({
      env: fc.constantFrom(...ENVS),
      removed: fc.constantFrom(...REQUIRED_KEYS),
    });

    fc.assert(
      fc.property(scenario, ({ env, removed }) => {
        const full = validBlock(env);
        const leakCandidates = committedStringValues(full);

        // Rebuild the block without exactly one required key; every other key
        // stays valid, so this key's own rule is the first to fail.
        const block = Object.fromEntries(
          Object.entries(full).filter(([key]) => key !== removed.key),
        );

        let thrown: unknown;
        try {
          loadConfig(reader({ env, region: 'us-west-2' }, { [env]: block }), {});
        } catch (e) {
          thrown = e;
        }

        // The failure is a ConfigError that names the removed key with its KIND.
        expect(thrown).toBeInstanceOf(ConfigError);
        const err = thrown as ConfigError;
        expect(err.kind).toBe(removed.kind);
        expect(err.key).toBe(removed.key);
        expect(err.message).toBe(`SIMTJ_CONFIG_${removed.kind}: ${removed.key}`);

        // 14.19: the message leaks none of the committed context values —
        // especially the domain names, email, repo slug, ARN, style URL and
        // attribution string the block carried.
        for (const value of leakCandidates) {
          expect(err.message).not.toContain(value);
        }
      }),
    );
  });
});
