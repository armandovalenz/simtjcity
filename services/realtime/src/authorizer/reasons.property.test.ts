import { authorize, PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { decideConnection, type DecisionInput, type ProjectState } from './decide.js';
import {
  baseScenarioArbitrary,
  createWorld,
  expectedOutcome,
  NOW_SECONDS,
} from './harness.testing.js';

const world = createWorld();

const tokenArbitrary: fc.Arbitrary<DecisionInput['token']> = fc.oneof(
  fc.constant({ ok: true as const, sub: 's', groups: [], exp: 1 }),
  fc
    .constantFrom<'TOKEN_INVALID' | 'TOKEN_EXPIRED'>('TOKEN_INVALID', 'TOKEN_EXPIRED')
    .map((reason) => ({
      ok: false as const,
      reason,
    })),
);
const inputArbitrary: fc.Arbitrary<DecisionInput> = fc.record({
  token: tokenArbitrary,
  role: fc.option(fc.constantFrom<Role>(...ROLES), { nil: null }),
  run: fc.oneof(
    fc.constant<DecisionInput['run']>({ found: false }),
    fc.constant<DecisionInput['run']>({ found: true, projectId: 'prj-1' }),
  ),
  project: fc.option(fc.constantFrom<ProjectState>('active', 'deleting', 'missing'), { nil: null }),
  isMember: fc.option(fc.boolean(), { nil: null }),
});

/** Independent reference for the precedence table (project and membership always supplied). */
function reference(i: DecisionInput): string | null {
  if (!i.token.ok) return i.token.reason;
  if (i.role === null || PERMISSION_MATRIX[i.role]['run.viewLive'] !== 'ALLOW')
    return 'ROLE_DENIED';
  if (!i.run.found || i.project === 'deleting' || i.project === 'missing') return 'RUN_NOT_FOUND';
  if (i.project === null) return null; // a required read is absent: not part of the table
  if (i.role !== 'simtj-admin') {
    if (i.isMember === null) return null;
    if (!i.isMember) return 'NOT_A_MEMBER';
  }
  return 'ALLOWED';
}

describe('Feature: realtime-mqtt', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW_SECONDS * 1000);
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  test('Property 2: Reason codes follow the precedence and never reach the caller (Validates: Requirements 12.1, 12.7, 12.8, 12.9)', async () => {
    fc.assert(
      fc.property(inputArbitrary, (i) => {
        const d = decideConnection(i);
        const ref = reference(i);
        if (ref !== null) expect(d.reason).toBe(ref);
        else expect(d.reason).toBe('AUTHORIZER_ERROR');
        if (i.token.ok && i.run.found && i.role !== null && i.project === 'active') {
          const isAdmin = i.role === 'simtj-admin';
          if (isAdmin || i.isMember !== null) {
            const a = authorize({
              role: i.role,
              permission: 'run.viewLive',
              isProjectMember: isAdmin || i.isMember === true,
              isRunCreator: false,
            });
            expect(d.allowed).toBe(a.allowed);
          }
        }
      }),
    );

    // Handler level: denied responses are byte-identical; one log line carrying the reason.
    const denied = new Set<string>();
    await fc.assert(
      fc.asyncProperty(baseScenarioArbitrary, async (base) => {
        const s = { ...base, project: 'active' as const, fault: null };
        const out = await world.invoke(s);
        expect(out.lines).toHaveLength(1);
        const log = JSON.parse(out.lines[0] ?? '{}') as Record<string, unknown>;
        expect(log['reason']).toBe(expectedOutcome(s).reason);
        expect(out.lines[0]).not.toContain(out.token === '' ? '\u0000' : out.token);
        if (!out.response.isAuthenticated) denied.add(JSON.stringify(out.response));
      }),
    );
    expect([...denied]).toEqual(['{"isAuthenticated":false}']);
  });
});
