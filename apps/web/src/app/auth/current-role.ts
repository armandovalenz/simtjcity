// Current_Role (Requirements 17.1 to 17.3): only the ID token's `cognito:groups` claim counts.
import { ROLES, type Role } from '@simtj/contracts';

export function deriveCurrentRole(groupsClaim: unknown): Role | null {
  if (!Array.isArray(groupsClaim) || groupsClaim.length !== 1) return null;
  const only: unknown = groupsClaim[0];
  return ROLES.find((role) => role === only) ?? null;
}
