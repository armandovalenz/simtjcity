// Feature: infrastructure-security, Property 3: Web origins are exactly the allowed list
//
// Property 3 (design "Correctness Properties"; Requirements 2.9, 14.10, 21.20):
// `validateWebOrigins(origins, env, webDomainName)` accepts an origin list
// exactly when that list, as a set, equals the allowed set for its Environment,
// and rejects it with `ConfigError` `SIMTJ_CONFIG_INVALID: webOrigins` otherwise.
//
// The allowed set, re-derived here independently from the requirements:
//   - 14.10 / 21.20: in `demo` the only permitted origin is `https://<webDomainName>`.
//   - 2.9: in `dev` the development origin `http://localhost:5173` is permitted
//     in addition to `https://<webDomainName>`.
//   - A wildcard `*` anywhere is forbidden in both Environments; an `http` scheme
//     or a localhost origin is forbidden in `demo`.
//
// So the list is accepted iff it contains no `*`, obeys the demo scheme/localhost
// ban, and its members equal the Environment's allowed set exactly — order does
// not matter, but a missing member, an extra member, or a duplicate does (the
// allowed list carries each origin once). The reference predicate below encodes
// this from scratch; it never calls the function under test. The test asserts the
// function agrees on both the accept branch (returns without throwing) and the
// reject branch (throws the exact ConfigError message).
//
// The generators drive every branch: both Environments, `webDomainName` from a
// small pool, and candidate arrays that are the correct set (shuffled, with and
// without duplicates), supersets, subsets, wildcard-containing, and the
// demo-localhost / demo-http variants.
//
// Validates: Requirements 2.9, 14.10, 21.20

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ConfigError, type EnvName, validateWebOrigins } from '../../lib/config.js';

const ENVS: readonly EnvName[] = ['dev', 'demo'];

/** A small pool of plausible web domain names. */
const DOMAIN_POOL = [
  'simtjcity.forkork.com',
  'dev.simtjcity.forkork.com',
  'app.example.com',
  'a.b.com',
] as const;

/** The expected allowed set, re-derived from 2.9, 14.10 and 21.20. */
function expectedAllowed(env: EnvName, webDomainName: string): readonly string[] {
  return env === 'dev'
    ? [`https://${webDomainName}`, 'http://localhost:5173']
    : [`https://${webDomainName}`];
}

/**
 * Independent reference predicate: does the rule accept this origin list? True
 * iff no origin contains `*`, demo forbids any `http`/localhost origin, and the
 * list contains each allowed-set member exactly once and nothing else — a
 * missing member, an extra member, or a duplicate all make the list invalid.
 */
function ruleAccepts(origins: readonly string[], env: EnvName, webDomainName: string): boolean {
  for (const origin of origins) {
    if (origin.includes('*')) return false;
    if (env === 'demo' && (origin.startsWith('http://') || origin.includes('localhost'))) {
      return false;
    }
  }
  const allowed = expectedAllowed(env, webDomainName);
  // Same length, and the same distinct members — this rejects duplicates, since a
  // duplicate forces a missing member to keep the length equal.
  if (origins.length !== allowed.length) return false;
  const distinct = new Set(origins);
  if (distinct.size !== allowed.length) return false;
  return allowed.every((member) => distinct.has(member));
}

describe('Feature: infrastructure-security', () => {
  it('Property 3: Web origins are exactly the allowed list (Validates: Requirements 2.9, 14.10, 21.20)', () => {
    const candidate = fc
      .record({
        env: fc.constantFrom(...ENVS),
        webDomainName: fc.constantFrom(...DOMAIN_POOL),
      })
      .chain(({ env, webDomainName }) => {
        // A pool of origin tokens that spans the correct members, foreign
        // members, wildcard origins and the demo-forbidden dev origins, so a
        // generated array can be the exact set, a superset, a subset, or invalid.
        const tokenPool = [
          `https://${webDomainName}`,
          'http://localhost:5173',
          `https://${DOMAIN_POOL[0]}`,
          `https://${DOMAIN_POOL[2]}`,
          'https://*.forkork.com',
          '*',
          'http://localhost:3000',
          `http://${webDomainName}`,
          'https://other.example.com',
        ];
        return fc.record({
          env: fc.constant(env),
          webDomainName: fc.constant(webDomainName),
          // An arbitrary subset-with-repeats of the token pool, in any order.
          origins: fc.array(fc.constantFrom(...tokenPool), { minLength: 0, maxLength: 6 }),
        });
      });

    fc.assert(
      fc.property(candidate, ({ env, webDomainName, origins }) => {
        if (ruleAccepts(origins, env, webDomainName)) {
          expect(() => {
            validateWebOrigins(origins, env, webDomainName);
          }).not.toThrow();
        } else {
          expect(() => {
            validateWebOrigins(origins, env, webDomainName);
          }).toThrow(ConfigError);
          try {
            validateWebOrigins(origins, env, webDomainName);
            expect.unreachable('validateWebOrigins should have thrown');
          } catch (error) {
            expect(error).toBeInstanceOf(ConfigError);
            expect((error as ConfigError).message).toBe('SIMTJ_CONFIG_INVALID: webOrigins');
          }
        }
      }),
    );
  });
});
