// Property 30 (design "Correctness Properties"; Requirement 23.17, 23.18):
// `resolveRole` returns the highest-ranked recognized Role present in a list of
// Cognito group names, or null when none is present. The property is exhaustive
// over a finite case set: every one of the 2^4 = 16 subsets of the four Role
// values, each tried with and without one unrecognized group name appended
// (16 * 2 = 32 base cases). For each base case the group list is shuffled into
// generated orders to assert order-independence, and the unrecognized name is
// drawn from arbitrary non-Role strings to assert it never changes the result.
//
// Requirements 23.17, 23.18.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ROLE_RANK, ROLES, resolveRole, type Role } from './roles.js';

/** The expected answer: the Role in `subset` with the highest ROLE_RANK, or null. */
function expectedRole(subset: readonly Role[]): Role | null {
  let best: Role | null = null;
  for (const role of subset) {
    if (best === null || ROLE_RANK[role] > ROLE_RANK[best]) best = role;
  }
  return best;
}

/** Every subset of ROLES as a list of Role values (2^4 = 16 subsets). */
function roleSubsets(): readonly (readonly Role[])[] {
  const roles = ROLES as readonly Role[];
  const subsets: (readonly Role[])[] = [];
  for (let mask = 0; mask < 1 << roles.length; mask++) {
    const subset: Role[] = roles.filter((_role, i) => (mask & (1 << i)) !== 0);
    subsets.push(subset);
  }
  return subsets;
}

/** The 32 base cases: each subset with and without one unrecognized placeholder. */
interface BaseCase {
  readonly subset: readonly Role[];
  readonly withUnrecognized: boolean;
}

function baseCases(): readonly BaseCase[] {
  const cases: BaseCase[] = [];
  for (const subset of roleSubsets()) {
    cases.push({ subset, withUnrecognized: false });
    cases.push({ subset, withUnrecognized: true });
  }
  return cases;
}

const ROLE_SET: ReadonlySet<string> = new Set<string>(ROLES);

/** An arbitrary group name that is not one of the four Role values. */
const unrecognizedName = fc
  .string()
  .filter((name) => !ROLE_SET.has(name));

describe('Feature: data-contracts', () => {
  const cases = baseCases();

  it('Property 30: `resolveRole` returns the highest recognized role (exhaustive) (Validates: Requirements 23.17, 23.18)', () => {
    // Exhaustive over the finite case set: 16 subsets x {with, without one
    // unrecognized name} = 32 base cases.
    expect(cases).toHaveLength(32);

    for (const { subset, withUnrecognized } of cases) {
      const expected = expectedRole(subset);

      fc.assert(
        fc.property(
          // A shuffled permutation of the recognized members: order-independence.
          fc.shuffledSubarray([...subset], { minLength: subset.length, maxLength: subset.length }),
          // An arbitrary unrecognized name (only inserted when withUnrecognized).
          unrecognizedName,
          // Where the unrecognized name lands among the shuffled members.
          fc.nat(),
          (ordered: Role[], noise: string, insertAt: number) => {
            const groups: string[] = [...ordered];
            if (withUnrecognized) {
              const at = groups.length === 0 ? 0 : insertAt % (groups.length + 1);
              groups.splice(at, 0, noise);
            }

            // The highest-ranked recognized role present, or null when empty.
            expect(resolveRole(groups)).toBe(expected);
          },
        ),
      );
    }
  });
});
