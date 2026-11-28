// Property 33 (design "Correctness Properties"): the 3D Player
// (`simtj-player`) gets no Write_Permission beyond PLAYER_WRITE_EXCEPTIONS
// (`helper.use`, DC-54). For every Permission p with
// `PERMISSION_KIND[p] === 'WRITE'` and p not in the allowlist, and every `isProjectMember`/`isRunCreator`
// combination, `authorize({ role: 'simtj-player', permission: p, … }).allowed`
// is false. Exhaustive over the whole finite domain. The complement sanity
// check asserts that every Permission the Player is ever allowed is a READ
// permission or in the allowlist.
//
// Requirements 23.23.

import { describe, expect, it } from 'vitest';
import { authorize } from './authorize.js';
import {
  PERMISSIONS,
  PERMISSION_KIND,
  PLAYER_WRITE_EXCEPTIONS,
  type Permission,
} from './permissions.js';

const BOOLEANS = [false, true] as const;

const WRITE_PERMISSIONS: readonly Permission[] = PERMISSIONS.filter(
  (p) => PERMISSION_KIND[p] === 'WRITE' && !PLAYER_WRITE_EXCEPTIONS.includes(p),
);

describe('Feature: data-contracts', () => {
  it('Property 33: The 3D Player gets no write beyond the allowlist (exhaustive) (Validates: Requirements 23.23)', () => {
    // There must be Write_Permissions to exercise; otherwise the property is vacuous.
    expect(WRITE_PERMISSIONS.length).toBeGreaterThan(0);

    for (const permission of WRITE_PERMISSIONS) {
      for (const isProjectMember of BOOLEANS) {
        for (const isRunCreator of BOOLEANS) {
          const result = authorize({
            role: 'simtj-player',
            permission,
            isProjectMember,
            isRunCreator,
          });
          // If the Player is ever allowed a write, the matrix is wrong — fail loudly.
          expect(
            result.allowed,
            `simtj-player must be denied write permission ${permission} ` +
              `(isProjectMember=${String(isProjectMember)}, isRunCreator=${String(isRunCreator)})`,
          ).toBe(false);
        }
      }
    }
  });

  it('Property 33 (complement): every permission the Player is ever allowed is READ or allowlisted (Validates: Requirements 23.23)', () => {
    for (const permission of PERMISSIONS) {
      let everAllowed = false;
      for (const isProjectMember of BOOLEANS) {
        for (const isRunCreator of BOOLEANS) {
          if (
            authorize({ role: 'simtj-player', permission, isProjectMember, isRunCreator }).allowed
          ) {
            everAllowed = true;
          }
        }
      }
      if (everAllowed) {
        expect(
          PERMISSION_KIND[permission] === 'READ' || PLAYER_WRITE_EXCEPTIONS.includes(permission),
          `simtj-player is allowed ${permission}, which must be READ or in PLAYER_WRITE_EXCEPTIONS`,
        ).toBe(true);
      }
    }
  });
  it('PLAYER_WRITE_EXCEPTIONS is exactly [helper.use] and holds only WRITE permissions', () => {
    expect([...PLAYER_WRITE_EXCEPTIONS]).toEqual(['helper.use']);
    for (const p of PLAYER_WRITE_EXCEPTIONS) expect(PERMISSION_KIND[p]).toBe('WRITE');
    expect(
      authorize({
        role: 'simtj-player',
        permission: 'helper.use',
        isProjectMember: true,
        isRunCreator: false,
      }).allowed,
    ).toBe(true);
  });
});
