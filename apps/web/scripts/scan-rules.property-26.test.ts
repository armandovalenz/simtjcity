// @vitest-environment node
// Feature: web-shell-auth, Property 26: The build scanners find every forbidden literal
// Validates: Requirements 8.2, 13.4, 13.5, 16.3
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ALL_RULES, scanText, type BundleRule } from './scan-rules.mjs';

const TEXT_RULES: readonly BundleRule[] = ALL_RULES.filter((r) => r !== 'CONFIG_FILE');

// Minified-code-like tokens that match no rule.
const CLEAN_TOKENS = [
  'var',
  'function',
  'return',
  'a',
  'b',
  'c1',
  '=>',
  '(',
  ')',
  '{',
  '}',
  ';',
  ',',
  'e.t',
  '0',
  '42',
  '!0',
  '"x"',
  "'ab'",
  'null',
  'void 0',
  'Object.keys',
  'new Map',
  'u-v',
  'k_1',
  '[0]',
  '`t`',
];
const clean = fc.constantFrom(...CLEAN_TOKENS);

const alnum = (chars: string, min: number, max: number): fc.Arbitrary<string> =>
  fc
    .array(fc.constantFrom(...Array.from(chars)), { minLength: min, maxLength: max })
    .map((a) => a.join(''));
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const MIXED = `${LOWER}${LOWER.toUpperCase()}${DIGITS}`;
const label = alnum(`${LOWER}${DIGITS}`, 3, 10);
// `zz` is not an AWS region prefix, so a host name never trips the AWS_REGION rule as well.
const fakeRegion = fc
  .tuple(
    alnum(LOWER, 2, 2).map(() => 'zz'),
    alnum(LOWER, 3, 6),
    fc.integer({ min: 1, max: 9 }),
  )
  .map(([p, m, n]) => `${p}-${m}-${String(n)}`);

const LITERALS: Record<Exclude<BundleRule, 'CONFIG_FILE'>, fc.Arbitrary<string>> = {
  COGNITO_POOL_ID: fc
    .tuple(
      alnum(LOWER, 2, 2),
      alnum(LOWER, 3, 6),
      fc.integer({ min: 1, max: 9 }),
      alnum(MIXED, 9, 9),
    )
    .map(([p, m, n, id]) => `${p}-${m}-${String(n)}_${id}`),
  COGNITO_CLIENT_ID: alnum(`${LOWER}${DIGITS}`, 26, 26).map((id) => `"${id}"`),
  COGNITO_DOMAIN: fc.tuple(label, fakeRegion).map(([d, r]) => `${d}.auth.${r}.amazoncognito.com`),
  API_URL: fc.tuple(label, fakeRegion).map(([d, r]) => `${d}.execute-api.${r}.amazonaws.com`),
  IOT_ENDPOINT: fc.tuple(label, fakeRegion).map(([d, r]) => `${d}-ats.iot.${r}.amazonaws.com`),
  TILE_KEY: alnum(MIXED, 16, 30).map((k) => `api.maptiler.com/maps/s/style.json?key=${k}`),
  AWS_ACCOUNT_ID: alnum(DIGITS, 12, 12).map((d) => `"${d}"`),
  AWS_REGION: fc
    .tuple(
      fc.constantFrom('us', 'eu', 'ap', 'sa', 'ca', 'me', 'af', 'il', 'mx'),
      fc.constantFrom(
        'east',
        'west',
        'north',
        'south',
        'central',
        'northeast',
        'southeast',
        'northwest',
      ),
      fc.integer({ min: 1, max: 9 }),
    )
    .map(([p, d, n]) => `${p}-${d}-${String(n)}`),
  AWS_ACCESS_KEY: fc
    .tuple(fc.constantFrom('AKIA', 'ASIA'), alnum(`${LOWER.toUpperCase()}${DIGITS}`, 16, 16))
    .map(([p, k]) => `${p}${k}`),
  CLIENT_SECRET: fc.constant(['client', 'secret'].join('_')),
  SESSION_HOOK: fc.constantFrom('__simtjSessionHook', 'installSessionHook'),
  TEST_BUILD_FLAG: fc.constantFrom(
    'SIMTJ_TEST_BUILD',
    '__SIMTJ_TEST_BUILD__',
    'SIMTJ_E2E_CLIENT_ID',
    '__SIMTJ_E2E_CLIENT_ID__',
  ),
  SERVICE_WORKER: fc.constant('serviceWorker.register'),
  CACHE_STORAGE: fc.constant('caches.open'),
};

interface Piece {
  text: string;
  rule: BundleRule | null;
}

const pieces: fc.Arbitrary<Piece[]> = fc.array(
  fc.oneof(
    { weight: 4, arbitrary: clean.map((text): Piece => ({ text, rule: null })) },
    {
      weight: 1,
      arbitrary: fc
        .constantFrom(...TEXT_RULES)
        .chain((rule) =>
          LITERALS[rule as keyof typeof LITERALS].map((text): Piece => ({ text, rule })),
        ),
    },
  ),
  { maxLength: 40 },
);

function assemble(list: readonly Piece[]): {
  text: string;
  expected: { rule: BundleRule; offset: number }[];
} {
  let text = '';
  const expected: { rule: BundleRule; offset: number }[] = [];
  for (const piece of list) {
    if (text !== '') text += ' ';
    if (piece.rule !== null) expected.push({ rule: piece.rule, offset: text.length });
    text += piece.text;
  }
  return { text, expected };
}

const project = (findings: ReturnType<typeof scanText>): { rule: BundleRule; offset: number }[] =>
  findings.map((f) => ({ rule: f.rule, offset: f.offset }));

describe('Property 26: the build scanners find every forbidden literal', () => {
  it('reports exactly the injected literals with their rule and offset, and nothing for clean text', () => {
    fc.assert(
      fc.property(pieces, (list) => {
        const { text, expected } = assemble(list);
        const findings = scanText('dist/assets/index.js', text, ALL_RULES);
        expect(project(findings)).toEqual(expected);
        expect(findings.every((f) => f.file === 'dist/assets/index.js')).toBe(true);
        if (expected.length === 0) expect(findings).toEqual([]);
      }),
    );
  });

  it('reports only the rules it is given', () => {
    fc.assert(
      fc.property(pieces, fc.subarray([...TEXT_RULES]), (list, rules) => {
        const { text, expected } = assemble(list);
        const selected = expected.filter((e) => rules.includes(e.rule));
        expect(project(scanText('f.js', text, rules))).toEqual(selected);
      }),
    );
  });

  it('CONFIG_FILE is a file-name rule and never matches text', () => {
    expect(scanText('f.js', '"/config.json" fetch', ['CONFIG_FILE'])).toEqual([]);
  });
});
