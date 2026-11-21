import { PERMISSION_MATRIX, ROLES } from '@simtj/contracts';
import { decideConnection } from '@simtj/realtime';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expectedIotAllow } from './expected-outcome.js';

const base = (role: (typeof ROLES)[number], isMember: boolean) => ({
  token: { ok: true as const, sub: 'u', groups: [role], exp: 1 },
  role,
  run: { found: true as const, projectId: 'prj-a' },
  project: 'active' as const,
  isMember,
});

describe('Feature: integrated-e2e', () => {
  it('Property 30: IoT authorization matches run.viewLive (Validates: Requirements 13.13)', () => {
    // Feature: integrated-e2e, Property 30: IoT authorization matches run.viewLive
    // @req REQ-INTEGRATED-E2E-13
    // The 8 Role x membership points, exhaustively (no budget override needed).
    for (const role of ROLES) {
      for (const member of [true, false]) {
        const d = decideConnection(base(role, member));
        const viewLive = PERMISSION_MATRIX[role]['run.viewLive'] === 'ALLOW';
        // Admin is exempt from membership (the projectScoped rule of expectedOutcome).
        const expected = viewLive && (role === 'simtj-admin' || member);
        expect(d.allowed, `${role} member=${String(member)}`).toBe(expected);
        expect(expectedIotAllow(role, role === 'simtj-admin' || member)).toBe(expected);
      }
    }
    // Generated run lookup and token outcomes: any failure denies, regardless of role.
    fc.assert(
      fc.property(
        fc.constantFrom(...ROLES),
        fc.boolean(),
        fc.constantFrom('found', 'missing', 'deleting', 'run-missing', 'bad-token', 'expired'),
        (role, member, scenario) => {
          const i = base(role, member);
          const input =
            scenario === 'run-missing' ? { ...i, run: { found: false as const } }
            : scenario === 'missing' ? { ...i, project: 'missing' as const }
            : scenario === 'deleting' ? { ...i, project: 'deleting' as const }
            : scenario === 'bad-token' ? { ...i, token: { ok: false as const, reason: 'TOKEN_INVALID' as const } }
            : scenario === 'expired' ? { ...i, token: { ok: false as const, reason: 'TOKEN_EXPIRED' as const } }
            : i;
          const d = decideConnection(input);
          if (scenario !== 'found') expect(d.allowed).toBe(false);
          else expect(d.allowed).toBe(expectedIotAllow(role, role === 'simtj-admin' || member));
        },
      ),
    );
  });
});
