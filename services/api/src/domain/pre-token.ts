// Pre_Token_Trigger core (Requirement 24; design "Pre_Token_Trigger"). Pure: no
// network, no AWS SDK, no environment read (24.5, 24.6). The only input is the
// list of group names Cognito puts in `request.groupConfiguration.groupsToOverride`.
import { resolveRole, type Role } from '@simtj/contracts';

/** The response block of a V2_0 pre token generation event (24.3). */
export interface PreTokenResponse {
  readonly claimsAndScopeOverrideDetails: {
    readonly groupOverrideDetails: { readonly groupsToOverride: [Role] };
  };
}

export type PreTokenResult =
  | { readonly ok: true; readonly role: Role; readonly response: PreTokenResponse }
  | { readonly ok: false };

/**
 * The override holds exactly the highest-ranked Role, so `cognito:groups` carries
 * one value (24.3). A list with no Role_Group, or no list, gives `ok: false`: an
 * empty override would issue a token without a role (24.4).
 */
export function buildPreTokenResponse(
  groupsToOverride: readonly string[] | null | undefined,
): PreTokenResult {
  if (!Array.isArray(groupsToOverride)) return { ok: false };
  const role = resolveRole(groupsToOverride as readonly string[]);
  if (role === null) return { ok: false };
  return {
    ok: true,
    role,
    response: {
      claimsAndScopeOverrideDetails: { groupOverrideDetails: { groupsToOverride: [role] } },
    },
  };
}
