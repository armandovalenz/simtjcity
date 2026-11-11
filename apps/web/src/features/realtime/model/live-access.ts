// Live_Permission_Check (Requirement 13). A display decision only (13.9): the Iot_Authorizer
// enforces. Membership is presumed true, because the project already loaded.
import { authorize, type Role } from '@simtj/contracts';

export function decideLiveAccess(role: Role | null): boolean {
  return authorize({
    role,
    permission: 'run.viewLive',
    isProjectMember: true,
    isRunCreator: false,
  }).allowed;
}
