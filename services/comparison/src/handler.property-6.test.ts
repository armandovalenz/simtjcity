import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { accessCaseArbitrary, expectedStatus, runAccessCase } from './testing/access-cases.js';

describe('Feature: scenario-comparison', () => {
  // Feature: scenario-comparison, Property 6: Endpoint access follows visibility first, then the Permission_Matrix
  it('Property 6: Endpoint access follows visibility first, then the Permission_Matrix (Validates: Requirements 15.1, 1.6, 1.9, 1.11, 1.12, 6.10, 13.3, 13.4, 15.3, 16.9)', async () => {
    const notFound = new Set<string>();
    await fc.assert(
      fc.asyncProperty(accessCaseArbitrary, async (c) => {
        const r = await runAccessCase(c);
        const status = expectedStatus(c);
        expect(r.status).toBe(status);
        if (status === 404) {
          // Identical status, code and message for missing and non-visible targets.
          expect(r.body['code']).toBe('NOT_FOUND');
          expect(r.body['message']).toBe('Not found.');
          expect(r.body['fieldErrors']).toBeUndefined();
          notFound.add(`${String(r.body['code'])}|${String(r.body['message'])}`);
        }
        if (status === 403) {
          expect(r.body['code']).toBe('FORBIDDEN');
          // An unrecognized role is refused before any project read.
          if (c.role === 'unrecognized' || c.role === 'empty' || c.role === 'absent') {
            expect(r.world.meta.callLog.length).toBe(r.metaCallsBeforeRequest);
          }
        }
        if (status === 200 || status === 201) expect(r.body['code']).toBeUndefined();
      }),
    );
    expect(notFound.size).toBeLessThanOrEqual(1);
  });

  it('example: the oracle matches the documented matrix for the three headline cases', () => {
    const base = { member: true, project: 'exists', pointer: true } as const;
    expect(expectedStatus({ ...base, role: 'simtj-player', endpoint: 'POST /comparisons' })).toBe(
      403,
    );
    expect(
      expectedStatus({
        ...base,
        member: false,
        role: 'simtj-scenario-runner',
        endpoint: 'POST /comparisons',
      }),
    ).toBe(404);
    expect(
      expectedStatus({
        ...base,
        member: false,
        role: 'simtj-admin',
        endpoint: 'GET /projects/{projectId}/comparisons',
      }),
    ).toBe(200);
  });
});
