// Task 18.2: unit and handler tests for the approval merge (Requirements 23.1 to
// 23.9, 23.11). Everything runs on the in-memory ports; nothing touches AWS.
// The patch set validator is injected: the real engine adapter fails closed until
// `@simtj/scenario-engine` publishes its validation exports.
import { mergeCandidateOperations, type Operation } from '@simtj/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { PatchSetValidator } from '../domain/patch-set-validation.js';
import type { ApiEvent } from '../http/pipeline.js';
import {
  asAdmin,
  harness,
  idem,
  json,
  type Harness,
  ADMIN_SUB,
} from '../../test/support/harness.js';
import {
  OTHER_PROJECT,
  PROJECT,
  PROPOSAL,
  SCENARIO,
  SOURCE_VERSION,
  buildWorld,
  candidateId,
  checksumOf,
  phase,
  reverse,
  type World,
} from '../../test/support/approval-world.js';
import { scenarioKey } from '../store/items.js';
import { approveCandidateRoute, makeApproveCandidateRoute } from './approval.js';

const noIssues: PatchSetValidator = () => [];
const SOURCE_OPS: Operation[] = [reverse('op-s1', 1), phase('op-s2', 0, 0, 20)];
const CANDIDATE_OPS: Operation[] = [reverse('op-c1', 2), phase('op-c2', 0, 0, 45)];

let counter = 0;
const nextIdem = (): Record<string, string> =>
  idem(`idem-approval-${String(++counter).padStart(8, '0')}`);

const approve = (
  body: unknown,
  opts: {
    project?: string;
    proposal?: string;
    candidate?: string;
    headers?: Record<string, string>;
  } = {},
): ApiEvent =>
  asAdmin({
    path: {
      projectId: opts.project ?? PROJECT,
      proposalId: opts.proposal ?? PROPOSAL,
      candidateId: opts.candidate ?? candidateId(0),
    },
    body,
    headers: opts.headers ?? nextIdem(),
  });

async function snapshot(h: Harness): Promise<string> {
  const items = h.ports.db
    .items()
    .filter((i) => !String(i['PK']).startsWith('IDEMP#'))
    .map((i) => JSON.stringify(i))
    .sort();
  const objects: string[] = [];
  for (const key of h.ports.blob.currentKeys()) {
    const head = await h.ports.blob.head(key);
    objects.push(`${key}=${String(head?.etag)}`);
  }
  return JSON.stringify({ items, objects });
}

async function storedOperations(h: Harness, key: string): Promise<unknown> {
  const object = await h.ports.blob.get(key);
  return (JSON.parse(Buffer.from(object?.bytes ?? []).toString('utf8')) as { operations: unknown })
    .operations;
}

describe('POST …/ai/proposals/{proposalId}/candidates/{candidateId}/approve (23.1 to 23.12)', () => {
  let h: Harness;
  let world: World;
  const route = makeApproveCandidateRoute(noIssues);
  beforeEach(async () => {
    h = harness();
    world = await buildWorld(h, {
      sourceOps: SOURCE_OPS,
      candidates: [CANDIDATE_OPS, [reverse('op-d1', 3)]],
    });
  });

  it('writes v000002 as AI_APPROVED with the merge as its operations and the Source_Version as parent (23.5 to 23.7)', async () => {
    const res = await route(approve({ expectedHeadVersionId: SOURCE_VERSION }), h.deps);
    expect(res.statusCode).toBe(201);
    const version = json(res);
    expect(version).toMatchObject({
      versionId: 'v000002',
      parentVersionId: SOURCE_VERSION,
      demandRevisionId: 'demand-01aaaa',
      operationCount: 3,
      createdBy: {
        kind: 'AI_APPROVED',
        userId: ADMIN_SUB,
        proposalId: PROPOSAL,
        candidateId: candidateId(0),
      },
    });
    // op-s2 targets the same signal phase as op-c2, so the candidate replaces it.
    expect(await storedOperations(h, String(version['interventionsS3Key']))).toEqual(
      mergeCandidateOperations(SOURCE_OPS, CANDIDATE_OPS),
    );
  });

  it('the default export is the production route and needs the engine validator (fails closed, 500)', async () => {
    const before = await snapshot(h);
    const res = await approveCandidateRoute(
      approve({ expectedHeadVersionId: SOURCE_VERSION }),
      h.deps,
    );
    expect(res.statusCode).toBe(500);
    expect(json(res)['code']).toBe('INTERNAL_ERROR');
    expect(await snapshot(h)).toBe(before);
  });

  it('a proposal artifact whose checksum differs from the pointer is 400 and writes nothing (23.3)', async () => {
    const tampered = harness();
    await buildWorld(tampered, {
      sourceOps: SOURCE_OPS,
      candidates: [CANDIDATE_OPS],
      tamperProposal: true,
    });
    const before = await snapshot(tampered);
    const res = await route(approve({ expectedHeadVersionId: SOURCE_VERSION }), tampered.deps);
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(await snapshot(tampered)).toBe(before);
  });

  it('a tampered Source_Version object is 500 and logs SOURCE_CHECKSUM_MISMATCH (23.11)', async () => {
    const tampered = harness();
    await buildWorld(tampered, {
      sourceOps: SOURCE_OPS,
      candidates: [CANDIDATE_OPS],
      tamperSource: true,
    });
    const before = await snapshot(tampered);
    const res = await route(approve({ expectedHeadVersionId: SOURCE_VERSION }), tampered.deps);
    expect(res.statusCode).toBe(500);
    expect(json(res)['code']).toBe('INTERNAL_ERROR');
    expect(tampered.logger.lines.join('\n')).toContain('SOURCE_CHECKSUM_MISMATCH');
    expect(await snapshot(tampered)).toBe(before);
  });

  it.each([
    ['patchSet', { patchSet: { operations: [] } }],
    ['operations', { operations: [] }],
    ['parentVersionId', { parentVersionId: 'v000001' }],
  ])('a body with %s is 400 and writes nothing (23.4)', async (field, extra) => {
    const before = await snapshot(h);
    const res = await route(approve({ expectedHeadVersionId: SOURCE_VERSION, ...extra }), h.deps);
    expect(res.statusCode).toBe(400);
    expect(JSON.stringify(json(res)['fieldErrors'])).toContain(`/${field}`);
    expect(await snapshot(h)).toBe(before);
  });

  it('a stale expectedHeadVersionId is VERSION_CONFLICT naming the stored head (23.8)', async () => {
    const before = await snapshot(h);
    const res = await route(approve({ expectedHeadVersionId: 'v000009' }), h.deps);
    expect(res.statusCode).toBe(409);
    const body = json(res);
    expect(body['code']).toBe('VERSION_CONFLICT');
    expect(String(body['message'])).toContain(SOURCE_VERSION);
    expect(await snapshot(h)).toBe(before);
  });

  it('a repeated Idempotency-Key replays the first response and writes one version (23.9)', async () => {
    const headers = nextIdem();
    const first = await route(
      approve({ expectedHeadVersionId: SOURCE_VERSION }, { headers }),
      h.deps,
    );
    const afterFirst = await snapshot(h);
    const second = await route(
      approve({ expectedHeadVersionId: SOURCE_VERSION }, { headers }),
      h.deps,
    );
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(json(second)).toEqual(json(first));
    expect(await snapshot(h)).toBe(afterFirst);
  });

  it('the parent is the Source_Version even after the head moved (23.6, 23.8)', async () => {
    const first = await route(approve({ expectedHeadVersionId: SOURCE_VERSION }), h.deps);
    expect(first.statusCode).toBe(201);
    const second = await route(
      approve({ expectedHeadVersionId: 'v000002' }, { candidate: candidateId(1) }),
      h.deps,
    );
    expect(second.statusCode).toBe(201);
    expect(json(second)).toMatchObject({ versionId: 'v000003', parentVersionId: SOURCE_VERSION });
    // The Source_Version stays byte-identical (23.12).
    const source = await h.ports.blob.get(world.sourceKey);
    expect(checksumOf(source?.bytes ?? new Uint8Array())).toBe(checksumOf(world.sourceBytes));
    const scenario = await h.ports.db.get(scenarioKey(PROJECT, SCENARIO), { consistent: true });
    expect(scenario?.['headVersionId']).toBe('v000003');
  });

  it('a foreign project, an unknown proposal and an unknown candidate give the same 404 (23.1, 23.2)', async () => {
    const before = await snapshot(h);
    const foreign = await route(
      approve({ expectedHeadVersionId: SOURCE_VERSION }, { project: OTHER_PROJECT }),
      h.deps,
    );
    const unknown = await route(
      approve({ expectedHeadVersionId: SOURCE_VERSION }, { proposal: 'prop-01zzzz' }),
      h.deps,
    );
    const noCandidate = await route(
      approve({ expectedHeadVersionId: SOURCE_VERSION }, { candidate: 'cand-99' }),
      h.deps,
    );
    for (const res of [foreign, unknown, noCandidate]) {
      expect(res.statusCode).toBe(404);
      expect(json(res)['code']).toBe('NOT_FOUND');
    }
    expect(json(foreign)['message']).toBe(json(unknown)['message']);
    expect(json(foreign)['message']).toBe(json(noCandidate)['message']);
    expect(await snapshot(h)).toBe(before);
  });

  it('a validator ERROR on the merge is 400 with the issue path and writes nothing (23.5)', async () => {
    const failing = makeApproveCandidateRoute((patchSet) => [
      {
        code: 'INVARIANT_VIOLATED',
        severity: 'ERROR',
        message: 'Rejected by test validator.',
        opId: patchSet.operations[0]?.opId ?? 'none',
        affectedIds: [],
      },
    ]);
    const before = await snapshot(h);
    const res = await failing(approve({ expectedHeadVersionId: SOURCE_VERSION }), h.deps);
    expect(res.statusCode).toBe(400);
    expect(json(res)['code']).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(json(res)['fieldErrors'])).toContain('/operations/0');
    expect(await snapshot(h)).toBe(before);
  });
});
