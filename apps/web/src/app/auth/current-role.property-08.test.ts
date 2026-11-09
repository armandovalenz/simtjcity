// Feature: web-shell-auth, Property 8: The Current_Role comes only from a single valid group claim
// Validates: Requirements 17.1, 17.2, 17.3
import { ROLES } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createAuthModule } from './auth-module';
import { deriveCurrentRole } from './current-role';
import {
  createTestAuthEnv,
  jsonResponse,
  makeTokens,
  tokenEndpointBody,
} from './testing';

const NOW = 1_800_000_000;
const groupsArb = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.string(),
  fc.constant([]),
  fc.array(
    fc.oneof(
      fc.constantFrom(...ROLES),
      fc.constantFrom('simtj-admins', 'SIMTJ-ADMIN', 'admin', ''),
      fc.integer(),
      fc.constant(null),
    ),
    { minLength: 1, maxLength: 5 },
  ),
);

function expected(groups: unknown): string | null {
  if (Array.isArray(groups) && groups.length === 1 && ROLES.some((r) => r === groups[0])) {
    return groups[0] as string;
  }
  return null;
}

describe('Property 8: Current_Role comes only from a single valid group claim', () => {
  it('derives the role from the claim alone', () => {
    fc.assert(
      fc.property(groupsArb, (groups) => {
        expect(deriveCurrentRole(groups)).toBe(expected(groups));
      }),
    );
  });

  it('sign-in publishes the role of the ID token claim, whatever else names a role', async () => {
    await fc.assert(
      fc.asyncProperty(groupsArb, fc.constantFrom(...ROLES), async (groups, decoy) => {
        const tokens = makeTokens({ nowSeconds: NOW, groups });
        const env = createTestAuthEnv({
          nowSeconds: NOW,
          responder: () => jsonResponse(200, tokenEndpointBody(tokens)),
        });
        env.storage.setItem(
          'simtj.auth.pending',
          JSON.stringify({
            verifier: 'v',
            state: 's',
            correlationId: '44444444-4444-4444-8444-444444444444',
            returnTo: `/projects?role=${decoy}`,
          }),
        );
        const auth = createAuthModule(env.deps);
        const outcome = await auth.completeCallback(new URLSearchParams({ code: 'c', state: 's' }));
        expect(outcome.kind).toBe('signedIn');
        expect(env.claimsLog.at(-1)?.role).toBe(expected(groups));
      }),
    );
  });
});
