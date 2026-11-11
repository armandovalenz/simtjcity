// Role_Gate (Requirements 13.1, 13.2). The role comes only from `useCurrentRole()`; this file holds
// no role literal and delegates to `authorize`, so the Permission_Matrix stays the one source.
import { authorize, ROLES, type Permission, type Role } from '@simtj/contracts';
import type { RoleGrants } from '@simtj/playback';

const KNOWN_ROLES: ReadonlySet<string> = new Set(ROLES);

export type RoleGate = (permission: Permission) => boolean;

/** `isProjectMember: true` is valid because the shell renders the module only after the project loads. */
export function createRoleGate(role: Role | null): RoleGate {
  return (permission) =>
    role !== null &&
    KNOWN_ROLES.has(role) &&
    authorize({ role, permission, isProjectMember: true, isRunCreator: false }).allowed;
}

export function grantsFor(gate: RoleGate): RoleGrants {
  return {
    replay: gate('run.replay'),
    viewLive: gate('run.viewLive'),
    create: gate('run.create'),
    save: gate('scenarioVersion.save'),
  };
}
