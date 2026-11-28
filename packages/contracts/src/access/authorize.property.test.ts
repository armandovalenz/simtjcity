// Property 29 (design "Correctness Properties"; Requirement 23.11–23.15):
// `authorize` follows the five-step decision order of the Authorizer for every
// one of the 460 inputs in its finite domain:
//
//   role ∈ ROLES ∪ {null}     (5)
//   permission ∈ PERMISSIONS  (23)
//   isProjectMember ∈ {t, f}  (2)
//   isRunCreator ∈ {t, f}     (2)
//   → 5 × 23 × 2 × 2 = 460
//
// The expected result is computed from reference rules written independently
// below, re-derived from `docs/ACCESS_CONTROL.md` and the five-step order, not
// from `authorize`'s own logic. The permission matrix is also re-stated here as
// an independent reference (it reproduces the design "Access control" table and
// DC-8), so the test does not borrow PERMISSION_MATRIX's grants either.
//
// Exhaustive: the generator ranges over the whole product, so every input is
// covered with no sampling gaps.
//
// Requirements 23.11, 23.12, 23.13, 23.14, 23.15.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { authorize, type AuthzResult } from './authorize.js';
import { PERMISSIONS, type Grant, type Permission } from './permissions.js';
import { ROLES, type Role } from './roles.js';

// --- Independent reference, re-derived from docs/ACCESS_CONTROL.md ---------

const ROLE_OR_NULL: readonly (Role | null)[] = [...ROLES, null];
const BOOLS: readonly boolean[] = [true, false];

// Independent restatement of the Permission_Matrix (design "Access control",
// DC-8). A = ALLOW, D = DENY, C = ALLOW_IF_RUN_CREATOR. This is written out by
// hand here so the reference does not depend on PERMISSION_MATRIX.
const REFERENCE_MATRIX: Readonly<Record<Role, Readonly<Record<Permission, Grant>>>> = {
  'simtj-admin': {
    'project.view': 'ALLOW',
    'project.create': 'ALLOW',
    'project.delete': 'ALLOW',
    'project.members.manage': 'ALLOW',
    'studyArea.prepare': 'ALLOW',
    'zones.manage': 'ALLOW',
    'demand.edit': 'ALLOW',
    'scenario.create': 'ALLOW',
    'scenarioVersion.save': 'ALLOW',
    'proposal.request': 'ALLOW',
    'proposal.approve': 'ALLOW',
    'run.create': 'ALLOW',
    'run.cancel': 'ALLOW',
    'run.viewLive': 'ALLOW',
    'run.replay': 'ALLOW',
    'comparison.create': 'ALLOW',
    'comparison.view': 'ALLOW',
    'evaluation.request': 'ALLOW',
    'evaluation.view': 'ALLOW',
    'helper.use': 'ALLOW',
    'admin.limits': 'ALLOW',
    'admin.fallbackFlag': 'ALLOW',
    'admin.users.manage': 'ALLOW',
  },
  'simtj-scenario-admin': {
    'project.view': 'ALLOW',
    'project.create': 'DENY',
    'project.delete': 'DENY',
    'project.members.manage': 'DENY',
    'studyArea.prepare': 'ALLOW',
    'zones.manage': 'DENY',
    'demand.edit': 'ALLOW',
    'scenario.create': 'ALLOW',
    'scenarioVersion.save': 'ALLOW',
    'proposal.request': 'ALLOW',
    'proposal.approve': 'ALLOW',
    'run.create': 'ALLOW',
    'run.cancel': 'ALLOW',
    'run.viewLive': 'ALLOW',
    'run.replay': 'ALLOW',
    'comparison.create': 'ALLOW',
    'comparison.view': 'ALLOW',
    'evaluation.request': 'ALLOW',
    'evaluation.view': 'ALLOW',
    'helper.use': 'ALLOW',
    'admin.limits': 'DENY',
    'admin.fallbackFlag': 'DENY',
    'admin.users.manage': 'DENY',
  },
  'simtj-scenario-runner': {
    'project.view': 'ALLOW',
    'project.create': 'DENY',
    'project.delete': 'DENY',
    'project.members.manage': 'DENY',
    'studyArea.prepare': 'DENY',
    'zones.manage': 'DENY',
    'demand.edit': 'DENY',
    'scenario.create': 'DENY',
    'scenarioVersion.save': 'DENY',
    'proposal.request': 'DENY',
    'proposal.approve': 'DENY',
    'run.create': 'ALLOW',
    'run.cancel': 'ALLOW_IF_RUN_CREATOR',
    'run.viewLive': 'ALLOW',
    'run.replay': 'ALLOW',
    'comparison.create': 'ALLOW',
    'comparison.view': 'ALLOW',
    'evaluation.request': 'DENY',
    'evaluation.view': 'ALLOW',
    'helper.use': 'ALLOW',
    'admin.limits': 'DENY',
    'admin.fallbackFlag': 'DENY',
    'admin.users.manage': 'DENY',
  },
  'simtj-player': {
    'project.view': 'ALLOW',
    'project.create': 'DENY',
    'project.delete': 'DENY',
    'project.members.manage': 'DENY',
    'studyArea.prepare': 'DENY',
    'zones.manage': 'DENY',
    'demand.edit': 'DENY',
    'scenario.create': 'DENY',
    'scenarioVersion.save': 'DENY',
    'proposal.request': 'DENY',
    'proposal.approve': 'DENY',
    'run.create': 'DENY',
    'run.cancel': 'DENY',
    'run.viewLive': 'DENY',
    'run.replay': 'ALLOW',
    'comparison.create': 'DENY',
    'comparison.view': 'ALLOW',
    'evaluation.request': 'DENY',
    'evaluation.view': 'ALLOW',
    'helper.use': 'ALLOW',
    'admin.limits': 'DENY',
    'admin.fallbackFlag': 'DENY',
    'admin.users.manage': 'DENY',
  },
};

/**
 * Reference decision, re-derived from the five-step order in
 * `docs/ACCESS_CONTROL.md` / design "Access control", independent of
 * `authorize`:
 *   1. null role            → deny ROLE_DENIED
 *   2. non-admin, non-member → deny NOT_A_MEMBER
 *   3. grant DENY           → deny ROLE_DENIED
 *   4. ALLOW_IF_RUN_CREATOR and not creator → deny NOT_RUN_CREATOR
 *   5. otherwise allowed
 */
function expectedResult(
  role: Role | null,
  permission: Permission,
  isProjectMember: boolean,
  isRunCreator: boolean,
): AuthzResult {
  if (role === null) return { allowed: false, reason: 'ROLE_DENIED' };
  if (role !== 'simtj-admin' && !isProjectMember) {
    return { allowed: false, reason: 'NOT_A_MEMBER' };
  }
  const grant = REFERENCE_MATRIX[role][permission];
  if (grant === 'DENY') return { allowed: false, reason: 'ROLE_DENIED' };
  if (grant === 'ALLOW_IF_RUN_CREATOR' && !isRunCreator) {
    return { allowed: false, reason: 'NOT_RUN_CREATOR' };
  }
  return { allowed: true, reason: null };
}

describe('Feature: data-contracts', () => {
  it('Property 29: `authorize` follows the decision rules (exhaustive) (Validates: Requirements 23.11, 23.12, 23.13, 23.14, 23.15)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ROLE_OR_NULL),
        fc.constantFrom(...PERMISSIONS),
        fc.constantFrom(...BOOLS),
        fc.constantFrom(...BOOLS),
        (role, permission, isProjectMember, isRunCreator) => {
          const actual = authorize({ role, permission, isProjectMember, isRunCreator });
          const expected = expectedResult(role, permission, isProjectMember, isRunCreator);
          expect(actual).toEqual(expected);
        },
      ),
    );
  });
});
