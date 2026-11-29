// Requirement 17 criteria 35 to 38 and 46: the reject route. In-memory ports only.
import { describe, expect, it } from 'vitest';
import {
  OTHER_PROJECT,
  PROJECT,
  PROPOSAL,
  candidateId as legacyCandidateId,
} from '../../test/support/approval-world.js';
import {
  ADMIN_SUB,
  USER_A_SUB,
  USER_B_SUB,
  asAdmin,
  asRole,
  idem,
  json,
  seedMember,
} from '../../test/support/harness.js';
import { T0 } from '../../test/support/approval-world.js';
import {
  helperWorld,
  storeHelperProposal,
  storeSnapshot,
} from '../../test/support/helper-world.js';
import { recordAccepted } from '../domain/proposal-decisions.js';
import { rejectCandidateRoute } from './reject-candidate.js';

let counter = 0;
const nextKey = (): Record<string, string> =>
  idem(`idem-reject-${String(++counter).padStart(8, '0')}`);
const reject = (
  ids: { proposalId: string; candidateId: string },
  opts: { project?: string; body?: unknown; headers?: Record<string, string> } = {},
) =>
  asAdmin({
    path: { projectId: opts.project ?? PROJECT, ...ids },
    body: opts.body ?? {},
    headers: opts.headers ?? nextKey(),
  });

describe('POST …/candidates/{candidateId}/reject (17.35 to 17.38)', () => {
  it('records REJECTED, returns 200 with a CandidateDecision, and changes nothing else (17.36)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const before = storeSnapshot(h);
    const keysBefore = h.ports.blob.currentKeys();
    const res = await rejectCandidateRoute(reject(ids), h.deps);
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ ...ids, decision: 'REJECTED' });
    expect(json(res)['decidedAt']).toBe(h.ports.clock.now().toISOString());
    const after = storeSnapshot(h);
    expect(after.filter((line) => !before.includes(line))).toHaveLength(1);
    expect(before.every((line) => after.includes(line))).toBe(true);
    expect(h.ports.blob.currentKeys()).toEqual(keysBefore);
    expect(h.ports.db.items().filter((i) => String(i['SK']).startsWith('VERSION#'))).toHaveLength(
      1,
    );
  });

  it('accepts an empty request body as {}', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const res = await rejectCandidateRoute(
      asAdmin({ path: { projectId: PROJECT, ...ids }, headers: nextKey() }),
      h.deps,
    );
    expect(res.statusCode).toBe(200);
  });

  it('a field in the body is rejected, and nothing is written (RejectCandidateRequest is strict)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const before = storeSnapshot(h);
    const res = await rejectCandidateRoute(reject(ids, { body: { reason: 'x' } }), h.deps);
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(storeSnapshot(h)).toEqual(before);
  });

  it('a repeat by the same caller, with the same or another key, returns the same body (17.37)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const headers = nextKey();
    const first = json(await rejectCandidateRoute(reject(ids, { headers }), h.deps));
    h.ports.clock.advanceSeconds(30);
    const sameKey = await rejectCandidateRoute(reject(ids, { headers }), h.deps);
    const otherKey = await rejectCandidateRoute(reject(ids), h.deps);
    expect(json(sameKey)).toEqual(first);
    expect(otherKey.statusCode).toBe(200);
    expect(json(otherKey)).toEqual(first);
  });

  it('after ACCEPTED the answer is PROPOSAL_DECIDED (409) and the record is kept (17.37)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    expect(
      await recordAccepted(h.ports.db, {
        projectId: PROJECT,
        ...ids,
        sub: ADMIN_SUB,
        decidedAt: T0,
        correlationId: '66666666-6666-4666-8666-666666666666',
      }),
    ).toBe(true);
    const before = storeSnapshot(h);
    const res = await rejectCandidateRoute(reject(ids), h.deps);
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('PROPOSAL_DECIDED');
    expect(json(res)['retryable']).toBe(false);
    expect(storeSnapshot(h)).toEqual(before);
  });

  it('a record held by another caller is PROPOSAL_DECIDED', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    await seedMember(h, PROJECT, T0, USER_A_SUB);
    expect((await rejectCandidateRoute(reject(ids), h.deps)).statusCode).toBe(200);
    const res = await rejectCandidateRoute(
      asRole('simtj-scenario-admin', USER_A_SUB, {
        path: { projectId: PROJECT, ...ids },
        body: {},
        headers: nextKey(),
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(409);
  });

  it.each([['a missing proposal', { proposalId: 'prop-zzzz', candidateId: 'cand-zzzz' }]])(
    '%s is 404',
    async (_name, ids) => {
      const { h } = await helperWorld();
      const res = await rejectCandidateRoute(reject(ids), h.deps);
      expect(res.statusCode).toBe(404);
    },
  );

  it('a proposal of another project, a wrong candidate and a legacy proposal are the same 404', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const before = storeSnapshot(h);
    const foreign = await rejectCandidateRoute(reject(ids, { project: OTHER_PROJECT }), h.deps);
    const wrongCandidate = await rejectCandidateRoute(
      reject({ proposalId: ids.proposalId, candidateId: 'cand-other' }),
      h.deps,
    );
    const legacy = await rejectCandidateRoute(
      reject({ proposalId: PROPOSAL, candidateId: legacyCandidateId(0) }),
      h.deps,
    );
    for (const res of [foreign, wrongCandidate, legacy]) {
      expect(res.statusCode).toBe(404);
      expect(json(res)['code']).toBe('NOT_FOUND');
    }
    expect(storeSnapshot(h)).toEqual(before);
  });

  it('requires proposal.approve and membership on every call (17.46)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    await seedMember(h, PROJECT, T0, USER_A_SUB);
    const before = storeSnapshot(h);
    const runner = await rejectCandidateRoute(
      asRole('simtj-scenario-runner', USER_A_SUB, {
        path: { projectId: PROJECT, ...ids },
        body: {},
        headers: nextKey(),
      }),
      h.deps,
    );
    expect(runner.statusCode).toBe(403);
    const stranger = await rejectCandidateRoute(
      asRole('simtj-scenario-admin', USER_B_SUB, {
        path: { projectId: PROJECT, ...ids },
        body: {},
        headers: nextKey(),
      }),
      h.deps,
    );
    expect(stranger.statusCode).toBe(404);
    expect(storeSnapshot(h)).toEqual(before);
  });

  it('logs the decision with IDs only', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    await rejectCandidateRoute(reject(ids), h.deps);
    const line = h.logger.lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => l['message'] === 'helper_proposal.decided');
    expect(line).toMatchObject({ ...ids, outcome: 'REJECTED', projectId: PROJECT });
  });
});
