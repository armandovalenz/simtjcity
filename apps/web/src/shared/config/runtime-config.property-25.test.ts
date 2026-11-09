import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseRuntimeConfig } from './runtime-config';

const REQUIRED_FIELDS = [
  'envName',
  'apiBaseUrl',
  'cognitoRegion',
  'cognitoUserPoolId',
  'cognitoClientId',
  'cognitoDomain',
  'iotEndpoint',
  'tileStyleUrl',
  'tileApiKey',
  'tileAttribution',
  'fallbackMode',
  'emailSandbox',
] as const;

type Config = Record<string, unknown>;

const validConfig = fc
  .record({
    envName: fc.constantFrom('dev', 'demo'),
    apiBaseUrl: fc.constantFrom('https://api.example.invalid', 'https://api.example.invalid/v1'),
    region: fc.constantFrom('us-west-2', 'xx-example-1', 'eu-central-1'),
    poolSuffix: fc.stringMatching(/^[A-Za-z0-9]{1,12}$/),
    cognitoClientId: fc.stringMatching(/^[A-Za-z0-9]{1,40}$/),
    cognitoDomain: fc.constantFrom('https://auth.example.invalid', 'https://auth.example.invalid/'),
    iotEndpoint: fc.constantFrom(
      'abc123.iot.us-west-2.amazonaws.com',
      'example.iot.xx-example-1.amazonaws.com',
    ),
    tileStyleUrl: fc.constantFrom('https://tiles.example.invalid/style.json'),
    tileApiKey: fc.stringMatching(/^[A-Za-z0-9]{8,40}$/).filter((k) => k !== 'UNSET'),
    tileAttribution: fc.string({ minLength: 1, maxLength: 100 }),
    fallbackMode: fc.constantFrom('off', 'precomputed'),
    emailSandbox: fc.boolean(),
    terrainSourceUrl: fc.option(fc.constant('https://tiles.example.invalid/terrain.json'), {
      nil: undefined,
    }),
  })
  .map(({ region, poolSuffix, terrainSourceUrl, ...rest }): Config => {
    const config: Config = {
      ...rest,
      cognitoRegion: region,
      cognitoUserPoolId: `${region}_${poolSuffix}`,
    };
    if (terrainSourceUrl !== undefined) config['terrainSourceUrl'] = terrainSourceUrl;
    return config;
  });

const DEFECTS: ReadonlyArray<readonly [string, (c: Config) => void]> = [
  ...REQUIRED_FIELDS.map(
    (field) =>
      [
        `missing ${field}`,
        (c: Config) => {
          // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
          delete c[field];
        },
      ] as const,
  ),
  ['extra key', (c) => void (c['extra'] = 'x')],
  ['http apiBaseUrl', (c) => void (c['apiBaseUrl'] = 'http://api.example.invalid')],
  ['non-URL apiBaseUrl', (c) => void (c['apiBaseUrl'] = 'not a url')],
  ['http cognitoDomain', (c) => void (c['cognitoDomain'] = 'http://auth.example.invalid/')],
  ['non-URL cognitoDomain', (c) => void (c['cognitoDomain'] = 'auth')],
  ['http tileStyleUrl', (c) => void (c['tileStyleUrl'] = 'http://tiles.example.invalid/s.json')],
  ['non-URL tileStyleUrl', (c) => void (c['tileStyleUrl'] = '')],
  ['http terrainSourceUrl', (c) => void (c['terrainSourceUrl'] = 'http://t.example.invalid/t')],
  ['non-URL terrainSourceUrl', (c) => void (c['terrainSourceUrl'] = 'terrain')],
  ['bad fallbackMode', (c) => void (c['fallbackMode'] = 'on')],
  ['non-boolean emailSandbox', (c) => void (c['emailSandbox'] = 'true')],
  ['bad envName', (c) => void (c['envName'] = 'prod')],
  ['pool region mismatch', (c) => void (c['cognitoUserPoolId'] = 'zz-other-9_Abc123')],
  ['UNSET tileApiKey', (c) => void (c['tileApiKey'] = 'UNSET')],
];

describe('Feature: web-shell-auth', () => {
  // Feature: web-shell-auth, Property 25: The Runtime_Config schema accepts exactly the documented shape
  it('Property 25: The Runtime_Config schema accepts exactly the documented shape (Validates: Requirements 13.2, 13.3)', () => {
    fc.assert(
      fc.property(validConfig, fc.subarray([...DEFECTS]), (base, defects) => {
        const config: Config = { ...base };
        for (const [, apply] of defects) apply(config);
        const result = parseRuntimeConfig(config);
        if (defects.length === 0) {
          expect(result.ok).toBe(true);
        } else {
          expect(result).toEqual({ ok: false, category: 'CONFIG_INVALID' });
        }
      }),
    );
  });

  it('accepts a config without terrainSourceUrl', () => {
    const result = parseRuntimeConfig({
      envName: 'dev',
      apiBaseUrl: 'https://api.example.invalid',
      cognitoRegion: 'xx-example-1',
      cognitoUserPoolId: 'xx-example-1_Example0',
      cognitoClientId: 'examplefakeclient',
      cognitoDomain: 'https://auth.example.invalid/',
      iotEndpoint: 'example.iot.xx-example-1.amazonaws.com',
      tileStyleUrl: 'https://tiles.example.invalid/style.json',
      tileApiKey: 'FAKEKEY1234',
      tileAttribution: 'Example attribution (fake)',
      fallbackMode: 'off',
      emailSandbox: true,
    });
    expect(result.ok).toBe(true);
  });
});
