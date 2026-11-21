// Feature: infrastructure-security, Property 4: Domain names and hosted zone IDs
//
// Property 4 (design "Correctness Properties"; Requirements 21.6, 21.7, 21.19,
// 21.25, 14.54): `loadConfig` accepts the web domain, the web/SES hosted zone
// IDs and the P1 `apiDomainName`/`authDomainName` exactly when each obeys its
// rule, resolves `web.hostedZoneId` by the documented defaulting, and otherwise
// throws `ConfigError` `SIMTJ_CONFIG_INVALID: <key>` for the first failing key.
//
// The rules, re-derived here independently from the requirements so the property
// compares `loadConfig` against a reference it shares no code with:
//   - 21.6 / 21.7 (web domain): `webHostedZoneName` is a valid DNS name (default
//     `forkork.com`), and `webDomainName` is a valid DNS name AND a strict
//     subdomain of that zone name, else `INVALID: webDomainName`.
//   - 21.19 (hosted zone IDs): a hosted zone ID, when present, matches
//     `^Z[A-Z0-9]{1,31}$`, else `INVALID` on its key (`sesHostedZoneId` or
//     `webHostedZoneId`).
//   - 14.54 (web zone defaulting): when `webHostedZoneId` is absent it defaults
//     to `sesHostedZoneId` when that is set, else the `'UNSET'` sentinel; when
//     present it is validated against the zone-ID pattern.
//   - 21.25 (P1 domains): `apiDomainName` and `authDomainName`, when set, are
//     valid DNS names AND strict subdomains of the zone, else `INVALID` on their
//     own key.
//
// Resolution order inside `loadConfig` (first failure wins): webHostedZoneName,
// webDomainName, sesHostedZoneId, webHostedZoneId, then the P1 domains. The
// reference below walks the same order and predicts the first failing key, or a
// success in which `web.hostedZoneId` equals the defaulting result. A valid
// baseline env block underneath keeps every other rule satisfied so only the
// domain and zone keys decide the outcome; `webOrigins` is rebuilt from the
// generated `webDomainName` so it is correct whenever resolution reaches it.
//
// The generators drive every branch: valid and invalid DNS names for the web
// domain and the zone name, strict-subdomain and non-subdomain pairs, valid and
// invalid zone IDs, `sesHostedZoneId`/`webHostedZoneId` present or absent in
// every combination, and the P1 domains absent / valid-subdomain / invalid.
//
// Validates: Requirements 21.6, 21.7, 21.19, 21.25, 14.54

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ConfigError, type ContextReader, type EnvName, loadConfig } from '../../lib/config.js';

/**
 * A `ContextReader` over a top-level `-c` override map plus an `environments`
 * block, exactly as CDK merges `cdk.json` context with `-c key=value` flags: a
 * top-level key wins over the env block. A top-level key set to `undefined` is
 * treated as absent so a single block drives the whole run.
 */
function reader(
  top: Record<string, unknown>,
  environments: Record<string, unknown>,
): ContextReader {
  return {
    tryGetContext(key: string): unknown {
      if (key === 'environments') return environments;
      return top[key];
    },
  };
}

/**
 * A minimal valid env block that passes every rule on its own EXCEPT the domain
 * and zone keys this property drives, which are overridden at the top level.
 * Only one block is ever present, so `assertDistinctWebDomain` never collides.
 */
function baseBlock(): Record<string, unknown> {
  return {
    webHostedZoneName: 'forkork.com',
    // webDomainName and webOrigins are supplied per case at the top level.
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

// ---------------------------------------------------------------------------
// Independent reference predicates (no code shared with lib/config.ts).
// ---------------------------------------------------------------------------

/** A lowercase DNS name of at least two labels (21.6 / 21.7). */
const DNS_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
/** A Route 53 hosted zone ID: `Z` then 1..31 uppercase letters or digits (21.19). */
const HOSTED_ZONE_ID = /^Z[A-Z0-9]{1,31}$/;

/** Is `child` a strict subdomain of `parent`? */
function isStrictSubdomain(child: string, parent: string): boolean {
  return child.length > parent.length && child.endsWith(`.${parent}`);
}

// ---------------------------------------------------------------------------
// Generators.
// ---------------------------------------------------------------------------

/** Malformed DNS names: single label, trailing dot, uppercase, bad characters. */
const invalidDnsName = fc.constantFrom(
  '',
  'forkork',
  'forkork.',
  '.forkork.com',
  'Forkork.com',
  'fork_ork.com',
  'a..b.com',
  '-lead.forkork.com',
  'trail-.forkork.com',
  'http://forkork.com',
);

/** The web domain and the zone name, spanning subdomain and non-subdomain pairs. */
const domainAndZone = fc.oneof(
  // Valid strict subdomains of a valid zone.
  fc.record({
    webDomainName: fc.constantFrom(
      'simtjcity.forkork.com',
      'dev.simtjcity.forkork.com',
      'api.example.org',
    ),
    webHostedZoneName: fc.constant<string | undefined>(undefined), // default forkork.com
  }),
  fc.record({
    webDomainName: fc.constantFrom('a.example.org', 'x.y.example.org'),
    webHostedZoneName: fc.constant<string | undefined>('example.org'),
  }),
  // Valid DNS names that are NOT strict subdomains of the zone.
  fc.record({
    webDomainName: fc.constantFrom('forkork.com', 'other.example.com', 'example.org'),
    webHostedZoneName: fc.constant<string | undefined>('forkork.com'),
  }),
  // Invalid web domain, valid zone.
  fc.record({
    webDomainName: invalidDnsName,
    webHostedZoneName: fc.constant<string | undefined>('forkork.com'),
  }),
  // Invalid zone name (fires first, before the web-domain subdomain check).
  fc.record({
    webDomainName: fc.constantFrom('simtjcity.forkork.com', 'a.b.com'),
    webHostedZoneName: invalidDnsName,
  }),
);

/** Valid hosted zone IDs. */
const validZoneId = fc.constantFrom(
  'Z1',
  'Z2FDTNDATAQYW2',
  'ZABCDEFGHIJKLMNOPQRSTUVWX',
  'Z0123456789',
);
/** Invalid hosted zone IDs. */
const invalidZoneId = fc.constantFrom(
  'z2fdtndataqyw2', // lowercase z
  'A2FDTNDATAQYW2', // not Z-prefixed
  'Z', // nothing after Z
  'Z-ABC', // hyphen not allowed
  `Z${'A'.repeat(32)}`, // 33 chars total, over the 1..31 tail limit
  'Zabc', // lowercase tail
);

/** A hosted zone id source: absent, valid or invalid. */
const zoneIdSource = fc.oneof(
  fc.constant<{ kind: 'absent' }>({ kind: 'absent' }),
  validZoneId.map((v) => ({ kind: 'valid' as const, value: v })),
  invalidZoneId.map((v) => ({ kind: 'invalid' as const, value: v })),
);

/** A P1 domain source: absent, a valid subdomain, or invalid. */
function p1DomainSource(): fc.Arbitrary<{ kind: 'absent' } | { kind: 'set'; value: string }> {
  return fc.oneof(
    fc.constant<{ kind: 'absent' }>({ kind: 'absent' }),
    fc
      .constantFrom('api.simtjcity.forkork.com', 'auth.forkork.com', 'x.example.org')
      .map((value) => ({ kind: 'set' as const, value })),
    invalidDnsName.map((value) => ({ kind: 'set' as const, value })),
    // A valid DNS name that is not a subdomain of the zone.
    fc
      .constantFrom('other.example.com', 'forkork.com')
      .map((value) => ({ kind: 'set' as const, value })),
  );
}

describe('Feature: infrastructure-security', () => {
  it('Property 4: Domain names and hosted zone IDs (Validates: Requirements 21.6, 21.7, 21.19, 21.25, 14.54)', () => {
    const scenario = fc.record({
      env: fc.constantFrom<EnvName>('dev', 'demo'),
      dz: domainAndZone,
      ses: zoneIdSource,
      web: zoneIdSource,
      api: p1DomainSource(),
      auth: p1DomainSource(),
    });

    fc.assert(
      fc.property(scenario, (s) => {
        const { env } = s;
        const environments = { [env]: baseBlock() };

        // Build the -c override map carrying only the keys this property drives.
        // `region` is supplied so the earlier region rule never fires first; the
        // domain and zone keys alone decide the outcome.
        const top: Record<string, unknown> = { env, region: 'us-west-2' };
        if (s.dz.webHostedZoneName !== undefined) top['webHostedZoneName'] = s.dz.webHostedZoneName;
        top['webDomainName'] = s.dz.webDomainName;
        // webOrigins must be exactly the allowed set for the generated domain so
        // it is correct whenever resolution reaches it (after the domain checks).
        top['webOrigins'] =
          env === 'dev'
            ? [`https://${s.dz.webDomainName}`, 'http://localhost:5173']
            : [`https://${s.dz.webDomainName}`];
        if (s.ses.kind !== 'absent') top['sesHostedZoneId'] = s.ses.value;
        if (s.web.kind !== 'absent') top['webHostedZoneId'] = s.web.value;
        if (s.api.kind === 'set') top['apiDomainName'] = s.api.value;
        if (s.auth.kind === 'set') top['authDomainName'] = s.auth.value;

        // ---- Independent reference: predict the first failing key, in order ----
        const zoneName = s.dz.webHostedZoneName ?? 'forkork.com';
        const call = (): unknown => loadConfig(reader(top, environments), {});

        // 1. webHostedZoneName (valid DNS name).
        if (!DNS_NAME.test(zoneName)) {
          expectInvalid(call, 'webHostedZoneName');
          return;
        }
        // 2. webDomainName (valid DNS name AND strict subdomain of the zone).
        if (
          !DNS_NAME.test(s.dz.webDomainName) ||
          !isStrictSubdomain(s.dz.webDomainName, zoneName)
        ) {
          expectInvalid(call, 'webDomainName');
          return;
        }
        // 3. sesHostedZoneId (pattern when present).
        if (s.ses.kind === 'invalid') {
          expectInvalid(call, 'sesHostedZoneId');
          return;
        }
        // 4. webHostedZoneId (pattern when present).
        if (s.web.kind === 'invalid') {
          expectInvalid(call, 'webHostedZoneId');
          return;
        }
        // 5/6. P1 domains (valid DNS name AND strict subdomain, when set).
        if (
          s.api.kind === 'set' &&
          (!DNS_NAME.test(s.api.value) || !isStrictSubdomain(s.api.value, zoneName))
        ) {
          expectInvalid(call, 'apiDomainName');
          return;
        }
        if (
          s.auth.kind === 'set' &&
          (!DNS_NAME.test(s.auth.value) || !isStrictSubdomain(s.auth.value, zoneName))
        ) {
          expectInvalid(call, 'authDomainName');
          return;
        }

        // ---- Success: config accepted; verify the defaulting rule (14.54) ------
        const cfg = loadConfig(reader(top, environments), {});

        const expectedWebZoneId =
          s.web.kind === 'valid' ? s.web.value : s.ses.kind === 'valid' ? s.ses.value : 'UNSET';
        expect(cfg.web.hostedZoneId).toBe(expectedWebZoneId);
        expect(HOSTED_ZONE_ID.test(cfg.web.hostedZoneId) || cfg.web.hostedZoneId === 'UNSET').toBe(
          true,
        );

        expect(cfg.web.domainName).toBe(s.dz.webDomainName);
        expect(cfg.web.hostedZoneName).toBe(zoneName);
        expect(isStrictSubdomain(cfg.web.domainName, cfg.web.hostedZoneName)).toBe(true);

        if (s.api.kind === 'set') {
          expect(cfg.web.apiDomainName).toBe(s.api.value);
        } else {
          expect(cfg.web.apiDomainName).toBeUndefined();
        }
        if (s.auth.kind === 'set') {
          expect(cfg.web.authDomainName).toBe(s.auth.value);
        } else {
          expect(cfg.web.authDomainName).toBeUndefined();
        }
      }),
    );
  });
});

/**
 * Assert the thunk throws `ConfigError` `SIMTJ_CONFIG_INVALID: <key>`, and that
 * the message leaks none of the driven values (21.19: a mistyped id or domain
 * never reaches the message).
 */
function expectInvalid(fn: () => unknown, key: string): void {
  let thrown: unknown;
  try {
    fn();
  } catch (e) {
    thrown = e;
  }
  expect(thrown).toBeInstanceOf(ConfigError);
  const err = thrown as ConfigError;
  expect(err.kind).toBe('INVALID');
  expect(err.key).toBe(key);
  expect(err.message).toBe(`SIMTJ_CONFIG_INVALID: ${key}`);
}
