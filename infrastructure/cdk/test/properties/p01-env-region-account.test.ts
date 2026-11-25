// Feature: infrastructure-security, Property 1: Environment, region and account resolution
//
// Property 1 (design "Correctness Properties"; Requirements 8.1, 8.2, 8.3, 8.8):
// `loadConfig` resolves `env`, `region` and `account` from CDK context and the
// process environment exactly by the documented precedence, and rejects every
// value that violates a rule with the matching `ConfigError`.
//
// The rules, re-derived here independently from the requirements so the property
// compares `loadConfig` with a reference it does not share code with:
//   - 8.1 (env): the `env` context value must be `'dev'` or `'demo'`; anything
//     else (including absent) is `SIMTJ_CONFIG_INVALID: env`.
//   - 8.2 (region): region resolves `-c region` > `CDK_DEFAULT_REGION` >
//     `AWS_REGION`; with none of the three it is `SIMTJ_CONFIG_MISSING: region`.
//   - 8.3 (account): account resolves `-c account` > `CDK_DEFAULT_ACCOUNT`; it
//     may be unresolved (`undefined`) and, when present, must be exactly twelve
//     digits, else `SIMTJ_CONFIG_INVALID: account`. The rejected value never
//     appears in the message (8.8).
//   - 8.8 (dev/demo account cross-check): when both the account resolves AND the
//     matching `devAccount`/`demoAccount` is given, they must be equal, else
//     `SIMTJ_CONFIG_INVALID: account`.
//
// The generators drive every branch: `env` in {dev, demo, invalid}; the region
// present or absent across all three sources with different values so precedence
// is observable; the account present, absent or malformed across its two sources;
// and `devAccount`/`demoAccount` present or absent, matching or mismatched. A
// valid env block is supplied underneath so that only env/region/account decide
// the outcome — any other rule would fire first and is kept satisfied.
//
// Validates: Requirements 8.1, 8.2, 8.3, 8.8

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
 * A minimal valid env block that passes every rule on its own, so that the
 * outcome of `loadConfig` is decided solely by env/region/account. Mirrors the
 * `validBlock` helper in `lib/config.test.ts`.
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

/** The two valid deploy Environments plus an invalid sentinel for the env rule. */
const envArb = fc.constantFrom('dev', 'demo', 'invalid');

/** A valid twelve-digit account number. */
const accountDigits = fc
  .array(fc.constantFrom('0', '1', '2', '3', '4', '5', '6', '7', '8', '9'), {
    minLength: 12,
    maxLength: 12,
  })
  .map((d) => d.join(''));

/** A malformed account: anything that is not exactly twelve digits. */
const malformedAccount = fc.oneof(
  fc.constantFrom('12345', '0123456789012', 'abcabcabcabc', '12345678901', '1234567890123'),
  // digits with a stray non-digit so length may be 12 but the pattern fails
  accountDigits.map((d) => `${d.slice(0, 11)}x`),
);

/** Presence of a source value: absent, or a concrete string. */
function sourceArb(valueArb: fc.Arbitrary<string>): fc.Arbitrary<string | undefined> {
  return fc.option(valueArb, { nil: undefined });
}

const regionValue = fc.constantFrom('us-west-2', 'eu-west-1', 'ap-south-1', 'us-east-1');

describe('Feature: infrastructure-security', () => {
  it('Property 1: Environment, region and account resolution (Validates: Requirements 8.1, 8.2, 8.3, 8.8)', () => {
    const scenario = fc.record({
      env: envArb,
      // region sources (each independently present or absent, distinct values so
      // precedence is observable).
      cRegion: sourceArb(regionValue),
      cdkRegion: sourceArb(regionValue),
      awsRegion: sourceArb(regionValue),
      // account sources: a concrete valid account, a malformed one, or absent.
      cAccountKind: fc.constantFrom('valid', 'malformed', 'absent'),
      cAccountValid: accountDigits,
      cAccountMalformed: malformedAccount,
      cdkAccountKind: fc.constantFrom('valid', 'malformed', 'absent'),
      cdkAccountValid: accountDigits,
      cdkAccountMalformed: malformedAccount,
      // dev/demo cross-check accounts, present or absent.
      devAccount: sourceArb(accountDigits),
      demoAccount: sourceArb(accountDigits),
    });

    fc.assert(
      fc.property(scenario, (s) => {
        const envValid = s.env === 'dev' || s.env === 'demo';
        const blockEnv: EnvName = envValid ? (s.env as EnvName) : 'dev';
        const environments = { [blockEnv]: validBlock(blockEnv) };

        // Build the -c override map.
        const top: Record<string, unknown> = { env: s.env };
        if (s.cRegion !== undefined) top['region'] = s.cRegion;

        const cAccount =
          s.cAccountKind === 'valid'
            ? s.cAccountValid
            : s.cAccountKind === 'malformed'
              ? s.cAccountMalformed
              : undefined;
        if (cAccount !== undefined) top['account'] = cAccount;
        if (s.devAccount !== undefined) top['devAccount'] = s.devAccount;
        if (s.demoAccount !== undefined) top['demoAccount'] = s.demoAccount;

        // Build the process environment.
        const procEnv: Record<string, string | undefined> = {};
        if (s.cdkRegion !== undefined) procEnv['CDK_DEFAULT_REGION'] = s.cdkRegion;
        if (s.awsRegion !== undefined) procEnv['AWS_REGION'] = s.awsRegion;
        const cdkAccount =
          s.cdkAccountKind === 'valid'
            ? s.cdkAccountValid
            : s.cdkAccountKind === 'malformed'
              ? s.cdkAccountMalformed
              : undefined;
        if (cdkAccount !== undefined) procEnv['CDK_DEFAULT_ACCOUNT'] = cdkAccount;

        // ---- Independent reference computation ---------------------------------

        // 8.1: env.
        if (!envValid) {
          expectConfigError(() => loadConfig(reader(top, environments), procEnv), 'INVALID', 'env');
          return;
        }

        // 8.2: region precedence -c region > CDK_DEFAULT_REGION > AWS_REGION.
        const expectedRegion = s.cRegion ?? s.cdkRegion ?? s.awsRegion;
        if (expectedRegion === undefined) {
          expectConfigError(
            () => loadConfig(reader(top, environments), procEnv),
            'MISSING',
            'region',
          );
          return;
        }

        // 8.3: account precedence -c account > CDK_DEFAULT_ACCOUNT, may be undefined.
        const rawAccount = cAccount ?? cdkAccount;
        const isTwelveDigits = (v: string): boolean => /^[0-9]{12}$/.test(v);
        if (rawAccount !== undefined && !isTwelveDigits(rawAccount)) {
          const err = expectConfigError(
            () => loadConfig(reader(top, environments), procEnv),
            'INVALID',
            'account',
          );
          // 8.8: the rejected value is never leaked into the message.
          expect(err.message).not.toContain(rawAccount);
          return;
        }

        const expectedAccount = rawAccount; // undefined or a 12-digit string.

        // 8.8: when the account resolves and the matching dev/demo account is set,
        // they must match; otherwise it is INVALID: account.
        if (expectedAccount !== undefined) {
          const expectedCross = blockEnv === 'dev' ? s.devAccount : s.demoAccount;
          if (expectedCross !== undefined && expectedCross !== expectedAccount) {
            expectConfigError(
              () => loadConfig(reader(top, environments), procEnv),
              'INVALID',
              'account',
            );
            return;
          }
        }

        // ---- Success: the resolved config matches the reference ----------------
        const cfg = loadConfig(reader(top, environments), procEnv);
        expect(cfg.env).toBe(blockEnv);
        expect(cfg.region).toBe(expectedRegion);
        expect(cfg.account).toBe(expectedAccount);
      }),
    );
  });
});

/**
 * Assert the thunk throws a `ConfigError` with the given kind and key, and return
 * it so callers can make further assertions on the message.
 */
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
