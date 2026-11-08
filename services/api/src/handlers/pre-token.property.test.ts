import { ROLES, ROLE_RANK, type Role } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createCapturingLogger } from '../log/logger.js';
import { buildPreTokenResponse } from '../domain/pre-token.js';
import { preTokenGeneration, type PreTokenGenerationEvent } from './pre-token.js';

const roleSubset = fc.subarray([...ROLES], { minLength: 0 });
// Near-misses and arbitrary names mixed with the real Role_Groups.
const noise = fc.oneof(
  fc.string({ maxLength: 20 }),
  fc.constantFrom(
    'SIMTJ-ADMIN',
    'simtj-admin ',
    ' simtj-player',
    'simtj-',
    'admin',
    'simtj-admin\n',
  ),
);
const groupList = fc
  .tuple(roleSubset, fc.array(noise, { maxLength: 8 }))
  .chain(([roles, extra]) => fc.shuffledSubarray([...roles, ...extra]).map((l) => l));
const withMixedRoles = fc
  .tuple(roleSubset, fc.array(noise, { maxLength: 8 }))
  .chain(([roles, extra]) =>
    fc.shuffledSubarray([...roles, ...extra], { minLength: roles.length + extra.length }),
  );
const triggerSource = fc.constantFrom(
  'TokenGeneration_Authentication',
  'TokenGeneration_RefreshTokens',
  'TokenGeneration_NewPasswordChallenge',
  'TokenGeneration_HostedAuth',
);

function expected(list: readonly string[]): Role | null {
  let best: Role | null = null;
  for (const name of list) {
    if ((ROLES as readonly string[]).includes(name)) {
      const role = name as Role;
      if (best === null || ROLE_RANK[role] > ROLE_RANK[best]) best = role;
    }
  }
  return best;
}

describe('Property 17: The Pre_Token_Trigger emits exactly the highest role or fails sign-in', () => {
  // Validates: Requirements 24.10, 24.2, 24.3, 24.4, 24.7
  it('Property 17 buildPreTokenResponse and the handler emit the single highest Role or throw', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(groupList, withMixedRoles), triggerSource, async (list, source) => {
        const role = expected(list);
        const built = buildPreTokenResponse(list);
        const event = {
          triggerSource: source,
          request: { groupConfiguration: { groupsToOverride: list } },
          response: {},
        } as PreTokenGenerationEvent;
        const handler = preTokenGeneration(createCapturingLogger(), () => 0);
        if (role === null) {
          expect(built).toEqual({ ok: false });
          await expect(handler(event)).rejects.toThrow('NO_ROLE');
          return;
        }
        expect(built.ok).toBe(true);
        if (built.ok) {
          expect(
            built.response.claimsAndScopeOverrideDetails.groupOverrideDetails.groupsToOverride,
          ).toEqual([role]);
        }
        const out = await handler(event);
        expect(out.response).toEqual({
          claimsAndScopeOverrideDetails: { groupOverrideDetails: { groupsToOverride: [role] } },
        });
        // The same list gives the same response for every triggerSource.
        const other = {
          triggerSource: 'TokenGeneration_RefreshTokens',
          request: { groupConfiguration: { groupsToOverride: list } },
          response: {},
        } as PreTokenGenerationEvent;
        expect((await handler(other)).response).toEqual(out.response);
      }),
    );
  });
});
