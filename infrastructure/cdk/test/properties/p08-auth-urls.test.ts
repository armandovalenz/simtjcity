// Feature: infrastructure-security, Property 8: Callback and logout URLs come only from origins and paths
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deriveAuthUrls } from '../../lib/auth-urls.js';

/**
 * Independent reference for `deriveAuthUrls`. It does not call the function under
 * test; it recomputes the expected allow-lists from the inputs so the property
 * compares two independent derivations.
 *
 * Every callback URL must be `origin + callbackPath` for some origin, every logout
 * URL `origin + logoutPath`; the URLs cover exactly the distinct origins in
 * first-seen order, with no extra entries and duplicates collapsed.
 */
function expectedAuthUrls(
  origins: readonly string[],
  callbackPath: string,
  logoutPath: string,
): { callbackUrls: string[]; logoutUrls: string[] } {
  const distinct: string[] = [];
  const seen = new Set<string>();
  for (const origin of origins) {
    if (seen.has(origin)) continue;
    seen.add(origin);
    distinct.push(origin);
  }
  return {
    callbackUrls: distinct.map((o) => o + callbackPath),
    logoutUrls: distinct.map((o) => o + logoutPath),
  };
}

// Origin-like strings: scheme + host + optional port. Kept small and repeatable so
// the generated arrays contain duplicates often.
const originArb = fc
  .tuple(
    fc.constantFrom('https://', 'http://'),
    fc.constantFrom('app', 'localhost', 'dev.example', 'a', 'b'),
    fc.constantFrom('', ':5173', ':443', ':3000'),
  )
  .map(([scheme, host, port]) => `${scheme}${host}${port}`);

// Arbitrary path strings, including ones that do not start with '/' and the empty
// string: derivation is pure string concatenation and must not special-case them.
const pathArb = fc.oneof(
  fc.constantFrom('/auth/callback', '/callback', '/logout', '/', ''),
  fc.string(),
);

describe('Feature: infrastructure-security', () => {
  it('Property 8: Callback and logout URLs come only from origins and paths (Validates: Requirements 14.9)', () => {
    fc.assert(
      fc.property(
        fc.array(originArb),
        pathArb,
        pathArb,
        (origins, callbackPath, logoutPath) => {
          const actual = deriveAuthUrls(origins, callbackPath, logoutPath);
          const expected = expectedAuthUrls(origins, callbackPath, logoutPath);

          // First-seen order, duplicates collapsed, no extra entries.
          expect(actual.callbackUrls).toEqual(expected.callbackUrls);
          expect(actual.logoutUrls).toEqual(expected.logoutUrls);

          const distinctOrigins = expected.callbackUrls.length;

          // Each URL set covers exactly the distinct origins — one per origin.
          expect(actual.callbackUrls).toHaveLength(distinctOrigins);
          expect(actual.logoutUrls).toHaveLength(distinctOrigins);

          // Every callback URL is some origin + callbackPath; likewise logout.
          const originSet = new Set(origins);
          for (const url of actual.callbackUrls) {
            expect(url.endsWith(callbackPath)).toBe(true);
            const origin = url.slice(0, url.length - callbackPath.length);
            expect(originSet.has(origin)).toBe(true);
          }
          for (const url of actual.logoutUrls) {
            expect(url.endsWith(logoutPath)).toBe(true);
            const origin = url.slice(0, url.length - logoutPath.length);
            expect(originSet.has(origin)).toBe(true);
          }

          // No URL is invented from outside the input origins.
          const callbackOrigins = new Set(
            actual.callbackUrls.map((u) => u.slice(0, u.length - callbackPath.length)),
          );
          const logoutOrigins = new Set(
            actual.logoutUrls.map((u) => u.slice(0, u.length - logoutPath.length)),
          );
          expect(callbackOrigins).toEqual(new Set(origins));
          expect(logoutOrigins).toEqual(new Set(origins));
        },
      ),
    );
  });
});
