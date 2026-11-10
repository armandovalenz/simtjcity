import { PERMISSION_MATRIX, ROLES } from '@simtj/contracts';
import { describe, expect, it } from 'vitest';
import { COMPARISON_ENDPOINT_PERMISSIONS, type ComparisonEndpoint } from '../http/endpoints.js';
import { decideAccess } from './decide-access.js';

const POST: ComparisonEndpoint = 'POST /comparisons';
const base = { endpoint: POST, targetExists: true, isProjectMember: true } as const;

describe('decideAccess', () => {
  it('a 3D Player member on POST /comparisons gets FORBIDDEN', () => {
    expect(decideAccess({ ...base, role: 'simtj-player' })).toEqual({
      allow: false,
      code: 'FORBIDDEN',
    });
  });
  it('a non-member Scenario Runner gets NOT_FOUND', () => {
    expect(
      decideAccess({ ...base, role: 'simtj-scenario-runner', isProjectMember: false }),
    ).toEqual({
      allow: false,
      code: 'NOT_FOUND',
    });
  });
  it('an Admin non-member is allowed', () => {
    expect(decideAccess({ ...base, role: 'simtj-admin', isProjectMember: false })).toEqual({
      allow: true,
    });
  });
  it('a null role is FORBIDDEN, even for a missing target', () => {
    expect(decideAccess({ ...base, role: null, targetExists: false })).toEqual({
      allow: false,
      code: 'FORBIDDEN',
    });
  });
  it('a missing target is NOT_FOUND for any recognized role', () => {
    for (const role of ROLES) {
      expect(decideAccess({ ...base, role, targetExists: false })).toEqual({
        allow: false,
        code: 'NOT_FOUND',
      });
    }
  });
  it('agrees with the Permission_Matrix for every endpoint, role and membership', () => {
    for (const endpoint of Object.keys(COMPARISON_ENDPOINT_PERMISSIONS) as ComparisonEndpoint[]) {
      for (const role of ROLES) {
        for (const isProjectMember of [true, false]) {
          const d = decideAccess({ endpoint, role, targetExists: true, isProjectMember });
          const grant =
            PERMISSION_MATRIX[role][COMPARISON_ENDPOINT_PERMISSIONS[endpoint]] !== 'DENY';
          const member = role === 'simtj-admin' || isProjectMember;
          expect(d.allow).toBe(member && grant);
          if (!d.allow) expect(d.code).toBe(member ? 'FORBIDDEN' : 'NOT_FOUND');
        }
      }
    }
  });
});
