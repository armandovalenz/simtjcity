import { PERMISSION_MATRIX, ROLES, authorize, type Role } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { deriveComparisonControls } from './controls';

// The oracle is written from `docs/ACCESS_CONTROL.md`: comparison.create is held by the
// Scenario Admin, the Scenario Runner and the Admin, and a project member is required by the
// non-admin roles. It is checked against the contract's `authorize` as well.
const ORACLE_GRANTS: Readonly<Record<Role, boolean>> = {
  'simtj-admin': true,
  'simtj-scenario-admin': true,
  'simtj-scenario-runner': true,
  'simtj-player': false,
};

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 27: Comparison controls follow comparison.create
  it('Property 27: Comparison controls follow comparison.create (Validates: Requirements 14.1, 14.2, 16.22)', () => {
    // The domain is finite (four Roles and null, member or not), so it is enumerated.
    const roles: (Role | null)[] = [...ROLES, null];
    for (const role of roles) {
      for (const isProjectMember of [true, false]) {
        const allowed = authorize({
          role,
          permission: 'comparison.create',
          isProjectMember,
          isRunCreator: false,
        }).allowed;
        if (role !== null && isProjectMember) expect(allowed).toBe(ORACLE_GRANTS[role]);
        if (role === null) expect(allowed).toBe(false);
        const controls = deriveComparisonControls(allowed);
        expect(controls.runSelection).toBe(allowed);
        expect(controls.compare).toBe(allowed);
        expect(controls.compareDemand).toBe(allowed);
        expect(controls.roleNotice).toBe(!allowed);
        expect(controls.editOrDelete).toBe(false);
      }
    }
  });

  it('the Permission_Matrix grants comparison.create to exactly the oracle Roles', () => {
    const granted = ROLES.filter((r) => PERMISSION_MATRIX[r]['comparison.create'] === 'ALLOW');
    expect(new Set(granted)).toEqual(new Set(ROLES.filter((r) => ORACLE_GRANTS[r])));
  });
});
