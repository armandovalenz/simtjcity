// @vitest-environment node
// Example tests for the build scan rules and the source scan (task 17.3).
// Requirements: 4.1, 8.2, 8.3, 13.4, 16.2, 16.3
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applyAllowlist,
  isConfigFile,
  isFixtureFile,
  scanText,
  type BundleRule,
} from './scan-rules.mjs';
import { scanSources } from './scan-secrets.mjs';

// Built at run time, so the source scan (scan-secrets) does not flag this test file.
const TILE_HOST = ['api', 'maptiler', 'com'].join('.');
const TILE_KEY_VALUE = 'AbCdEfGh'.concat('12345678');

const FIXTURES: ReadonlyArray<readonly [Exclude<BundleRule, 'CONFIG_FILE'>, string]> = [
  ['COGNITO_POOL_ID', 'us-east-1_AbCdEfGhI'],
  ['COGNITO_CLIENT_ID', '"abcdefghij0123456789abcdef"'],
  ['COGNITO_DOMAIN', 'simtj-dev.auth.zz-aa-1.amazoncognito.com'],
  ['API_URL', 'abc123.execute-api.zz-aa-1.amazonaws.com'],
  ['IOT_ENDPOINT', 'abc123-ats.iot.zz-aa-1.amazonaws.com'],
  ['TILE_KEY', `${TILE_HOST}/maps/s/style.json?key=${TILE_KEY_VALUE}`],
  ['AWS_ACCOUNT_ID', '"123456789012"'],
  ['AWS_REGION', 'us-west-2'],
  ['AWS_ACCESS_KEY', ['AKIA', 'ABCDEFGHIJKLMNOP'].join('')],
  ['CLIENT_SECRET', ['client', 'secret'].join('_')],
  ['SESSION_HOOK', '__simtjSessionHook'],
  ['TEST_BUILD_FLAG', 'SIMTJ_TEST_BUILD'],
  ['SERVICE_WORKER', 'serviceWorker.register'],
  ['CACHE_STORAGE', 'caches.open'],
];

describe('scanText', () => {
  it.each(FIXTURES)('reports a %s literal with its rule and offset', (rule, literal) => {
    const prefix = 'var a=1; ';
    const findings = scanText('dist/a.js', `${prefix}${literal} ;`, [rule]);
    expect(findings).toEqual([{ file: 'dist/a.js', rule, offset: prefix.length }]);
  });

  it('reports nothing for clean minified text', () => {
    expect(
      scanText(
        'a.js',
        'var a=function(b){return b+1};export{a as default}',
        FIXTURES.map(([r]) => r),
      ),
    ).toEqual([]);
  });

  it('flags a tileApiKey assignment but not the UNSET placeholder', () => {
    expect(scanText('a.js', `tileApiKey: "${TILE_KEY_VALUE}"`, ['TILE_KEY'])).toHaveLength(1);
    expect(scanText('a.js', 'tileApiKey: "UNSET"', ['TILE_KEY'])).toEqual([]);
  });
});

describe('applyAllowlist', () => {
  const finding = { file: 'assets/index-abc.js', rule: 'COGNITO_CLIENT_ID', offset: 120 } as const;

  it('skips an allowlisted offset and keeps other offsets', () => {
    const entries = [
      { rule: 'COGNITO_CLIENT_ID', file: 'assets/*.js', offset: 120, reason: 'library id' },
    ];
    expect(applyAllowlist([finding], entries)).toEqual([]);
    expect(applyAllowlist([{ ...finding, offset: 121 }], entries)).toHaveLength(1);
  });

  it('ignores an entry without a reason', () => {
    expect(
      applyAllowlist([finding], [{ rule: 'COGNITO_CLIENT_ID', file: 'assets/*.js' }]),
    ).toHaveLength(1);
  });

  it('does not match another rule or another file', () => {
    const entries = [{ rule: 'AWS_REGION', file: 'assets/*.js', reason: 'x' }];
    expect(applyAllowlist([finding], entries)).toHaveLength(1);
    expect(
      applyAllowlist([finding], [{ rule: 'COGNITO_CLIENT_ID', file: 'other/*.js', reason: 'x' }]),
    ).toHaveLength(1);
  });
});

describe('file rules', () => {
  it('flags config.json at the root of the build only', () => {
    expect(isConfigFile('config.json')).toBe(true);
    expect(isConfigFile('assets/config.json')).toBe(false);
  });

  it('recognizes *.fixture.* files', () => {
    expect(isFixtureFile('src/keys.fixture.ts')).toBe(true);
    expect(isFixtureFile('src/keys.ts')).toBe(false);
  });
});

describe('scanSources', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function tree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'simtj-secrets-'));
    roots.push(root);
    for (const [path, content] of Object.entries(files)) {
      const full = join(root, path);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, content);
    }
    return root;
  }

  const secret = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');

  it('reports a committed key in a source file', () => {
    const source = `export const k = "${secret}";`;
    const root = tree({ 'src/a.ts': source });
    expect(scanSources(root)).toEqual([
      { file: 'src/a.ts', rule: 'AWS_ACCESS_KEY', offset: source.indexOf(secret) },
    ]);
  });

  it('excludes a synthetic *.fixture.* file, node_modules and dist*', () => {
    const root = tree({
      'src/keys.fixture.ts': `export const k = "${secret}";`,
      'node_modules/x/index.js': secret,
      'dist/a.js': secret,
      'dist-test/a.js': secret,
      'src/clean.ts': 'export const ok = 1;',
    });
    expect(scanSources(root)).toEqual([]);
  });
});
