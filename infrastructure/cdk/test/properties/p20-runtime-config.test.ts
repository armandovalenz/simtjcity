// Feature: infrastructure-security, Property 20: Runtime_Config has exactly the declared fields
//
// Property 20 (design "Correctness Properties"; Requirements 21.16, 21.23,
// 21.26): `buildRuntimeConfig` produces an object whose keys are exactly the
// IS-8 field set — `envName`, `apiBaseUrl`, `cognitoRegion`,
// `cognitoUserPoolId`, `cognitoClientId`, `cognitoDomain`, `iotEndpoint`,
// `tileStyleUrl`, `tileApiKey`, `tileAttribution`, `fallbackMode`,
// `emailSandbox` — plus `terrainSourceUrl` if and only if
// `cfg.tiles.terrainSourceUrl` is set, and never an `apiUrl` key (21.16). The
// two derived fields follow their documented rules: `apiBaseUrl` is
// `https://<apiDomainName>` when the P1 custom domain is set and otherwise the
// supplied execute-api base URL (21.23), and `cognitoDomain` is
// `https://<authDomainName>` when set and otherwise
// `https://<prefix>.auth.<region>.amazoncognito.com`. `cognitoRegion` is
// `cfg.region`. The `terrainSourceUrl` acceptance half (21.26) is exercised
// against `loadConfig`: a valid https `terrainSourceUrl` flows through into the
// runtime config, and when the key is unset the field is absent.
//
// The reference below is INDEPENDENT of lib/runtime-config.ts: it recomputes the
// expected key set and every derived value directly from the generated inputs
// and the frozen `InfraConfig`, so the property compares the implementation
// against a predicate it shares no code with.
//
// Generators drive every branch: `apiDomainName` and `authDomainName` present or
// absent, `terrainSourceUrl` present (a valid https URL) or absent, and varied
// input values for the stack-output fields (execute-api base URL, Cognito pool
// and client ids, IoT endpoint, fallback mode, region, auth prefix, env).
//
// Validates: Requirements 21.16, 21.23, 21.26

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { type ContextReader, type EnvName, loadConfig } from '../../lib/config.js';
import {
  buildRuntimeConfig,
  type FallbackMode,
  type RuntimeConfigInputs,
} from '../../lib/runtime-config.js';

/**
 * A `ContextReader` over a top-level `-c` override map plus an `environments`
 * block: a top-level key wins over the env block, matching how CDK merges
 * `cdk.json` context with `-c key=value` flags.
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
 * A minimal valid env block that passes every `loadConfig` rule on its own. The
 * per-case overrides (env, region, the P1 domains, terrainSourceUrl and the auth
 * prefix) are applied at the top level so only the fields this property drives
 * change the outcome. Only one block is ever present, so the distinct-web-domain
 * rule never collides.
 */
function validBlock(): Record<string, unknown> {
  return {
    webHostedZoneName: 'forkork.com',
    webDomainName: 'simtjcity.forkork.com',
    // webOrigins is supplied per case at the top level: it must be exactly the
    // allowed set for the env (dev also carries http://localhost:5173).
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
// Independent reference: the exact IS-8 key set (sorted). `terrainSourceUrl` is
// appended per case. There is deliberately no `apiUrl`.
// ---------------------------------------------------------------------------

const IS8_KEYS = [
  'apiBaseUrl',
  'cognitoClientId',
  'cognitoDomain',
  'cognitoRegion',
  'cognitoUserPoolId',
  'emailSandbox',
  'envName',
  'fallbackMode',
  'iotEndpoint',
  'tileApiKey',
  'tileAttribution',
  'tileStyleUrl',
] as const;

// ---------------------------------------------------------------------------
// Generators.
// ---------------------------------------------------------------------------

/** A P1 domain source: absent, or a valid strict subdomain of `forkork.com`. */
const p1Domain = fc.oneof(
  fc.constant<{ kind: 'absent' }>({ kind: 'absent' }),
  fc
    .constantFrom('api.simtjcity.forkork.com', 'auth.simtjcity.forkork.com', 'x.forkork.com')
    .map((value) => ({ kind: 'set' as const, value })),
);

/** A terrain source: absent, or a valid absolute https URL. */
const terrainSource = fc.oneof(
  fc.constant<{ kind: 'absent' }>({ kind: 'absent' }),
  fc
    .constantFrom(
      'https://terrain.example.org/dem/{z}/{x}/{y}.png',
      'https://api.maptiler.com/tiles/terrain-rgb/tiles.json',
      'https://dem.forkork.com/v1/terrain',
    )
    .map((value) => ({ kind: 'set' as const, value })),
);

/** A lowercase auth domain prefix label free of the forbidden substrings. */
const authPrefix = fc.constantFrom('simtj-dev-auth', 'simtj-demo-auth', 'simtjcity-login');

/** The stack-output values handed to `buildRuntimeConfig`. */
const outputs = fc.record({
  executeApiBaseUrl: fc.constantFrom(
    'https://abc123.execute-api.us-west-2.amazonaws.com',
    'https://def456.execute-api.eu-central-1.amazonaws.com',
  ),
  cognitoUserPoolId: fc.constantFrom('us-west-2_AbCdEf123', 'eu-central-1_ZzZz99'),
  cognitoClientId: fc.constantFrom('1h57kf5cpq17m0eml12example', '7a0b1c2d3e4f5g6h7example'),
  iotEndpoint: fc.constantFrom(
    'a1b2c3d4e5f6-ats.iot.us-west-2.amazonaws.com',
    'z9y8x7w6-ats.iot.eu-central-1.amazonaws.com',
  ),
  fallbackMode: fc.constantFrom<FallbackMode>('off', 'precomputed'),
});

describe('Feature: infrastructure-security', () => {
  it('Property 20: Runtime_Config has exactly the declared fields (Validates: Requirements 21.16, 21.23, 21.26)', () => {
    const scenario = fc.record({
      env: fc.constantFrom<EnvName>('dev', 'demo'),
      region: fc.constantFrom('us-west-2', 'eu-central-1'),
      authPrefix,
      api: p1Domain,
      auth: p1Domain,
      terrain: terrainSource,
      out: outputs,
    });

    fc.assert(
      fc.property(scenario, (s) => {
        // ---- Build a realistic frozen InfraConfig via loadConfig ----
        const top: Record<string, unknown> = {
          env: s.env,
          region: s.region,
          authDomainPrefix: s.authPrefix,
        };
        top['webOrigins'] =
          s.env === 'dev'
            ? ['https://simtjcity.forkork.com', 'http://localhost:5173']
            : ['https://simtjcity.forkork.com'];
        if (s.api.kind === 'set') top['apiDomainName'] = s.api.value;
        if (s.auth.kind === 'set') top['authDomainName'] = s.auth.value;
        if (s.terrain.kind === 'set') top['terrainSourceUrl'] = s.terrain.value;

        const cfg = loadConfig(reader(top, { [s.env]: validBlock() }), {});

        // terrainSourceUrl acceptance half (21.26): a valid https URL flows into
        // the config; when unset the field is absent on the config too.
        if (s.terrain.kind === 'set') {
          expect(cfg.tiles.terrainSourceUrl).toBe(s.terrain.value);
        } else {
          expect(cfg.tiles.terrainSourceUrl).toBeUndefined();
        }

        const inputs: RuntimeConfigInputs = {
          executeApiBaseUrl: s.out.executeApiBaseUrl,
          cognitoUserPoolId: s.out.cognitoUserPoolId,
          cognitoClientId: s.out.cognitoClientId,
          iotEndpoint: s.out.iotEndpoint,
          fallbackMode: s.out.fallbackMode,
        };

        const rc = buildRuntimeConfig(cfg, inputs);

        // ---- Exact key set (21.16). No apiUrl; terrainSourceUrl iff set. ----
        const expectedKeys: string[] = [...IS8_KEYS];
        if (s.terrain.kind === 'set') expectedKeys.push('terrainSourceUrl');
        expectedKeys.sort();

        expect(Object.keys(rc).sort()).toEqual(expectedKeys);
        expect('apiUrl' in rc).toBe(false);

        // ---- Derived apiBaseUrl (21.23) ----
        const expectedApiBaseUrl =
          s.api.kind === 'set' ? `https://${s.api.value}` : s.out.executeApiBaseUrl;
        expect(rc.apiBaseUrl).toBe(expectedApiBaseUrl);

        // ---- Derived cognitoDomain ----
        const expectedCognitoDomain =
          s.auth.kind === 'set'
            ? `https://${s.auth.value}`
            : `https://${s.authPrefix}.auth.${s.region}.amazoncognito.com`;
        expect(rc.cognitoDomain).toBe(expectedCognitoDomain);

        // ---- cognitoRegion is the resolved region ----
        expect(rc.cognitoRegion).toBe(s.region);

        // ---- Fields taken verbatim from cfg / inputs ----
        expect(rc.envName).toBe(s.env);
        expect(rc.cognitoUserPoolId).toBe(s.out.cognitoUserPoolId);
        expect(rc.cognitoClientId).toBe(s.out.cognitoClientId);
        expect(rc.iotEndpoint).toBe(s.out.iotEndpoint);
        expect(rc.tileStyleUrl).toBe(cfg.tiles.styleUrl);
        expect(rc.tileApiKey).toBe(cfg.tiles.apiKey);
        expect(rc.tileAttribution).toBe(cfg.tiles.attribution);
        expect(rc.fallbackMode).toBe(s.out.fallbackMode);
        expect(rc.emailSandbox).toBe(cfg.ses.emailSandbox);

        // ---- terrainSourceUrl present iff cfg has it (21.16, 21.26) ----
        if (s.terrain.kind === 'set') {
          expect(rc.terrainSourceUrl).toBe(s.terrain.value);
        } else {
          expect(rc.terrainSourceUrl).toBeUndefined();
        }
      }),
    );
  });
});

describe('Feature: infrastructure-security (demoPasswordLogin, ADR-016)', () => {
  const inputs: RuntimeConfigInputs = {
    executeApiBaseUrl: 'https://abc123.execute-api.us-west-2.amazonaws.com',
    cognitoUserPoolId: 'us-west-2_AbCdEf123',
    cognitoClientId: '1h57kf5cpq17m0eml12example',
    iotEndpoint: 'a1b2c3d4e5f6-ats.iot.us-west-2.amazonaws.com',
    fallbackMode: 'off',
  };
  const build = (env: EnvName, extra: Record<string, unknown>) =>
    buildRuntimeConfig(
      loadConfig(
        reader(
          {
            env,
            region: 'us-west-2',
            webOrigins:
              env === 'dev'
                ? ['https://simtjcity.forkork.com', 'http://localhost:5173']
                : ['https://simtjcity.forkork.com'],
            ...extra,
          },
          { [env]: validBlock() },
        ),
        {},
      ),
      inputs,
    );
  it('emits demoPasswordLogin: true only when the flag is set (dev)', () => {
    expect(build('dev', { demoPasswordLogin: true }).demoPasswordLogin).toBe(true);
  });
  it('omits the key when the flag is unset, in dev and demo', () => {
    expect(build('dev', {})).not.toHaveProperty('demoPasswordLogin');
    expect(build('demo', {})).not.toHaveProperty('demoPasswordLogin');
  });
});
