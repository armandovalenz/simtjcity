import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import cdkJson from '../cdk.json' with { type: 'json' };
import {
  ConfigError,
  type ContextReader,
  type EnvName,
  loadConfig,
  resolveBedrock,
  resolveTerrainSourceUrl,
  validateWebOrigins,
} from './config.js';

/**
 * A `ContextReader` over a top-level `-c` override map plus an `environments`
 * block, exactly as CDK merges `cdk.json` context with `-c key=value` flags:
 * a top-level key wins over the env block.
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

/** A minimal valid env block that passes every rule on its own. */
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

describe('loadConfig — UNSET placeholders from the deploy workflow', () => {
  it('accepts UNSET for digests, tileApiKey and both hosted zone ids', () => {
    const cfg = loadConfig(
      reader(
        {
          env: 'dev',
          region: 'us-west-2',
          sumoImageDigest: 'UNSET',
          planningImageDigest: 'UNSET',
          evaluationImageDigest: 'UNSET',
          tileApiKey: 'UNSET',
          webHostedZoneId: 'UNSET',
          sesHostedZoneId: 'UNSET',
        },
        COMMITTED,
      ),
      {},
    );
    expect(cfg.web.hostedZoneId).toBe('UNSET');
    expect(cfg.tiles.apiKey).toBe('UNSET');
  });
});
describe('loadConfig — happy path', () => {
  it('loads the committed cdk.json for dev with region via -c and UNSET zones/tileApiKey', () => {
    const cfg = loadConfig(reader({ env: 'dev', region: 'us-west-2' }, COMMITTED), {});

    expect(cfg.env).toBe('dev');
    expect(cfg.region).toBe('us-west-2');
    expect(cfg.account).toBeUndefined();
    expect(cfg.envPrefix).toBe('SimTJ-Dev-');
    expect(cfg.lowerPrefix).toBe('simtj-dev-');
    expect(cfg.web.hostedZoneId).toBe('UNSET');
    expect(cfg.tiles.apiKey).toBe('UNSET');
    expect(cfg.web.origins).toEqual(['https://dev.simtjcity.forkork.com', 'http://localhost:5173']);
    expect(cfg.auth.e2eClient).toBe(true);
    expect(cfg.observability.retentionDays).toBe(30);
    expect(cfg.observability.logLevel).toBe('DEBUG');
    expect(cfg.removal).toEqual({ stateful: 'DESTROY', deletionProtection: false });
    // dev creates the forkork.com domain identity; the zone id stays UNSET until
    // the deploy workflow passes sesHostedZoneId.
    expect(cfg.ses.mode).toEqual({
      kind: 'DOMAIN_CREATE',
      domain: 'forkork.com',
      localPart: 'noreply',
      hostedZoneId: 'UNSET',
    });
    expect(cfg.ses.senderAddress).toBe('noreply@forkork.com');
  });

  it('loads the committed cdk.json for demo with demo-specific derivations', () => {
    const cfg = loadConfig(reader({ env: 'demo', region: 'us-west-2' }, COMMITTED), {});

    expect(cfg.env).toBe('demo');
    expect(cfg.envPrefix).toBe('SimTJ-Demo-');
    expect(cfg.auth.e2eClient).toBe(false);
    expect(cfg.observability.retentionDays).toBe(90);
    expect(cfg.observability.logLevel).toBe('INFO');
    expect(cfg.removal).toEqual({ stateful: 'RETAIN', deletionProtection: true });
  });

  it('resolves region from CDK_DEFAULT_REGION then AWS_REGION when no -c region', () => {
    const fromCdkDefault = loadConfig(reader({ env: 'dev' }, COMMITTED), {
      CDK_DEFAULT_REGION: 'eu-west-1',
    });
    expect(fromCdkDefault.region).toBe('eu-west-1');

    const fromAwsRegion = loadConfig(reader({ env: 'dev' }, COMMITTED), {
      AWS_REGION: 'ap-south-1',
    });
    expect(fromAwsRegion.region).toBe('ap-south-1');
  });

  it('resolves and validates account from CDK_DEFAULT_ACCOUNT', () => {
    const cfg = loadConfig(reader({ env: 'dev', region: 'us-west-2' }, COMMITTED), {
      CDK_DEFAULT_ACCOUNT: '123456789012',
    });
    expect(cfg.account).toBe('123456789012');
  });

  it('derives the inference profile id from the bedrock ARN list', () => {
    const cfg = loadConfig(
      reader({ env: 'dev', region: 'us-west-2' }, { dev: validBlock('dev') }),
      {},
    );
    expect(cfg.bedrock.inferenceProfileId).toBe('claude-sonnet');
  });

  it('returns a deeply frozen object', () => {
    const cfg = loadConfig(reader({ env: 'dev', region: 'us-west-2' }, COMMITTED), {});
    expect(Object.isFrozen(cfg)).toBe(true);
    expect(Object.isFrozen(cfg.web)).toBe(true);
    expect(Object.isFrozen(cfg.web.origins)).toBe(true);
    expect(Object.isFrozen(cfg.ses.mode)).toBe(true);
    expect(() => {
      (cfg as { env: string }).env = 'demo';
    }).toThrow();
  });
});

describe('loadConfig — error cases (message is SIMTJ_CONFIG_<KIND>: <key>)', () => {
  it('rejects a missing or unknown env', () => {
    expect(() => loadConfig(reader({ region: 'us-west-2' }, COMMITTED), {})).toThrow(
      'SIMTJ_CONFIG_INVALID: env',
    );
    expect(() => loadConfig(reader({ env: 'prod', region: 'us-west-2' }, COMMITTED), {})).toThrow(
      'SIMTJ_CONFIG_INVALID: env',
    );
  });

  it('reports a missing region as MISSING', () => {
    expect(() => loadConfig(reader({ env: 'dev' }, COMMITTED), {})).toThrow(
      'SIMTJ_CONFIG_MISSING: region',
    );
  });

  it('rejects a malformed account as INVALID without leaking the value', () => {
    const err = catchError(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2', account: '12345' }, COMMITTED), {}),
    );
    expect(err).toBeInstanceOf(ConfigError);
    expect(err.message).toBe('SIMTJ_CONFIG_INVALID: account');
    expect(err.message).not.toContain('12345');
  });

  it('rejects a web domain that is not a strict subdomain of the zone', () => {
    const block = { ...validBlock('dev'), webDomainName: 'forkork.com' };
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: webDomainName');
  });

  it('rejects web origins containing a wildcard', () => {
    const block = { ...validBlock('dev'), webOrigins: ['https://dev.simtjcity.forkork.com', '*'] };
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: webOrigins');
  });

  it('rejects a demo http/localhost origin', () => {
    const block = { ...validBlock('demo'), webOrigins: ['http://localhost:5173'] };
    expect(() =>
      loadConfig(reader({ env: 'demo', region: 'us-west-2' }, { demo: block }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: webOrigins');
  });

  it('rejects an auth domain prefix containing a reserved word', () => {
    const block = { ...validBlock('dev'), authDomainPrefix: 'simtj-cognito' };
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: authDomainPrefix');
  });

  it('reports a missing budget as MISSING and a non-positive budget as INVALID', () => {
    const noBudget = { ...validBlock('dev') };
    delete noBudget['monthlyBudgetUsd'];
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: noBudget }), {}),
    ).toThrow('SIMTJ_CONFIG_MISSING: monthlyBudgetUsd');

    const zeroBudget = { ...validBlock('dev'), monthlyBudgetUsd: 0 };
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: zeroBudget }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: monthlyBudgetUsd');
  });

  it('rejects a bedrock list without an inference-profile ARN', () => {
    const block = {
      ...validBlock('dev'),
      bedrockModelArns: ['arn:aws:bedrock:us-west-2::foundation-model/claude'],
    };
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: bedrockModelArns');
  });

  it('rejects limits.maxProjectDeletionSeconds above projectDeleteTimeoutSeconds (IS-15)', () => {
    const block = {
      ...validBlock('dev'),
      projectDeleteTimeoutSeconds: 120,
      limits: { maxProjectDeletionSeconds: 300 },
    };
    expect(() =>
      loadConfig(reader({ env: 'dev', region: 'us-west-2' }, { dev: block }), {}),
    ).toThrow('SIMTJ_CONFIG_INVALID: limits.maxProjectDeletionSeconds');
  });

  it('parses a list given as a JSON string from -c', () => {
    const cfg = loadConfig(
      reader(
        {
          env: 'dev',
          region: 'us-west-2',
          webOrigins: JSON.stringify([
            'https://dev.simtjcity.forkork.com',
            'http://localhost:5173',
          ]),
        },
        { dev: validBlock('dev') },
      ),
      {},
    );
    expect(cfg.web.origins).toEqual(['https://dev.simtjcity.forkork.com', 'http://localhost:5173']);
  });
});

describe('resolveTerrainSourceUrl', () => {
  it('accepts an absolute https URL and a mixed-case HTTPS scheme', () => {
    expect(resolveTerrainSourceUrl('https://tiles.example.com/terrain')).toBe(
      'https://tiles.example.com/terrain',
    );
    expect(resolveTerrainSourceUrl('HTTPS://tiles.example.com/terrain')).toBe(
      'HTTPS://tiles.example.com/terrain',
    );
  });

  it('returns undefined when unset', () => {
    expect(resolveTerrainSourceUrl(undefined)).toBeUndefined();
  });

  it.each([
    ['http://tiles.example.com'],
    ['/relative/path'],
    ['javascript:alert(1)'],
    ['https://user:pass@tiles.example.com'],
    ['https://tiles.example.com/with space'],
  ])('rejects %s', (value) => {
    expect(() => resolveTerrainSourceUrl(value)).toThrow('SIMTJ_CONFIG_INVALID: terrainSourceUrl');
  });
});

describe('validateWebOrigins', () => {
  it('accepts exactly the dev set and the demo set', () => {
    expect(() => {
      validateWebOrigins(
        ['https://dev.simtjcity.forkork.com', 'http://localhost:5173'],
        'dev',
        'dev.simtjcity.forkork.com',
      );
    }).not.toThrow();
    expect(() => {
      validateWebOrigins(['https://simtjcity.forkork.com'], 'demo', 'simtjcity.forkork.com');
    }).not.toThrow();
  });

  it('rejects a dev set missing localhost', () => {
    expect(() => {
      validateWebOrigins(['https://dev.simtjcity.forkork.com'], 'dev', 'dev.simtjcity.forkork.com');
    }).toThrow('SIMTJ_CONFIG_INVALID: webOrigins');
  });
});

describe('resolveBedrock', () => {
  it('rejects an ARN carrying a wildcard', () => {
    expect(() => resolveBedrock(['arn:aws:bedrock:*:inference-profile/x'])).toThrow(
      'SIMTJ_CONFIG_INVALID: bedrockModelArns',
    );
  });
});

/** Run `fn`, returning the thrown `ConfigError` (fails the test if none). */
function catchError(fn: () => unknown): ConfigError {
  try {
    fn();
  } catch (e) {
    return e as ConfigError;
  }
  throw new Error('expected the call to throw');
}

describe('loadConfig — webDistPath', () => {
  const load = (value: unknown): ReturnType<typeof loadConfig> =>
    loadConfig(reader({ env: 'dev', region: 'us-west-2', webDistPath: value }, COMMITTED), {});

  it('is undefined when unset or the UNSET placeholder', () => {
    expect(load(undefined).web.distPath).toBeUndefined();
    expect(load('UNSET').web.distPath).toBeUndefined();
  });

  it('accepts a directory holding index.html and rejects anything else', () => {
    const dir = mkdtempSync(join(tmpdir(), 'simtj-dist-cfg-'));
    try {
      expect(() => load(dir)).toThrow('SIMTJ_CONFIG_INVALID: webDistPath');
      writeFileSync(join(dir, 'index.html'), '<!doctype html>');
      expect(load(dir).web.distPath).toBe(dir);
      expect(() => load(join(dir, 'index.html'))).toThrow('SIMTJ_CONFIG_INVALID: webDistPath');
      expect(() => load(join(dir, 'missing'))).toThrow('SIMTJ_CONFIG_INVALID: webDistPath');
      expect(() => load('')).toThrow('SIMTJ_CONFIG_INVALID: webDistPath');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
