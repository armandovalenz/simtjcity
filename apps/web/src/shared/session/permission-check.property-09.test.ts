// Feature: web-shell-auth, Property 9: The Permission_Check equals the Permission_Matrix (exhaustive)
// Validates: Requirements 17.5, 17.6, 17.7
import { PERMISSION_MATRIX, PERMISSIONS, ROLES, authorize, type Role } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkPermission } from './permission-check';
import { createSessionStore } from './session-store';

const ACTIVE = 'prj-active';
type Membership = 'member' | 'nonMember' | 'noActiveProject';
const MEMBERSHIPS: readonly Membership[] = ['member', 'nonMember', 'noActiveProject'];

function snapshotFor(role: Role | null, membership: Membership) {
  return {
    role,
    activeProjectId: membership === 'noActiveProject' ? null : ACTIVE,
    visibleProjectIds: new Set(membership === 'member' ? [ACTIVE, 'prj-other'] : ['prj-other']),
  };
}

/** The oracle of docs/ACCESS_CONTROL.md, written independently of `authorize`. */
function oracle(
  role: Role | null,
  permission: (typeof PERMISSIONS)[number],
  membership: Membership,
  isRunCreator: boolean,
): boolean {
  if (role === null) return false;
  if (role !== 'simtj-admin' && membership !== 'member') return false;
  const grant = PERMISSION_MATRIX[role][permission];
  if (grant === 'ALLOW') return true;
  if (grant === 'ALLOW_IF_RUN_CREATOR') return isRunCreator;
  return false;
}

describe('Property 9: Permission_Check equals the Permission_Matrix', () => {
  it('matches the oracle and authorize for all 660 combinations', () => {
    let cases = 0;
    for (const role of [...ROLES, null]) {
      for (const permission of PERMISSIONS) {
        for (const membership of MEMBERSHIPS) {
          for (const isRunCreator of [false, true]) {
            const snapshot = snapshotFor(role, membership);
            const actual = checkPermission(snapshot, permission, { isRunCreator });
            expect(actual).toBe(oracle(role, permission, membership, isRunCreator));
            expect(actual).toBe(
              authorize({
                role,
                permission,
                isProjectMember: membership === 'member',
                isRunCreator,
              }).allowed,
            );
            cases += 1;
          }
        }
      }
    }
    expect(cases).toBe((ROLES.length + 1) * PERMISSIONS.length * 3 * 2);
    expect(cases).toBe(660);
  });

  it('denies every permission for a null role', () => {
    for (const permission of PERMISSIONS) {
      expect(checkPermission(snapshotFor(null, 'member'), permission, { isRunCreator: true })).toBe(
        false,
      );
    }
  });

  it('treats a missing context as isRunCreator false', () => {
    for (const role of ROLES) {
      for (const permission of PERMISSIONS) {
        expect(checkPermission(snapshotFor(role, 'member'), permission)).toBe(
          checkPermission(snapshotFor(role, 'member'), permission, { isRunCreator: false }),
        );
      }
    }
  });
});

// Amendment (17.5, A-20): the Visible_Project set is the union of page IDs and 200 reads.
const projectId = fc.constantFrom('prj-a', 'prj-b', 'prj-c', 'prj-d', 'prj-e');
const step = fc.oneof(
  fc.record({ kind: fc.constant('page' as const), ids: fc.array(projectId, { maxLength: 4 }) }),
  fc.record({
    kind: fc.constant('read' as const),
    id: projectId,
    status: fc.constantFrom(200, 404, 403),
  }),
);

describe('Property 9 (A-20): the Visible_Project set follows pages and 200 reads', () => {
  it('equals the union of page IDs and IDs whose single-project read returned 200', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 30 }), projectId, (steps, active) => {
        const { reader, writer } = createSessionStore();
        const expected = new Set<string>();
        for (const s of steps) {
          if (s.kind === 'page') {
            writer.addVisibleProjects(s.ids);
            s.ids.forEach((id) => expected.add(id));
          } else if (s.status === 200) {
            writer.addVisibleProjects([s.id]);
            expected.add(s.id);
          }
          // A 404 or 403 adds nothing, so the app never calls the writer for it.
        }
        writer.setActiveProject(active);
        const snapshot = reader.getSnapshot();
        expect(new Set(snapshot.visibleProjectIds)).toEqual(expected);
        const member = checkPermission(
          { ...snapshot, role: 'simtj-player' },
          'project.view',
        );
        expect(member).toBe(
          authorize({
            role: 'simtj-player',
            permission: 'project.view',
            isProjectMember: expected.has(active),
            isRunCreator: false,
          }).allowed,
        );
      }),
    );
  });
});
