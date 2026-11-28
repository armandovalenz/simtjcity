// Permissions, their READ/WRITE kind and the Permission_Matrix (Requirement
// 23.3, 23.4, 23.5, 23.6; design "Access control" table, DC-8;
// `docs/ACCESS_CONTROL.md`). Pure constants: no I/O, clock or environment.

import { ROLES, type Role } from './roles.js';

/**
 * The 23 permissions, in the order of Requirement 23.3 (one per action named in
 * the permission matrix of `docs/ACCESS_CONTROL.md`).
 */
export const PERMISSIONS = Object.freeze([
  'project.view',
  'project.create',
  'project.delete',
  'project.members.manage',
  'studyArea.prepare',
  'zones.manage',
  'demand.edit',
  'scenario.create',
  'scenarioVersion.save',
  'proposal.request',
  'proposal.approve',
  'run.create',
  'run.cancel',
  'run.viewLive',
  'run.replay',
  'comparison.create',
  'comparison.view',
  'evaluation.request',
  'evaluation.view',
  'helper.use',
  'admin.limits',
  'admin.fallbackFlag',
  'admin.users.manage',
] as const);

export type Permission = (typeof PERMISSIONS)[number];

export type PermissionKind = 'READ' | 'WRITE';

/** The five read permissions (23.4); every other Permission is a Write_Permission. */
const READ_PERMISSIONS: readonly Permission[] = Object.freeze([
  'project.view',
  'run.viewLive',
  'run.replay',
  'comparison.view',
  'evaluation.view',
] as const);

/**
 * READ for the five read permissions and WRITE for the rest (23.4), so that
 * `zones.manage` and `demand.edit` are Write_Permissions.
 */
export const PERMISSION_KIND: Readonly<Record<Permission, PermissionKind>> = Object.freeze(
  Object.fromEntries(
    PERMISSIONS.map((p) => [p, READ_PERMISSIONS.includes(p) ? 'READ' : 'WRITE']),
  ) as Record<Permission, PermissionKind>,
);

/**
 * The only Write_Permissions the 3D Player may hold (23.23, DC-54). `helper.use`
 * writes only the caller's own Helper memory (clearing it). Defined once; a test
 * pins it to exactly `['helper.use']`.
 */
export const PLAYER_WRITE_EXCEPTIONS: readonly Permission[] = Object.freeze([
  'helper.use',
] as const);

/** Grant value of one Role/Permission cell (23.5). */
export type Grant = 'ALLOW' | 'DENY' | 'ALLOW_IF_RUN_CREATOR';

/**
 * The permissions each role is granted, as a set; every permission not listed
 * for a role is `DENY`. `simtj-scenario-runner` on `run.cancel` is the only
 * `ALLOW_IF_RUN_CREATOR` cell (23.6). The grants reproduce the design "Access
 * control" matrix: `admin.limits` and `admin.fallbackFlag` are `ALLOW` for
 * `simtj-admin` only (DC-8), resolving the "via deploy only" note in
 * `docs/ACCESS_CONTROL.md`.
 */
const ADMIN_ALLOW: readonly Permission[] = PERMISSIONS; // admin allows every permission
const SCENARIO_ADMIN_ALLOW: readonly Permission[] = [
  'project.view',
  'studyArea.prepare',
  'demand.edit',
  'scenario.create',
  'scenarioVersion.save',
  'proposal.request',
  'proposal.approve',
  'run.create',
  'run.cancel',
  'run.viewLive',
  'run.replay',
  'comparison.create',
  'comparison.view',
  'evaluation.request',
  'evaluation.view',
  'helper.use',
];
const SCENARIO_RUNNER_ALLOW: readonly Permission[] = [
  'project.view',
  'run.create',
  // run.cancel is ALLOW_IF_RUN_CREATOR, handled below.
  'run.viewLive',
  'run.replay',
  'comparison.create',
  'comparison.view',
  'evaluation.view',
  'helper.use',
];
const PLAYER_ALLOW: readonly Permission[] = [
  'project.view',
  'run.replay',
  'comparison.view',
  'evaluation.view',
  'helper.use',
];

function rowFor(
  allow: readonly Permission[],
  creatorOnly: readonly Permission[] = [],
): Readonly<Record<Permission, Grant>> {
  return Object.freeze(
    Object.fromEntries(
      PERMISSIONS.map((p) => {
        if (creatorOnly.includes(p)) return [p, 'ALLOW_IF_RUN_CREATOR'];
        return [p, allow.includes(p) ? 'ALLOW' : 'DENY'];
      }),
    ) as Record<Permission, Grant>,
  );
}

/**
 * `PERMISSION_MATRIX[role][permission]` is the grant of that cell (23.5, 23.6),
 * identical in TS and Python.
 */
export const PERMISSION_MATRIX: Readonly<Record<Role, Readonly<Record<Permission, Grant>>>> =
  Object.freeze(
    Object.fromEntries(
      ROLES.map((role) => {
        switch (role) {
          case 'simtj-admin':
            return [role, rowFor(ADMIN_ALLOW)];
          case 'simtj-scenario-admin':
            return [role, rowFor(SCENARIO_ADMIN_ALLOW)];
          case 'simtj-scenario-runner':
            return [role, rowFor(SCENARIO_RUNNER_ALLOW, ['run.cancel'])];
          case 'simtj-player':
            return [role, rowFor(PLAYER_ALLOW)];
        }
      }),
    ) as Record<Role, Readonly<Record<Permission, Grant>>>,
  );
