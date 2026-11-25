import { PERMISSIONS, ROLES, authorize } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expectedIotAllow, expectedOutcome, matchesOutcome } from './expected-outcome.js';

describe('Feature: integrated-e2e', () => {
  it('Property 28: Expected_Outcome follows authorize (Validates: Requirements 13.6, 13.7, 13.8, 13.9, 7.19)', () => {
    // Feature: integrated-e2e, Property 28: Expected_Outcome follows authorize
    // @req REQ-INTEGRATED-E2E-13
    fc.assert(
      fc.property(fc.constantFrom(...ROLES), fc.constantFrom(...PERMISSIONS), fc.boolean(), fc.boolean(), fc.boolean(), (role, permission, projectScoped, isProjectMember, isRunCreator) => {
        const o = expectedOutcome({ role, permission, projectScoped, isProjectMember, isRunCreator });
        if (projectScoped && role !== 'simtj-admin' && !isProjectMember) {
          expect(o).toEqual({ kind: 'denied', status: 404 });
        } else {
          const a = authorize({ role, permission, isProjectMember: projectScoped ? isProjectMember : true, isRunCreator });
          expect(o.kind === 'allowed').toBe(a.allowed);
          if (!a.allowed) expect(o).toEqual({ kind: 'denied', status: 403 });
        }
      }),
    );
  });
  it('examples', () => {
    expect(expectedOutcome({ role: 'simtj-admin', permission: 'studyArea.prepare', projectScoped: true, isProjectMember: false, isRunCreator: false }).kind).toBe('allowed');
    expect(matchesOutcome({ kind: 'denied', status: 404 }, 404, 'NOT_FOUND')).toBe(true);
    expect(matchesOutcome({ kind: 'denied', status: 403 }, 404, 'NOT_FOUND')).toBe(false);
    expect(matchesOutcome({ kind: 'allowed' }, 200, null)).toBe(true);
    expect(typeof expectedIotAllow('simtj-admin', false)).toBe('boolean');
  });
});
