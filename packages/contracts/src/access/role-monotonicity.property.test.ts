// Property 32 (design "Correctness Properties"; design "Access control";
// Requirement 23.22): higher roles are never denied what lower roles are
// allowed.
//
// Design Property 32 states: *For all* Role pairs (hi, lo) with
// `ROLE_RANK[hi] > ROLE_RANK[lo]`, and all Permission, `isProjectMember` and
// `isRunCreator` values, `authorize({ role: lo, … }).allowed` implies
// `authorize({ role: hi, … }).allowed`.
//
// Interpretation of ALLOW_IF_RUN_CREATOR (the `run.cancel` cell of
// `simtj-scenario-runner`): the monotonicity statement is over the resolved
// boolean `.allowed`, holding `isProjectMember` and `isRunCreator` fixed across
// both calls. `.allowed` already folds the conditional grant into a concrete
// boolean for the given `isRunCreator`, so no special casing is needed:
//   - When the lower role's conditional grant resolves to allowed === true
//     (it is the creator), the higher role must also be allowed — and a higher
//     role holds an unconditional ALLOW there, so it is trivially allowed.
//   - When the lower role's conditional grant resolves to allowed === false
//     (not the creator), the antecedent is false and the implication holds
//     vacuously for that input; it is still exercised for the creator input.
// So the literal design statement — lower.allowed implies higher.allowed for the
// same inputs — is exactly the right monotonicity property and needs no
// weakening for the conditional cell.
//
// The domain is finite and small (6 ordered higher/lower role pairs × 23
// Permissions × 2 isProjectMember × 2 isRunCreator = 552 cases), so the property
// is checked exhaustively over every combination rather than sampled.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { authorize } from './authorize.js';
import { PERMISSIONS, type Permission } from './permissions.js';
import { ROLES, ROLE_RANK, type Role } from './roles.js';

/** Every ordered (higher, lower) Role pair where the first outranks the second. */
const RANKED_ROLE_PAIRS: ReadonlyArray<readonly [Role, Role]> = ROLES.flatMap((hi) =>
  ROLES.filter((lo) => ROLE_RANK[hi] > ROLE_RANK[lo]).map((lo) => [hi, lo] as const),
);

describe('Feature: data-contracts', () => {
  it('Property 32: Higher roles are never denied what lower roles are allowed (exhaustive) (Validates: Requirements 23.22)', () => {
    // Guard the finite domain so the enumeration cannot silently shrink:
    // 4 roles ranked 4/3/2/1 give exactly 3 + 2 + 1 = 6 ordered pairs.
    expect(RANKED_ROLE_PAIRS).toHaveLength(6);
    expect(PERMISSIONS).toHaveLength(23);

    const booleans = [false, true] as const;

    // A direct exhaustive loop asserts every one of the 552 cases in the finite
    // domain, so coverage is complete and does not depend on how the fast-check
    // generator samples it.
    for (const [hi, lo] of RANKED_ROLE_PAIRS) {
      for (const permission of PERMISSIONS) {
        for (const isProjectMember of booleans) {
          for (const isRunCreator of booleans) {
            const lower = authorize({ role: lo, permission, isProjectMember, isRunCreator });
            const higher = authorize({ role: hi, permission, isProjectMember, isRunCreator });
            if (lower.allowed) {
              expect(
                higher.allowed,
                `role ${hi} (rank ${String(ROLE_RANK[hi])}) was denied ${permission} ` +
                  `that ${lo} (rank ${String(ROLE_RANK[lo])}) was allowed ` +
                  `(isProjectMember=${String(isProjectMember)}, isRunCreator=${String(isRunCreator)})`,
              ).toBe(true);
            }
          }
        }
      }
    }

    // Property-based restatement of the same invariant, generating over the
    // finite domain with constantFrom at the default run budget.
    fc.assert(
      fc.property(
        fc.constantFrom(...RANKED_ROLE_PAIRS),
        fc.constantFrom<Permission>(...PERMISSIONS),
        fc.constantFrom(...booleans),
        fc.constantFrom(...booleans),
        (pair, permission, isProjectMember, isRunCreator) => {
          const [hi, lo] = pair;
          const lower = authorize({ role: lo, permission, isProjectMember, isRunCreator });
          if (!lower.allowed) return true; // antecedent false → implication holds
          const higher = authorize({ role: hi, permission, isProjectMember, isRunCreator });
          return higher.allowed;
        },
      ),
    );
  });
});
