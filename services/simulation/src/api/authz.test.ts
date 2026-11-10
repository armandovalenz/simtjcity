import fc from 'fast-check';
import { PERMISSION_MATRIX, ROLES, type Role } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { RecordingLogger } from '../../test/fakes.js';
import {
  ENDPOINT_PERMISSIONS,
  authenticate,
  decideAccess,
  parseGroupsClaim,
  type Endpoint,
} from './authz.js';
import { SimulationError } from '../errors/safe-error.js';

const SUB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const args = {
  endpoint: 'POST /runs' as const,
  routeKey: 'POST /runs',
  requestId: 'r',
  correlationId: 'c',
};

describe('Caller extraction (step 2): claims only, exactly one role (18.1, 18.2)', () => {
  const ok = (groups: unknown) =>
    authenticate(new RecordingLogger(), args, { sub: SUB, 'cognito:groups': groups });

  it('resolves one known role from an array, a bracket string or a bare name', () => {
    for (const groups of [['simtj-player'], '[simtj-player]', 'simtj-player', '["simtj-player"]']) {
      expect(ok(groups)).toEqual({ sub: SUB, role: 'simtj-player' });
    }
  });

  it('denies no groups, two groups and an unknown group with 403', () => {
    const log = new RecordingLogger();
    for (const groups of [undefined, [], ['simtj-player', 'simtj-admin'], ['wizard'], 42, '']) {
      expect(() => authenticate(log, args, { sub: SUB, 'cognito:groups': groups })).toThrow(
        SimulationError,
      );
    }
    expect(() => authenticate(log, args, undefined)).toThrow(SimulationError);
    expect(() => authenticate(log, args, { 'cognito:groups': ['simtj-admin'] })).toThrow(
      SimulationError,
    );
  });

  it('logs a denial with the role, permission, route key and status, and no token or sub (18.14)', () => {
    const log = new RecordingLogger();
    expect(() =>
      authenticate(log, args, { sub: SUB, 'cognito:groups': ['wizard'], token: 'eyJ.a.b' }),
    ).toThrow();
    expect(log.calls).toHaveLength(1);
    expect(log.calls[0]).toMatchObject({
      event: 'ACCESS_DENIED',
      fields: { permission: 'run.create', routeKey: 'POST /runs', httpStatus: 403 },
    });
    expect(JSON.stringify(log.calls)).not.toContain(SUB);
    expect(JSON.stringify(log.calls)).not.toContain('eyJ');
  });

  it('parseGroupsClaim rejects malformed shapes', () => {
    expect(parseGroupsClaim('[a, b]')).toBeNull();
    expect(parseGroupsClaim({})).toBeNull();
    expect(parseGroupsClaim([1])).toBeNull();
    expect(parseGroupsClaim('["a",1]')).toBeNull();
    expect(parseGroupsClaim('[a b]')).toEqual(['a', 'b']);
  });
});

describe('decideAccess (steps 2, 5, 6)', () => {
  const endpoints = Object.keys(ENDPOINT_PERMISSIONS) as Endpoint[];

  it('missing role: 403; missing project: 404; non-member: 404; member without grant: 403', () => {
    const base = { endpoint: 'POST /runs' as const, isRunCreator: false };
    expect(
      decideAccess({ ...base, role: null, projectExists: true, isProjectMember: true }),
    ).toEqual({ allow: false, status: 403 });
    expect(
      decideAccess({ ...base, role: 'simtj-admin', projectExists: false, isProjectMember: false }),
    ).toEqual({ allow: false, status: 404 });
    expect(
      decideAccess({
        ...base,
        role: 'simtj-scenario-runner',
        projectExists: true,
        isProjectMember: false,
      }),
    ).toEqual({ allow: false, status: 404 });
    expect(
      decideAccess({ ...base, role: 'simtj-player', projectExists: true, isProjectMember: true }),
    ).toEqual({ allow: false, status: 403 });
    expect(
      decideAccess({ ...base, role: 'simtj-admin', projectExists: true, isProjectMember: false }),
    ).toEqual({ allow: true });
  });

  it('cancel needs the creator for a scenario-runner (18.9)', () => {
    const base = {
      endpoint: 'POST /runs/{runId}/cancel' as const,
      role: 'simtj-scenario-runner' as Role,
      projectExists: true,
      isProjectMember: true,
    };
    expect(decideAccess({ ...base, isRunCreator: true })).toEqual({ allow: true });
    expect(decideAccess({ ...base, isRunCreator: false })).toEqual({ allow: false, status: 403 });
  });

  it('every endpoint asks for the documented permission', () => {
    expect(ENDPOINT_PERMISSIONS).toEqual({
      'POST /runs': ['run.create'],
      'GET /runs/{runId}': ['run.viewLive', 'run.replay'],
      'GET /runs/{runId}/results': ['run.replay'],
      'POST /runs/{runId}/cancel': ['run.cancel'],
      'GET /scenarios/{scenarioId}/runs': ['project.view'],
    });
  });

  it('agrees with PERMISSION_MATRIX over all roles, endpoints and flags (model check)', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<Role | null>(...ROLES, null),
        fc.constantFrom(...endpoints),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        (role, endpoint, projectExists, isProjectMember, isRunCreator) => {
          const got = decideAccess({
            endpoint,
            role,
            projectExists,
            isProjectMember,
            isRunCreator,
          });
          let expected: { allow: true } | { allow: false; status: 403 | 404 };
          if (role === null) expected = { allow: false, status: 403 };
          else if (!projectExists) expected = { allow: false, status: 404 };
          else if (role !== 'simtj-admin' && !isProjectMember)
            expected = { allow: false, status: 404 };
          else {
            const grants = ENDPOINT_PERMISSIONS[endpoint].map((p) => PERMISSION_MATRIX[role][p]);
            const allowed = grants.some(
              (g) => g === 'ALLOW' || (g === 'ALLOW_IF_RUN_CREATOR' && isRunCreator),
            );
            expected = allowed ? { allow: true } : { allow: false, status: 403 };
          }
          expect(got).toEqual(expected);
        },
      ),
    );
  });
});
