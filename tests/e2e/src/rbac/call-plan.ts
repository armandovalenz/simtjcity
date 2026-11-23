import type { Role } from '@simtj/contracts';
import type { E2eUserKey } from '../identity/e2e-users.js';
import type { RouteEntry } from './route-catalog.js';

/** Role -> caller (D-07): User_D admin, User_A scenario-admin, User_B runner, User_C player. */
export const ROLE_CALLER: Readonly<Record<Role, E2eUserKey>> = {
  'simtj-admin': 'User_D',
  'simtj-scenario-admin': 'User_A',
  'simtj-scenario-runner': 'User_B',
  'simtj-player': 'User_C',
};
const ROLE_ORDER: readonly Role[] = ['simtj-admin', 'simtj-scenario-admin', 'simtj-scenario-runner', 'simtj-player'];

export interface PlannedCall {
  readonly route: RouteEntry;
  readonly role: Role;
  readonly caller: E2eUserKey;
  readonly isProjectMember: boolean;
  /** Which project the call targets: the one the caller is a member of, or the other. */
  readonly project: 'member' | 'other' | 'none';
  readonly isRunCreator: boolean;
  /** Distinct per destructive call so the TargetFactory builds a fresh target. */
  readonly targetKey: string | null;
  /** True when the Player substitution applied (D-07): both member calls use `isRunCreator: false`. */
  readonly playerSubstituted: boolean;
}

export function routeId(r: RouteEntry): string {
  return `${r.method} ${r.pathTemplate}`;
}

export function planMatrixCalls(routes: readonly RouteEntry[]): PlannedCall[] {
  const out: PlannedCall[] = [];
  for (const route of routes) {
    for (const role of ROLE_ORDER) {
      // Membership states: project-scoped routes get member and non-member; others get both
      // states as well (E2E-10) so a route wrongly gated on membership is caught.
      for (const isProjectMember of [true, false]) {
        const splits = route.usesRunCreator && isProjectMember ? [true, false] : [false];
        for (const creatorCandidate of splits) {
          const player = role === 'simtj-player' && route.usesRunCreator && isProjectMember;
          const isRunCreator = player ? false : creatorCandidate;
          if (player && creatorCandidate) continue; // the Player substitution collapses the creator split
          const idx = out.length;
          out.push({
            route,
            role,
            caller: ROLE_CALLER[role],
            isProjectMember,
            project: route.projectScoped ? (isProjectMember ? 'member' : 'other') : 'none',
            isRunCreator,
            targetKey: route.destructive ? `${routeId(route)}#${String(idx)}` : null,
            playerSubstituted: player,
          });
        }
      }
    }
  }
  return out;
}
