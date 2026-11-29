// Requirement 17 criteria 30 to 34, 43 and 56: `approveCandidate` for a Helper proposal.
// In-memory ports only. The patch set validator is injected.
import { describe, expect, it } from 'vitest';
import {
  PROJECT,
  SOURCE_VERSION,
  PROPOSAL,
  candidateId,
  reverse,
} from '../../test/support/approval-world.js';
import { ADMIN_SUB, asAdmin, idem, json } from '../../test/support/harness.js';
import {
  helperWorld,
  noIssues,
  overrideDb,
  storeHelperProposal,
  storeSnapshot,
} from '../../test/support/helper-world.js';
import { FaultInjector, withFaults } from '../adapters/memory/faults.js';
import { readDecision } from '../domain/proposal-decisions.js';
import type { ApiEvent } from '../http/pipeline.js';
import { makeApproveCandidateRoute } from './approval.js';
import { rejectCandidateRoute } from '../routes/reject-candidate.js';

const route = makeApproveCandidateRoute(noIssues);
let counter = 0;
const nextKey = (): Record<string, string> =>
  idem(`idem-helper-approve-${String(++counter).padStart(6, '0')}`);
const approve = (
  ids: { proposalId: string; candidateId: string },
  expectedHeadVersionId: string,
  headers: Record<string, string> = nextKey(),
): ApiEvent =>
  asAdmin({ path: { projectId: PROJECT, ...ids }, body: { expectedHeadVersionId }, headers });
const versions = (h: Awaited<ReturnType<typeof helperWorld>>['h']) =>
  h.ports.db.items().filter((i) => String(i['SK']).startsWith('VERSION#'));

describe('approving a Helper proposal (17.30 to 17.34)', () => {
  it('writes an AI_APPROVED version with the caller, proposal and candidate IDs, then records ACCEPTED (17.32, 17.34)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const res = await route(approve(ids, SOURCE_VERSION), h.deps);
    expect(res.statusCode).toBe(201);
    expect(json(res)).toMatchObject({
      versionId: 'v000002',
      parentVersionId: SOURCE_VERSION,
      operationCount: 2,
      createdBy: { kind: 'AI_APPROVED', userId: ADMIN_SUB, ...ids },
    });
    const decision = await readDecision(h.ports.db, ids.proposalId, ids.candidateId);
    expect(decision).toMatchObject({ decision: 'ACCEPTED', decidedBy: ADMIN_SUB });
    expect(decision?.correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('an expectedHeadVersionId other than the source version is VERSION_CONFLICT with no write (17.31)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const before = storeSnapshot(h);
    const res = await route(approve(ids, 'v000002'), h.deps);
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('VERSION_CONFLICT');
    expect(storeSnapshot(h)).toEqual(before);
    expect(versions(h)).toHaveLength(1);
  });

  it('a REJECTED Decision_Record gives PROPOSAL_DECIDED (409) with no write (17.34)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    await rejectCandidateRoute(
      asAdmin({ path: { projectId: PROJECT, ...ids }, body: {}, headers: nextKey() }),
      h.deps,
    );
    const before = storeSnapshot(h);
    const res = await route(approve(ids, SOURCE_VERSION), h.deps);
    expect(res.statusCode).toBe(409);
    expect(json(res)['code']).toBe('PROPOSAL_DECIDED');
    expect(storeSnapshot(h)).toEqual(before);
    expect(versions(h)).toHaveLength(1);
  });

  it('a lost ACCEPTED marker does not fail the approval, and is logged (17.34)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const db = overrideDb(h.ports.db, {
      put: (item, cond) =>
        String(item['SK']).startsWith('DECISION#')
          ? Promise.reject(new Error('injected'))
          : h.ports.db.put(item, cond),
    });
    const res = await route(approve(ids, SOURCE_VERSION), { ...h.deps, db });
    expect(res.statusCode).toBe(201);
    expect(versions(h)).toHaveLength(2);
    expect(await readDecision(h.ports.db, ids.proposalId, ids.candidateId)).toBeNull();
    const lost = h.logger.lines
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .find((l) => l['errorCode'] === 'DECISION_RECORD_LOST');
    expect(lost).toMatchObject({ message: 'helper_proposal.decided', ...ids });
  });

  it('a second approval of an accepted proposal cannot create a second version', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    expect((await route(approve(ids, SOURCE_VERSION), h.deps)).statusCode).toBe(201);
    const again = await route(approve(ids, SOURCE_VERSION), h.deps);
    expect(again.statusCode).toBe(409);
    expect(versions(h)).toHaveLength(2);
  });

  it('a legacy planning proposal is unchanged: no origin checks, no Decision_Record (17.56)', async () => {
    const { h } = await helperWorld();
    const res = await route(
      asAdmin({
        path: { projectId: PROJECT, proposalId: PROPOSAL, candidateId: candidateId(0) },
        body: { expectedHeadVersionId: SOURCE_VERSION },
        headers: nextKey(),
      }),
      h.deps,
    );
    expect(res.statusCode).toBe(201);
    expect(h.ports.db.items().filter((i) => String(i['SK']).startsWith('DECISION#'))).toEqual([]);
  });

  it('merges the draft onto the source version (Requirement 16)', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const res = await route(approve(ids, SOURCE_VERSION), h.deps);
    const key = String(json(res)['interventionsS3Key']);
    const stored = JSON.parse(
      Buffer.from((await h.ports.blob.get(key))?.bytes ?? []).toString('utf8'),
    ) as { operations: unknown };
    expect(stored.operations).toEqual([reverse('op-s1', 1), reverse('op-h1', 5)]);
  });
});

describe('what the Idempotency_Record does with a failed approval (decides 17.43 wording)', () => {
  it('a non-retryable failure (VERSION_CONFLICT, 409) is stored and replayed for the same key', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const headers = nextKey();
    const first = await route(approve(ids, 'v000002', headers), h.deps);
    expect(first.statusCode).toBe(409);
    // Same key and same body: the stored failure comes back, whatever the store holds now.
    const second = await route(approve(ids, 'v000002', headers), h.deps);
    expect(second.statusCode).toBe(409);
    expect(json(second)).toEqual(json(first));
  });

  it('a retryable failure is not stored as final: the same key runs again and returns the version', async () => {
    const { h } = await helperWorld();
    const ids = await storeHelperProposal(h);
    const faults = new FaultInjector();
    faults.failNth('db.transact', 1, Object.assign(new Error('boom'), { name: 'Boom' }));
    const flaky = { ...h.deps, db: withFaults('db', h.ports.db, faults) };
    const headers = nextKey();
    const failed = await route(approve(ids, SOURCE_VERSION, headers), flaky);
    expect(failed.statusCode).toBe(500);
    expect(versions(h)).toHaveLength(1);
    const retried = await route(approve(ids, SOURCE_VERSION, headers), flaky);
    expect(retried.statusCode).toBe(201);
    expect(versions(h)).toHaveLength(2);
    // A second retry after success replays the same version (a lost 201).
    const replay = await route(approve(ids, SOURCE_VERSION, headers), flaky);
    expect(json(replay)['versionId']).toBe(json(retried)['versionId']);
    expect(versions(h)).toHaveLength(2);
  });
});
