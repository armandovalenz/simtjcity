// Pure access decision (Requirements 1.6, 1.11, 1.12, 6.13, 13.3, 13.4, 15.3, 15.4).
import { authorize, AUTHZ_REASON_ERROR_CODE, type Role } from '@simtj/contracts';
import { COMPARISON_ENDPOINT_PERMISSIONS, type ComparisonEndpoint } from '../http/endpoints.js';

export type AccessDecision = { allow: true } | { allow: false; code: 'NOT_FOUND' | 'FORBIDDEN' };

export function decideAccess(i: {
  endpoint: ComparisonEndpoint;
  role: Role | null;
  targetExists: boolean;
  isProjectMember: boolean;
}): AccessDecision {
  if (i.role === null) return { allow: false, code: 'FORBIDDEN' };
  if (!i.targetExists) return { allow: false, code: 'NOT_FOUND' };
  const result = authorize({
    role: i.role,
    permission: COMPARISON_ENDPOINT_PERMISSIONS[i.endpoint],
    isProjectMember: i.isProjectMember,
    isRunCreator: false,
  });
  if (result.allowed) return { allow: true };
  return { allow: false, code: AUTHZ_REASON_ERROR_CODE[result.reason] };
}
