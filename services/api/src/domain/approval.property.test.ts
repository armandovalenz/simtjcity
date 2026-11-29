// Tasks 18.3 to 18.6. Properties 5, 28, 29 and 30 of the geospatial-persistence
// design, over the in-memory DynamoDB and S3 models. The patch set validator is
// injected (the real engine adapter fails closed until scenario-engine lands); the
// merge is `mergeCandidateOperations` from `@simtj/contracts`, not a local copy.
import {
  mergeCandidateOperations,
  operationTargetKey,
  parseContract,
  type Operation,
} from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  AREA,
  DEMAND,
  NET,
  PROJECT,
  PROPOSAL,
  SCENARIO,
  SOURCE_VERSION,
  T0,
  buildWorld,
  candidateId,
  checksumOf,
  phase,
  reverse,
} from '../../test/support/approval-world.js';
import { ADMIN_SUB, harness, type Harness } from '../../test/support/harness.js';
import { DomainError } from '../http/errors.js';
import {
  projectPk,
  scenarioKey,
  scenarioVersionKey,
  zoneSetPointerToItem,
} from '../store/items.js';
import { approveCandidate } from './approval.js';
import type { PatchSetValidator } from './patch-set-validation.js';
import { createVersion } from './versions.js';

const noIssues: PatchSetValidator = () => [];

// 10 edge targets, then 4 signal-phase targets. Distinct indexes are distinct targets.
const TARGET_COUNT = 14;
function opOn(opId: string, target: number, seconds: number): Operation {
  if (target < 10) return reverse(opId, target);
  const t = target - 10;
  return phase(opId, t >> 1, t & 1, seconds);
}
const targetsArb = fc.uniqueArray(fc.integer({ min: 0, max: TARGET_COUNT - 1 }), {
  minLength: 0,
  maxLength: TARGET_COUNT,
});
const opsArb = (prefix: string): fc.Arbitrary<Operation[]> =>
  fc
    .tuple(targetsArb, fc.array(fc.integer({ min: 1, max: 300 }), { minLength: 14, maxLength: 14 }))
    .map(([targets, secs]) =>
      targets.map((t, i) => opOn(`op-${prefix}${String(i)}`, t, secs[i] ?? 30)),
    );

const parseOps = (bytes: Uint8Array | undefined): Operation[] =>
  (JSON.parse(Buffer.from(bytes ?? []).toString('utf8')) as { operations: Operation[] }).operations;

async function snapshot(h: Harness): Promise<string> {
  const items = h.ports.db
    .items()
    .map((i) => JSON.stringify(i))
    .sort();
  const objects: string[] = [];
  for (const key of h.ports.blob.currentKeys()) {
    const head = await h.ports.blob.head(key);
    objects.push(`${key}=${String(head?.etag)}`);
  }
  return JSON.stringify({ items, objects });
}

const approve = (
  h: Harness,
  candidate: number,
  expectedHeadVersionId: string,
  validator: PatchSetValidator = noIssues,
) =>
  approveCandidate(h.deps, {
    projectId: PROJECT,
    proposalId: PROPOSAL,
    candidateId: candidateId(candidate),
    sub: ADMIN_SUB,
    request: { expectedHeadVersionId },
    validator,
    correlationId: '55555555-5555-4555-8555-555555555555',
  });

async function headOf(h: Harness): Promise<string> {
  const item = await h.ports.db.get(scenarioKey(PROJECT, SCENARIO), { consistent: true });
  return String(item?.['headVersionId']);
}

async function seedDemand(h: Harness): Promise<void> {
  await h.ports.db.put({
    PK: projectPk(PROJECT),
    SK: `DEMAND#${DEMAND}`,
    ProjectItemsPK: `PROJECTITEMS#${PROJECT}`,
    demandRevisionId: DEMAND,
    networkRevisionId: NET,
    zoneSetRevisionId: 'zones-01aaaa',
    status: 'READY',
    createdAt: T0,
  });
  await h.ports.db.put(
    zoneSetPointerToItem({
      schemaVersion: '1.0.0',
      projectId: PROJECT,
      areaId: AREA,
      zoneSetRevisionId: 'zones-01aaaa',
      parentZoneSetRevisionId: null,
      networkRevisionId: NET,
      manifestS3Key: `projects/${PROJECT}/areas/${AREA}/zone-sets/zones-01aaaa/manifest.json`,
      manifestChecksum: `sha256:${'0'.repeat(64)}`,
      status: 'READY',
      createdBy: ADMIN_SUB,
      createdAt: T0,
    }),
  );
}

describe('approveCandidate properties', () => {
  it('Property 28: an approved version stores exactly the merge of the candidate onto the Source_Version. Validates: Requirements 23.13, 23.5, 23.7, 23.12', async () => {
    await fc.assert(
      fc.asyncProperty(opsArb('s'), opsArb('c'), async (sourceOps, candidateOps) => {
        const h = harness();
        const world = await buildWorld(h, { sourceOps, candidates: [candidateOps] });
        const sourceItemBefore = await h.ports.db.get(
          scenarioVersionKey(SCENARIO, SOURCE_VERSION),
          {
            consistent: true,
          },
        );
        const version = await approve(h, 0, SOURCE_VERSION);
        const stored = await h.ports.blob.get(version.interventionsS3Key);
        const ops = parseOps(stored?.bytes);

        expect(ops).toEqual(mergeCandidateOperations(sourceOps, candidateOps));
        const candidateTargets = new Set(candidateOps.map(operationTargetKey));
        for (const op of candidateOps) expect(ops).toContainEqual(op);
        for (const op of sourceOps) {
          expect(ops.some((o) => o.opId === op.opId && o.type === op.type)).toBe(
            !candidateTargets.has(operationTargetKey(op)),
          );
        }
        const keys = ops.map(operationTargetKey);
        expect(new Set(keys).size).toBe(keys.length);
        expect(version.operationCount).toBe(ops.length);
        expect(version.interventionsChecksum).toBe(checksumOf(stored?.bytes ?? new Uint8Array()));
        // Source_Version item and object are untouched (23.12).
        expect(
          await h.ports.db.get(scenarioVersionKey(SCENARIO, SOURCE_VERSION), { consistent: true }),
        ).toEqual(sourceItemBefore);
        const source = await h.ports.blob.get(world.sourceKey);
        expect(checksumOf(source?.bytes ?? new Uint8Array())).toBe(checksumOf(world.sourceBytes));
      }),
    );
  });

  it('Property 29: re-merging the candidate into an approved version changes nothing. Validates: Requirements 23.14', async () => {
    await fc.assert(
      fc.asyncProperty(opsArb('s'), opsArb('c'), async (sourceOps, candidateOps) => {
        const h = harness();
        await buildWorld(h, { sourceOps, candidates: [candidateOps] });
        const version = await approve(h, 0, SOURCE_VERSION);
        const stored = parseOps((await h.ports.blob.get(version.interventionsS3Key))?.bytes);
        expect(mergeCandidateOperations(stored, candidateOps)).toEqual(stored);
      }),
    );
  });

  type RejectMode = 'duplicateOpId' | 'tooMany' | 'unknownEdge' | 'validatorError';
  it('Property 30: a rejected Merged_Patch_Set writes nothing. Validates: Requirements 23.15, 23.5', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<RejectMode>('duplicateOpId', 'tooMany', 'unknownEdge', 'validatorError'),
        opsArb('s'),
        opsArb('c'),
        fc.integer({ min: 0, max: TARGET_COUNT - 2 }),
        async (mode, baseSource, baseCandidate, shift) => {
          let sourceOps = baseSource;
          let candidateOps = baseCandidate;
          let validator: PatchSetValidator = noIssues;
          if (mode === 'duplicateOpId') {
            // A source op survives (its target is absent from the candidate) and the
            // candidate reuses its opId on another target.
            sourceOps = [opOn('op-dup', 0, 30)];
            candidateOps = [opOn('op-dup', 1 + (shift % (TARGET_COUNT - 1)), 40)];
          } else if (mode === 'tooMany') {
            sourceOps = Array.from({ length: 150 }, (_, i) => reverse(`op-s${String(i)}`, i));
            candidateOps = Array.from({ length: 60 }, (_, i) =>
              reverse(`op-c${String(i)}`, 150 + i),
            );
          } else if (mode === 'unknownEdge') {
            candidateOps = [
              ...baseCandidate,
              { opId: 'op-bad', type: 'REVERSE_DIRECTION', edgeId: 'edge-9999' },
            ];
          } else {
            candidateOps = [...baseCandidate, reverse('op-extra', 200 + shift)];
            validator = (patchSet) => [
              {
                code: 'INVARIANT_VIOLATED',
                severity: 'ERROR',
                message: 'Rejected by test validator.',
                opId: patchSet.operations[0]?.opId ?? 'none',
                affectedIds: [],
              },
            ];
          }
          const h = harness();
          await buildWorld(h, { sourceOps, candidates: [candidateOps] });
          const before = await snapshot(h);
          const error = await approve(h, 0, SOURCE_VERSION, validator).then(
            () => null,
            (e: unknown) => e,
          );
          expect(error).toBeInstanceOf(DomainError);
          const code = (error as DomainError).code;
          if (mode === 'unknownEdge') expect(code).toBe('UNKNOWN_REFERENCE');
          else expect(['VALIDATION_ERROR', 'CONFLICTING_OPERATIONS']).toContain(code);
          expect(await snapshot(h)).toBe(before);
          expect(await headOf(h)).toBe(SOURCE_VERSION);
        },
      ),
    );
  });

  type Action =
    { kind: 'save'; parentPick: number; ops: Operation[] } | { kind: 'approve'; candidate: number };
  const actionArb: fc.Arbitrary<Action> = fc.oneof(
    fc.record({
      kind: fc.constant('save' as const),
      parentPick: fc.nat(100),
      ops: opsArb('u'),
    }),
    fc.record({ kind: fc.constant('approve' as const), candidate: fc.integer({ min: 0, max: 1 }) }),
  );
  it('Property 5: only the Approval_Endpoint writes AI_APPROVED, and stored operations equal their source. Validates: Requirements 23.10, 4.8, 23.6, 23.7', async () => {
    await fc.assert(
      fc.asyncProperty(
        opsArb('s'),
        opsArb('c'),
        opsArb('d'),
        fc.array(actionArb, { minLength: 1, maxLength: 6 }),
        async (sourceOps, cand0, cand1, actions) => {
          const h = harness();
          await buildWorld(h, { sourceOps, candidates: [cand0, cand1] });
          await seedDemand(h);
          const candidates = [cand0, cand1];
          // Model: versionId -> expected operations and origin.
          const model = new Map<string, { ai: boolean; ops: Operation[]; candidate?: number }>();
          const versionIds = [SOURCE_VERSION];
          for (const action of actions) {
            const head = await headOf(h);
            if (action.kind === 'save') {
              const parent = versionIds[action.parentPick % versionIds.length] ?? SOURCE_VERSION;
              const version = await createVersion(h.deps, {
                projectId: PROJECT,
                scenarioId: SCENARIO,
                sub: ADMIN_SUB,
                validator: noIssues,
                request: {
                  parentVersionId: parent,
                  expectedHeadVersionId: head,
                  demandRevisionId: DEMAND,
                  patchSet: {
                    schemaVersion: '1.0.0',
                    baseNetworkRevisionId: NET,
                    operations: action.ops,
                  },
                },
              });
              model.set(version.versionId, { ai: false, ops: action.ops });
              versionIds.push(version.versionId);
            } else {
              const version = await approve(h, action.candidate, head);
              model.set(version.versionId, {
                ai: true,
                ops: mergeCandidateOperations(sourceOps, candidates[action.candidate] ?? []),
                candidate: action.candidate,
              });
              versionIds.push(version.versionId);
            }
          }
          for (const [versionId, expected] of model) {
            const item = await h.ports.db.get(scenarioVersionKey(SCENARIO, versionId), {
              consistent: true,
            });
            const parsed = parseContract('ScenarioVersion', stripKeys(item));
            expect(parsed.ok).toBe(true);
            if (!parsed.ok) return;
            const version = parsed.value;
            const bytes = (await h.ports.blob.get(version.interventionsS3Key))?.bytes;
            expect(parseOps(bytes)).toEqual(expected.ops);
            expect(version.interventionsChecksum).toBe(checksumOf(bytes ?? new Uint8Array()));
            expect(version.operationCount).toBe(expected.ops.length);
            if (expected.ai) {
              expect(version.createdBy).toEqual({
                kind: 'AI_APPROVED',
                userId: ADMIN_SUB,
                proposalId: PROPOSAL,
                candidateId: candidateId(expected.candidate ?? 0),
              });
              expect(version.parentVersionId).toBe(SOURCE_VERSION);
              expect(version.demandRevisionId).toBe(DEMAND);
            } else {
              expect(version.createdBy).toEqual({ kind: 'USER', userId: ADMIN_SUB });
            }
          }
        },
      ),
    );
  });
});

/** Drops the key attributes the contract does not declare. */
function stripKeys(item: Record<string, unknown> | null): Record<string, unknown> {
  const rest: Record<string, unknown> = { ...item };
  delete rest['PK'];
  delete rest['SK'];
  delete rest['ProjectItemsPK'];
  return rest;
}
