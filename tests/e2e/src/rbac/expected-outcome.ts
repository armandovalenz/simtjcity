import { authorize, type Permission, type Role } from '@simtj/contracts';

export type Outcome = { readonly kind: 'allowed' } | { readonly kind: 'denied'; readonly status: 403 | 404 };

export interface OutcomeInput {
  readonly role: Role;
  readonly permission: Permission;
  readonly projectScoped: boolean;
  readonly isProjectMember: boolean;
  readonly isRunCreator: boolean;
}

export function expectedOutcome(i: OutcomeInput): Outcome {
  if (i.projectScoped && i.role !== 'simtj-admin' && !i.isProjectMember) {
    return { kind: 'denied', status: 404 };
  }
  const r = authorize({
    role: i.role,
    permission: i.permission,
    isProjectMember: i.projectScoped ? i.isProjectMember : true,
    isRunCreator: i.isRunCreator,
  });
  return r.allowed ? { kind: 'allowed' } : { kind: 'denied', status: 403 };
}

export function matchesOutcome(o: Outcome, status: number, code: string | null): boolean {
  if (o.kind === 'allowed') return status !== 403 && status !== 404;
  return o.status === 404 ? status === 404 && code === 'NOT_FOUND' : status === 403 && code === 'FORBIDDEN';
}

export function expectedIotAllow(role: Role | null, isProjectMember: boolean): boolean {
  return authorize({ role, permission: 'run.viewLive', isProjectMember, isRunCreator: false }).allowed;
}
