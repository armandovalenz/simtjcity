// Feature: infrastructure-security, task 3.12 — configuration example tests.
//
// Example-based (not property) coverage of `loadConfig`. Two halves:
//
//   1. Happy path: the committed `cdk.json` loads for `dev` and `demo` with the
//      region supplied by the test as a `-c region=us-west-2`-style top-level
//      override (there is no literal region anywhere in `lib/**`), with no
//      hosted zone IDs and no `tileApiKey`, both of which resolve to `UNSET`.
//
//   2. One example per error message in the design "CDK context keys" table,
//      each asserting the exact `SIMTJ_CONFIG_*` string, plus the
//      `terrainSourceUrl` acceptance/rejection examples (`http:`, relative,
//      `javascript:`, embedded credentials rejected; `HTTPS:` accepted).
//
// The property tests (p01–p07) cover these rules across generated inputs; this
// file pins one concrete, readable example per message so a regression in any
// single rule names the exact key it broke. It does not duplicate the generated
// coverage — it anchors it.
//
// _Requirements: 1.3, 5.3, 8.1, 8.2, 14.56, 21.18, 21.19, 21.26_

import { describe, expect, it } from 'vitest';

import cdkJson from '../cdk.json' with { type: 'json' };
import { ConfigError, type ContextReader, type EnvName, loadConfig } from '../lib/config.js';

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

/** The committed `environments` block from the real `cdk.json`. */
const COMMITTED = (cdkJson as { context: { environments: Record<string, unknown> } }).context
  .environments;

/**
 * A minimal valid env block that passes every rule on its own, so each error
 * case below overrides exactly one key and keeps the rest valid — the asserted
 * failure is then the one the test introduced, not an unrelated earlier rule.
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

/** Load the committed config for `env` with region supplied as a `-c` override. */
function loadCommitted(env: EnvName) {
  return loadConfig(reader({ env, region: 'us-west-2' }, COMMITTED), {});
}

/** Load a single-env fixture built from `validBlock` plus `overrides`. */
function loadWith(
  env: EnvName,
  overrides: Record<string, unknown>,
  top: Record<string, unknown> = {},
) {
  const block = { ...validBlock(env), ...overrides };
  return loadConfig(reader({ env, region: 'us-west-2', ...top }, { [env]: block }), {});
}

/** Assert that building `env` with `overrides` throws exactly `message`. */
function expectError(
  env: EnvName,
  overrides: Record<string, unknown>,
  message: string,
  top: Record<string, unknown> = {},
): void {
  expect(() => loadWith(env, overrides, top)).toThrow(message);
}

// ---------------------------------------------------------------------------
// 1. Happy path — committed cdk.json, both Environments
// ---------------------------------------------------------------------------

describe('loadConfig example — committed cdk.json happy path', () => {
  it('loads dev with region via -c, UNSET hosted zone IDs and UNSET tileApiKey', () => {
    const cfg = loadCommitted('dev');

    expect(cfg.env).toBe('dev');
    expect(cfg.region).toBe('us-west-2');
    expect(cfg.web.hostedZoneId).toBe('UNSET');
    expect(cfg.tiles.apiKey).toBe('UNSET');
    expect(cfg.ses.mode.kind).toBe('DOMAIN_CREATE');
  });

  it('loads demo with region via -c, UNSET hosted zone IDs and UNSET tileApiKey', () => {
    const cfg = loadCommitted('demo');

    expect(cfg.env).toBe('demo');
    expect(cfg.region).toBe('us-west-2');
    expect(cfg.web.hostedZoneId).toBe('UNSET');
    expect(cfg.tiles.apiKey).toBe('UNSET');
    expect(cfg.web.origins).toEqual(['https://simtjcity.forkork.com']);
  });

  it('carries no literal region in the loaded config beyond the -c-supplied one', () => {
    // The committed cdk.json supplies no region; it comes only from the test's
    // `-c region=us-west-2`. Without it, resolution reports MISSING.
    expect(() => loadConfig(reader({ env: 'dev' }, COMMITTED), {})).toThrow(
      'SIMTJ_CONFIG_MISSING: region',
    );
  });
});

// ---------------------------------------------------------------------------
// 2. One example per error message in the design "CDK context keys" table
// ---------------------------------------------------------------------------

describe('loadConfig example — one case per CDK-context-keys error message', () => {
  it('env — other or missing value', () => {
    expect(() => loadConfig(reader({ env: 'prod', region: 'us-west-2' }, COMMITTED), {})).toThrow(
      'SIMTJ_CONFIG_INVALID: env',
    );
    expect(() => loadConfig(reader({ region: 'us-west-2' }, COMMITTED), {})).toThrow(
      'SIMTJ_CONFIG_INVALID: env',
    );
  });

  it('region — no source set', () => {
    expect(() => loadConfig(reader({ env: 'dev' }, COMMITTED), {})).toThrow(
      'SIMTJ_CONFIG_MISSING: region',
    );
  });

  it('account — not 12 digits', () => {
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2', account: '12345' }, COMMITTED), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: account');
  });

  it('account — resolved account differs from the per-env account', () => {
    expect(() =>
      loadWith('dev', { devAccount: '111111111111' }, { account: '222222222222' }),
    ).toThrow('SIMTJ_CONFIG_INVALID: account');
  });

  it('webDomainName — not a strict subdomain of the zone', () => {
    expectError('dev', { webDomainName: 'forkork.com' }, 'SIMTJ_CONFIG_INVALID: webDomainName');
  });

  it('webHostedZoneName — not a lowercase DNS name', () => {
    // An uppercase label is not a lowercase DNS name; the web domain is still a
    // strict subdomain of it, so the zone-name rule fires first.
    expectError(
      'dev',
      { webHostedZoneName: 'ForKork.com', webDomainName: 'dev.simtjcity.ForKork.com' },
      'SIMTJ_CONFIG_INVALID: webHostedZoneName',
    );
  });

  it('webHostedZoneId — set but not the Z-prefixed pattern', () => {
    expectError(
      'dev',
      { webHostedZoneId: 'not-a-zone-id' },
      'SIMTJ_CONFIG_INVALID: webHostedZoneId',
    );
  });

  it('webOrigins — contains a wildcard', () => {
    expectError(
      'dev',
      { webOrigins: ['https://dev.simtjcity.forkork.com', '*'] },
      'SIMTJ_CONFIG_INVALID: webOrigins',
    );
  });

  it('apiDomainName — not a strict subdomain of the zone', () => {
    expectError('dev', { apiDomainName: 'api.example.com' }, 'SIMTJ_CONFIG_INVALID: apiDomainName');
  });

  it('authDomainName — not a strict subdomain of the zone', () => {
    expectError(
      'dev',
      { authDomainName: 'auth.example.com' },
      'SIMTJ_CONFIG_INVALID: authDomainName',
    );
  });

  it('authDomainPrefix — contains a reserved word', () => {
    expectError(
      'dev',
      { authDomainPrefix: 'simtj-cognito' },
      'SIMTJ_CONFIG_INVALID: authDomainPrefix',
    );
  });

  it('authCallbackPath — does not start with a slash', () => {
    expectError(
      'dev',
      { authCallbackPath: 'auth/callback' },
      'SIMTJ_CONFIG_INVALID: authCallbackPath',
    );
  });

  it('authLogoutPath — contains a query string', () => {
    expectError(
      'dev',
      { authLogoutPath: '/signed-out?x=1' },
      'SIMTJ_CONFIG_INVALID: authLogoutPath',
    );
  });

  it('refreshTokenValidityHours — outside 1..720', () => {
    expectError(
      'dev',
      { refreshTokenValidityHours: 0 },
      'SIMTJ_CONFIG_INVALID: refreshTokenValidityHours',
    );
  });

  it('sesSenderDomain — not a lowercase DNS name', () => {
    expectError(
      'dev',
      { sesSenderDomain: 'not_a_domain' },
      'SIMTJ_CONFIG_INVALID: sesSenderDomain',
    );
  });

  it('sesSenderLocalPart — invalid characters', () => {
    expectError(
      'dev',
      { sesSenderLocalPart: 'no reply' },
      'SIMTJ_CONFIG_INVALID: sesSenderLocalPart',
    );
  });

  it('sesSenderEmail — missing when no domain is set', () => {
    const block: Record<string, unknown> = { ...validBlock('dev') };
    delete block['sesSenderDomain'];
    delete block['sesSenderLocalPart'];
    delete block['sesExistingIdentity'];
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_MISSING: sesSenderEmail');
  });

  it('sesSenderEmail — set but malformed when no domain is set', () => {
    const block: Record<string, unknown> = { ...validBlock('dev'), sesSenderEmail: 'not-an-email' };
    delete block['sesSenderDomain'];
    delete block['sesSenderLocalPart'];
    delete block['sesExistingIdentity'];
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: sesSenderEmail');
  });

  it('sesExistingIdentity — non-boolean value', () => {
    expectError(
      'dev',
      { sesExistingIdentity: 'maybe' },
      'SIMTJ_CONFIG_INVALID: sesExistingIdentity',
    );
  });

  it('sesHostedZoneId — set but not the Z-prefixed pattern', () => {
    expectError('dev', { sesHostedZoneId: 'zone123' }, 'SIMTJ_CONFIG_INVALID: sesHostedZoneId');
  });

  it('sesDailySendAlarmThreshold — below 1', () => {
    expectError(
      'dev',
      { sesDailySendAlarmThreshold: 0 },
      'SIMTJ_CONFIG_INVALID: sesDailySendAlarmThreshold',
    );
  });

  it('monthlyBudgetUsd — missing', () => {
    const block: Record<string, unknown> = { ...validBlock('dev') };
    delete block['monthlyBudgetUsd'];
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_MISSING: monthlyBudgetUsd');
  });

  it('monthlyBudgetUsd — non-positive', () => {
    expectError('dev', { monthlyBudgetUsd: 0 }, 'SIMTJ_CONFIG_INVALID: monthlyBudgetUsd');
  });

  it('alertEmails — missing or empty', () => {
    expectError('dev', { alertEmails: [] }, 'SIMTJ_CONFIG_MISSING: alertEmails');
  });

  it('alertEmails — malformed entry', () => {
    expectError('dev', { alertEmails: ['not-an-email'] }, 'SIMTJ_CONFIG_INVALID: alertEmails');
  });

  it('bedrockModelArns — no inference-profile ARN', () => {
    expectError(
      'dev',
      { bedrockModelArns: ['arn:aws:bedrock:us-west-2::foundation-model/claude'] },
      'SIMTJ_CONFIG_INVALID: bedrockModelArns',
    );
  });

  it('sumoImageDigest — not a sha256 digest', () => {
    expectError('dev', { sumoImageDigest: 'latest' }, 'SIMTJ_CONFIG_INVALID: sumoImageDigest');
  });

  it('planningImageDigest — not a sha256 digest', () => {
    expectError('dev', { planningImageDigest: 'v1' }, 'SIMTJ_CONFIG_INVALID: planningImageDigest');
  });

  it('evaluationImageDigest — not a sha256 digest', () => {
    expectError(
      'dev',
      { evaluationImageDigest: 'v1' },
      'SIMTJ_CONFIG_INVALID: evaluationImageDigest',
    );
  });

  it('runTaskTimeoutSeconds — below the minimum', () => {
    expectError(
      'dev',
      { runTaskTimeoutSeconds: 10 },
      'SIMTJ_CONFIG_INVALID: runTaskTimeoutSeconds',
    );
  });

  it('sumoCpu — above 4096', () => {
    expectError('dev', { sumoCpu: 8192 }, 'SIMTJ_CONFIG_INVALID: sumoCpu');
  });

  it('sumoMemoryMiB — invalid Fargate pair', () => {
    expectError(
      'dev',
      { sumoCpu: 2048, sumoMemoryMiB: 512 },
      'SIMTJ_CONFIG_INVALID: sumoMemoryMiB',
    );
  });

  it('prepCpu — above 4096', () => {
    expectError('dev', { prepCpu: 8192 }, 'SIMTJ_CONFIG_INVALID: prepCpu');
  });

  it('prepMemoryMiB — invalid Fargate pair', () => {
    expectError(
      'dev',
      { prepCpu: 1024, prepMemoryMiB: 512 },
      'SIMTJ_CONFIG_INVALID: prepMemoryMiB',
    );
  });

  it('limits — unknown limit name', () => {
    expectError(
      'dev',
      { limits: { notARealLimit: 5 } },
      'SIMTJ_CONFIG_INVALID: limits.notARealLimit',
    );
  });

  it('limits.maxProjectDeletionSeconds — above projectDeleteTimeoutSeconds (IS-15)', () => {
    expectError(
      'dev',
      { projectDeleteTimeoutSeconds: 120, limits: { maxProjectDeletionSeconds: 300 } },
      'SIMTJ_CONFIG_INVALID: limits.maxProjectDeletionSeconds',
    );
  });

  it('projectDeleteTimeoutSeconds — outside 60..900', () => {
    expectError(
      'dev',
      { projectDeleteTimeoutSeconds: 10 },
      'SIMTJ_CONFIG_INVALID: projectDeleteTimeoutSeconds',
    );
  });

  it('devLogLevel — other value', () => {
    expectError('dev', { devLogLevel: 'TRACE' }, 'SIMTJ_CONFIG_INVALID: devLogLevel');
  });

  it('tileStyleUrl — not https', () => {
    expectError(
      'dev',
      { tileStyleUrl: 'http://api.maptiler.com/x' },
      'SIMTJ_CONFIG_INVALID: tileStyleUrl',
    );
  });

  it('transitCatalogVersion — malformed value', () => {
    expectError(
      'dev',
      { transitCatalogVersion: 'transit-catalog-XYZ' },
      'SIMTJ_CONFIG_INVALID: transitCatalogVersion',
    );
  });
  it('transitStopCatalogVersion — malformed value', () => {
    expectError(
      'dev',
      { transitStopCatalogVersion: 'transit-stops-XYZ' },
      'SIMTJ_CONFIG_INVALID: transitStopCatalogVersion',
    );
  });
  it('transitStopCatalogVersion — set without transitCatalogVersion', () => {
    expectError(
      'demo',
      { transitStopCatalogVersion: 'transit-stops-bfc0fedfb205' },
      'SIMTJ_CONFIG_INVALID: transitStopCatalogVersion',
    );
  });
  it('githubRepo — malformed slug', () => {
    expectError('dev', { githubRepo: 'not-a-slug' }, 'SIMTJ_CONFIG_INVALID: githubRepo');
  });

  it('iotLoggingOwner — other value', () => {
    expectError('dev', { iotLoggingOwner: 'both' }, 'SIMTJ_CONFIG_INVALID: iotLoggingOwner');
  });
});

// ---------------------------------------------------------------------------
// terrainSourceUrl acceptance and rejection examples (21.26)
// ---------------------------------------------------------------------------

describe('loadConfig example — terrainSourceUrl', () => {
  it('accepts an absolute https URL and keeps it in tiles.terrainSourceUrl', () => {
    const cfg = loadWith('dev', { terrainSourceUrl: 'https://tiles.example.com/terrain' });
    expect(cfg.tiles.terrainSourceUrl).toBe('https://tiles.example.com/terrain');
  });

  it('accepts a mixed-case HTTPS scheme', () => {
    const cfg = loadWith('dev', { terrainSourceUrl: 'HTTPS://tiles.example.com/terrain' });
    expect(cfg.tiles.terrainSourceUrl).toBe('HTTPS://tiles.example.com/terrain');
  });

  it.each([
    ['http scheme', 'http://tiles.example.com'],
    ['relative path', '/relative/terrain'],
    ['javascript scheme', 'javascript:alert(1)'],
    ['embedded credentials', 'https://user:pass@tiles.example.com'],
  ])('rejects %s with SIMTJ_CONFIG_INVALID: terrainSourceUrl', (_label, value) => {
    expectError('dev', { terrainSourceUrl: value }, 'SIMTJ_CONFIG_INVALID: terrainSourceUrl');
  });
});

// ---------------------------------------------------------------------------
// The thrown error never leaks the rejected value (5.3 / 14.19)
// ---------------------------------------------------------------------------

describe('loadConfig example — rejected value never reaches the message', () => {
  it('omits the mistyped account number from the error message', () => {
    let err: unknown;
    try {
      loadConfig(
        reader({ env: 'dev', region: 'us-west-2', account: '12345secret' }, COMMITTED),
        {},
      );
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as ConfigError).message).toBe('SIMTJ_CONFIG_INVALID: account');
    expect((err as ConfigError).message).not.toContain('12345secret');
  });
});

// ---------------------------------------------------------------------------
// demoPasswordLogin — dev-only flag (ADR-016)
// ---------------------------------------------------------------------------

describe('loadConfig example — demoPasswordLogin', () => {
  it('defaults to false in dev and demo', () => {
    expect(loadWith('dev', {}).auth.demoPasswordLogin).toBe(false);
    expect(loadWith('demo', {}).auth.demoPasswordLogin).toBe(false);
  });
  it('is accepted in dev', () => {
    expect(loadWith('dev', { demoPasswordLogin: true }).auth.demoPasswordLogin).toBe(true);
  });
  it('is rejected in demo with SIMTJ_CONFIG_INVALID: demoPasswordLogin', () => {
    expectError('demo', { demoPasswordLogin: true }, 'SIMTJ_CONFIG_INVALID: demoPasswordLogin');
  });
  it('is on in committed dev cdk.json and absent from committed demo', () => {
    const committed = cdkJson.context.environments as Record<string, Record<string, unknown>>;
    expect(committed['dev']?.['demoPasswordLogin']).toBe(true);
    expect(committed['demo']).not.toHaveProperty('demoPasswordLogin');
  });
});

// ---------------------------------------------------------------------------
// spinDelegationEnabled — Spín delegation flag (IR-049)
// ---------------------------------------------------------------------------

describe('loadConfig example — spinDelegationEnabled', () => {
  it('defaults to false in dev and demo', () => {
    expect(loadWith('dev', {}).spinDelegationEnabled).toBe(false);
    expect(loadWith('demo', {}).spinDelegationEnabled).toBe(false);
  });
  it('can be turned on per environment', () => {
    expect(loadWith('dev', { spinDelegationEnabled: true }).spinDelegationEnabled).toBe(true);
  });
  it('is on in committed dev and off in committed demo cdk.json', () => {
    const committed = cdkJson.context.environments as Record<string, Record<string, unknown>>;
    expect(committed['dev']?.['spinDelegationEnabled']).toBe(true);
    expect(committed['demo']?.['spinDelegationEnabled']).toBe(false);
  });
});
