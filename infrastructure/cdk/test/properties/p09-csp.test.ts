// Feature: infrastructure-security, Property 9: Content-Security-Policy shape
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildCsp, type CspInput } from '../../lib/csp.js';

/**
 * Independent reference derived from Requirement 21.14 / design A-39 — written
 * from the requirement, not from `buildCsp`. It fixes the directive order, the
 * widening rules (terrainOrigin → connect-src + img-src only; extraStyleSrc →
 * style-src only; script-src stays exactly 'self') and de-duplication.
 */
const MAPTILER_ORIGIN = 'https://api.maptiler.com';

/** Fixed directive order of Requirement 21.14. */
const DIRECTIVE_ORDER = [
  'default-src',
  'script-src',
  'worker-src',
  'child-src',
  'style-src',
  'font-src',
  'img-src',
  'connect-src',
  'frame-ancestors',
  'object-src',
  'base-uri',
  'form-action',
] as const;

function dedupe(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (!seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

/** Reference builder for the expected directive -> sources mapping. */
function referenceDirectives(i: CspInput): Record<string, string[]> {
  const terrain = i.terrainOrigin ? [i.terrainOrigin] : [];
  return {
    'default-src': ["'self'"],
    'script-src': ["'self'"],
    'worker-src': ["'self'", 'blob:'],
    'child-src': ['blob:'],
    'style-src': dedupe(["'self'", ...(i.extraStyleSrc ?? [])]),
    'font-src': ["'self'"],
    'img-src': dedupe(["'self'", 'data:', 'blob:', MAPTILER_ORIGIN, ...terrain]),
    'connect-src': dedupe([
      "'self'",
      i.apiOrigin,
      i.cognitoOrigin,
      i.iotWssOrigin,
      i.artifactOrigin,
      MAPTILER_ORIGIN,
      ...terrain,
    ]),
    'frame-ancestors': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': dedupe(["'self'", i.cognitoOrigin]),
  };
}

/** Parse a CSP header string back into ordered directive entries. */
function parseCsp(header: string): Array<{ name: string; sources: string[] }> {
  return header.split('; ').map((segment) => {
    const [name, ...sources] = segment.split(' ');
    return { name: name ?? '', sources };
  });
}

/**
 * Arbitrary CSP source values. A CSP source token cannot contain whitespace or
 * `;` — those are the directive/source serialization delimiters — so the valid
 * input domain for `buildCsp` excludes them. Within that domain the generator
 * still mixes schemes, keywords and values that collide with the fixed members
 * (to exercise de-duplication) and random hosts (to exercise widening).
 */
const originArb = fc.oneof(
  fc.constantFrom(
    'https://api.example.com',
    'https://auth.example.com',
    'wss://iot.example.com',
    MAPTILER_ORIGIN,
    "'self'",
    'data:',
    'blob:',
  ),
  // Random delimiter-free hosts across http/https/wss schemes.
  fc
    .tuple(fc.constantFrom('https', 'http', 'wss'), fc.stringMatching(/^[a-z0-9-]{1,20}$/))
    .map(([scheme, host]) => `${scheme}://${host}.example.com`),
);

const cspInputArb: fc.Arbitrary<CspInput> = fc
  .record({
    apiOrigin: originArb,
    cognitoOrigin: originArb,
    iotWssOrigin: originArb,
    artifactOrigin: originArb,
    terrainOrigin: fc.option(originArb, { nil: undefined }),
    extraStyleSrc: fc.option(fc.array(originArb, { maxLength: 6 }), { nil: undefined }),
  })
  .map((r): CspInput => {
    const input: CspInput = {
      apiOrigin: r.apiOrigin,
      cognitoOrigin: r.cognitoOrigin,
      iotWssOrigin: r.iotWssOrigin,
      artifactOrigin: r.artifactOrigin,
    };
    // Add optional keys only when present — the contract uses
    // exactOptionalPropertyTypes, so an explicit `undefined` is not allowed.
    return {
      ...input,
      ...(r.terrainOrigin !== undefined ? { terrainOrigin: r.terrainOrigin } : {}),
      ...(r.extraStyleSrc !== undefined ? { extraStyleSrc: r.extraStyleSrc } : {}),
    };
  });

describe('Feature: infrastructure-security', () => {
  it('Property 9: Content-Security-Policy shape (Validates: Requirements 21.14, 21.16)', () => {
    fc.assert(
      fc.property(cspInputArb, (input) => {
        const header = buildCsp(input);
        const parsed = parseCsp(header);
        const expected = referenceDirectives(input);

        // Directives appear in the fixed order, each exactly once.
        expect(parsed.map((d) => d.name)).toEqual([...DIRECTIVE_ORDER]);

        for (const { name, sources } of parsed) {
          // Every directive value is de-duplicated.
          expect(sources).toEqual(dedupe(sources));
          // Each directive matches the independent reference.
          expect(sources).toEqual(expected[name]);
        }

        const byName = Object.fromEntries(parsed.map((d) => [d.name, d.sources]));

        // script-src stays exactly 'self'.
        expect(byName['script-src']).toEqual(["'self'"]);

        // connect-src contains api/cognito/iot-wss origins and the MapTiler origin.
        for (const origin of [
          input.apiOrigin,
          input.cognitoOrigin,
          input.iotWssOrigin,
          input.artifactOrigin,
          MAPTILER_ORIGIN,
        ]) {
          expect(byName['connect-src']).toContain(origin);
        }

        // terrainOrigin, when set, appears in connect-src and img-src only — never elsewhere.
        if (input.terrainOrigin !== undefined) {
          const t = input.terrainOrigin;
          expect(byName['connect-src']).toContain(t);
          expect(byName['img-src']).toContain(t);
          // Fixed membership without the terrain widening (same input, terrain omitted).
          const withoutTerrain = referenceDirectives({
            apiOrigin: input.apiOrigin,
            cognitoOrigin: input.cognitoOrigin,
            iotWssOrigin: input.iotWssOrigin,
            artifactOrigin: input.artifactOrigin,
            ...(input.extraStyleSrc !== undefined ? { extraStyleSrc: input.extraStyleSrc } : {}),
          });
          for (const name of DIRECTIVE_ORDER) {
            if (name === 'connect-src' || name === 'img-src') continue;
            // Only count it as a widening violation if the terrain origin is not
            // already a fixed member of that directive.
            if (!(withoutTerrain[name] ?? []).includes(t)) {
              expect(byName[name]).not.toContain(t);
            }
          }
        }

        // extraStyleSrc widens only style-src.
        for (const extra of input.extraStyleSrc ?? []) {
          expect(byName['style-src']).toContain(extra);
        }
      }),
    );
  });
});

describe('Feature: infrastructure-security (cognitoIdpOrigin, ADR-016)', () => {
  const base: CspInput = {
    apiOrigin: 'https://api.example.com',
    cognitoOrigin: 'https://auth.example.com',
    iotWssOrigin: 'wss://iot.example.com',
    artifactOrigin: 'https://bucket.s3.us-west-2.amazonaws.com',
  };
  const idp = 'https://cognito-idp.us-west-2.amazonaws.com';
  it('adds the Cognito IdP origin to connect-src only when set', () => {
    const byName = Object.fromEntries(
      parseCsp(buildCsp({ ...base, cognitoIdpOrigin: idp })).map((d) => [d.name, d.sources]),
    );
    expect(byName['connect-src']).toContain(idp);
    for (const [name, sources] of Object.entries(byName)) {
      if (name !== 'connect-src') expect(sources).not.toContain(idp);
    }
  });
  it('leaves the header unchanged when unset (demo stays as before)', () => {
    expect(buildCsp(base)).not.toContain('cognito-idp');
    expect(buildCsp(base)).toBe(buildCsp({ ...base }));
  });
});
