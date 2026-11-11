import { ROLES, authorize } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import {
  CONTROL_IDS,
  CONTROL_PERMISSION_MAP,
  deriveControlAvailability,
} from './control-permissions';

// Feature: 2d-editor, Property 21: Control availability equals the Permission_Matrix (exhaustive)
describe('Feature: 2d-editor', () => {
  it('Property 21: Control availability equals the Permission_Matrix (exhaustive) (Validates: Requirements 15.18, 25.7)', () => {
    // The whole domain is 4 Roles x every ControlId, so it is enumerated, not sampled.
    expect(ROLES.length).toBe(4);
    for (const role of ROLES) {
      const availability = deriveControlAvailability(
        (permission) =>
          authorize({ role, permission, isProjectMember: true, isRunCreator: false }).allowed,
      );
      for (const id of CONTROL_IDS) {
        const expected = authorize({
          role,
          permission: CONTROL_PERMISSION_MAP[id],
          isProjectMember: true,
          isRunCreator: false,
        }).allowed;
        expect(availability[id], `${role} ${id}`).toBe(expected);
      }
    }
  });
});
