// The `approval` component serves both the approve and the reject route keys.
import { describe, expect, it } from 'vitest';
import { routesOf } from '../http/dispatch.js';
import { REJECT_ROUTE_KEY, rejectCandidateRoute } from '../routes/reject-candidate.js';
import { approveCandidateRoute, handler } from './approval.js';

describe('approval dispatcher', () => {
  it('registers approve and reject route keys', () => {
    const routes = routesOf(handler);
    expect(Object.keys(routes ?? {}).sort()).toEqual([
      'POST /projects/{projectId}/ai/proposals/{proposalId}/candidates/{candidateId}/approve',
      REJECT_ROUTE_KEY,
    ]);
    expect(routes?.[REJECT_ROUTE_KEY]).toBe(rejectCandidateRoute);
    expect(Object.values(routes ?? {})).toContain(approveCandidateRoute);
  });
  it('answers an unknown route key with 404', async () => {
    const res = await handler({ routeKey: 'POST /nope' });
    expect(res.statusCode).toBe(404);
  });
});
