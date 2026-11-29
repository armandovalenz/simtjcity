// Properties 33, 34, 35 and 38 of the ai-planning-agent design (Requirement 17), against the
// in-memory ports. 100 runs each. A failure prints its seed and shrunk counterexample.
import { ROLES, type Operation, type Role } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FaultInjector, withFaults } from '../adapters/memory/faults.js';
import { ConditionFailed } from '../ports/db.js';
import { DomainError } from '../http/errors.js';
import { ADMIN_SUB, USER_A_SUB } from '../../test/support/harness.js';
import {
  PROJECT,
  SCENARIO,
  SOURCE_VERSION,
  T0,
  reverse,
} from '../../test/support/approval-world.js';
import {
  USER_MESSAGE,
  counterOf,
  deps,
  draft,
  helperArtifactKeys,
  helperPointers,
  helperWorld,
  input,
  noIssues,
  storeHelperProposal,
  storeSnapshot,
} from '../../test/support/helper-world.js';
import { approveCandidate } from './approval.js';
import { persistHelperProposal, utcDay } from './helper-proposals.js';
import { recordAccepted, rejectCandidate } from './proposal-decisions.js';
import { aiRateCounterKey, scenarioKey } from '../store/items.js';

const RUNS = { numRuns: 100 };
const CORRELATION = '66666666-6666-4666-8666-666666666666';

// ---------------------------------------------------------------------------
// Property 33
// ---------------------------------------------------------------------------
type OpKind = 'valid' | 'unknownEdge' | 'conflict' | 'validatorError';
type Fault = 'none' | 'artifactPut' | 'transact';

describe('Property 33: The Helper_API persists only validated drafts, once, and artifact first', () => {
  it('Validates: Requirements 17.9, 17.10, 17.12, 17.13, 17.14, 17.52', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...ROLES),
        fc.boolean(),
        fc.constantFrom<OpKind>('valid', 'unknownEdge', 'conflict', 'validatorError'),
        fc.constantFrom<Fault>('none', 'artifactPut', 'transact'),
        fc.integer({ min: 0, max: 2 }),
        fc.integer({ min: 2, max: 200 }),
        async (role, headOk, kind, fault, retries, edge) => {
          const { h } = await helperWorld();
          const operations: Operation[] =
            kind === 'unknownEdge'
              ? [reverse('op-h1', 5000 + edge)]
              : kind === 'conflict'
                ? [reverse('op-h1', edge), reverse('op-h2', edge)]
                : [reverse('op-h1', edge)];
          const make = (injected: Fault) => {
            const faults = new FaultInjector();
            if (injected === 'artifactPut') faults.failNth('blob.putImmutable', 1);
            if (injected === 'transact') faults.failNth('db.transact', 1, new Error('boom'));
            return {
              ...deps(h),
              db: withFaults('db', h.ports.db, faults),
              blob: withFaults('blob', h.ports.blob, faults),
            };
          };
          const turn = (injected: Fault) =>
            persistHelperProposal(
              make(injected),
              input({
                role,
                draft: draft(operations),
                request: {
                  ...input().request,
                  scenarioVersionId: headOk ? SOURCE_VERSION : 'v000002',
                },
                validator:
                  kind === 'validatorError'
                    ? () => [
                        {
                          code: 'X',
                          severity: 'ERROR',
                          message: 'm',
                          opId: 'op-h1',
                          affectedIds: [],
                        },
                      ]
                    : noIssues,
              }),
            );
          const invariants = async () => {
            const pointers = helperPointers(h);
            const artifacts = helperArtifactKeys(h);
            // A pointer is never visible without its artifact, and no artifact is stranded.
            expect(pointers.length).toBeLessThanOrEqual(1);
            expect(artifacts.length).toBe(pointers.length);
            for (const pointer of pointers) {
              const key = String(pointer['resultS3Key']);
              expect(artifacts).toContain(key);
              const text = Buffer.from((await h.ports.blob.get(key))?.bytes ?? []).toString();
              const stored = JSON.parse(text) as {
                origin: string;
                requiresUserApproval: boolean;
                candidates: { validated: boolean }[];
              };
              expect(stored.origin).toBe('HELPER_CHAT');
              expect(stored.requiresUserApproval).toBe(true);
              expect(stored.candidates).toHaveLength(1);
              expect(stored.candidates[0]?.validated).toBe(true);
              expect(text).not.toContain(USER_MESSAGE);
              expect(JSON.stringify(pointer)).not.toContain(USER_MESSAGE);
            }
            expect(await counterOf(h, ADMIN_SUB)).toBe(pointers.length);
          };
          const mayStore =
            role !== 'simtj-scenario-runner' &&
            role !== 'simtj-player' &&
            headOk &&
            kind === 'valid';
          const first = await turn(fault);
          await invariants();
          if (!mayStore) {
            expect(first.kind).toBe('REFUSED');
            expect(storeSnapshot(h).some((l) => l.includes('HELPER_CHAT'))).toBe(false);
            return;
          }
          if (fault !== 'none') {
            // A failed write leaves no artifact that this call wrote; a retry then succeeds.
            expect(first.kind).toBe('REFUSED');
            expect(helperArtifactKeys(h)).toEqual([]);
          } else {
            expect(first.kind).toBe('STORED');
          }
          const second = await turn('none');
          expect(second.kind).toBe('STORED');
          await invariants();
          const snapshot = storeSnapshot(h);
          const blobs = h.ports.blob.currentKeys();
          for (let i = 0; i < retries; i += 1) {
            const again = await turn('none');
            expect(again).toMatchObject({ kind: 'STORED', replay: true });
            if (again.kind === 'STORED' && second.kind === 'STORED') {
              expect(again.card.proposalId).toBe(second.card.proposalId);
            }
          }
          expect(storeSnapshot(h)).toEqual(snapshot);
          expect(h.ports.blob.currentKeys()).toEqual(blobs);
        },
      ),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 34
// ---------------------------------------------------------------------------
describe('Property 34: Only the Approval_Endpoint creates a version, and only on the proposal source head', () => {
  it('Validates: Requirements 17.30, 17.31, 17.32, 17.34, 17.56', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('none', 'REJECTED', 'ACCEPTED'),
        fc.constantFrom(SOURCE_VERSION, 'v000002', 'v000003', 'v000009'),
        async (decision, expectedHeadVersionId) => {
          const { h } = await helperWorld();
          const ids = await storeHelperProposal(h);
          const versionCount = () =>
            h.ports.db.items().filter((i) => String(i['SK']).startsWith('VERSION#')).length;
          // Storing a proposal creates no version.
          expect(versionCount()).toBe(1);
          const record = {
            projectId: PROJECT,
            ...ids,
            sub: ADMIN_SUB,
            decidedAt: T0,
            correlationId: CORRELATION,
          };
          if (decision === 'REJECTED') await rejectCandidate(h.ports.db, record);
          if (decision === 'ACCEPTED') await recordAccepted(h.ports.db, record);
          const before = storeSnapshot(h);
          let code: string | undefined;
          let created: Awaited<ReturnType<typeof approveCandidate>> | undefined;
          try {
            created = await approveCandidate(h.deps, {
              projectId: PROJECT,
              ...ids,
              sub: USER_A_SUB,
              request: { expectedHeadVersionId },
              validator: noIssues,
              correlationId: CORRELATION,
            });
          } catch (error) {
            code = error instanceof DomainError ? error.code : 'UNEXPECTED';
          }
          if (decision === 'REJECTED') {
            expect(code).toBe('PROPOSAL_DECIDED');
          } else if (expectedHeadVersionId !== SOURCE_VERSION) {
            expect(code).toBe('VERSION_CONFLICT');
          } else {
            expect(code).toBeUndefined();
          }
          // A version exists after the interaction exactly when the approval succeeded.
          expect(versionCount()).toBe(1 + (created === undefined ? 0 : 1));
          if (created === undefined) {
            expect(storeSnapshot(h)).toEqual(before);
          } else {
            expect(created.createdBy).toEqual({
              kind: 'AI_APPROVED',
              userId: USER_A_SUB,
              proposalId: ids.proposalId,
              candidateId: ids.candidateId,
            });
            expect(created.parentVersionId).toBe(SOURCE_VERSION);
          }
        },
      ),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 35
// ---------------------------------------------------------------------------
describe('Property 35: Reject records a decision and changes nothing else', () => {
  it('Validates: Requirements 17.35, 17.36, 17.37, 17.38', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.array(fc.constantFrom(ADMIN_SUB, USER_A_SUB), { minLength: 1, maxLength: 4 }),
        async (alreadyAccepted, callers) => {
          const { h } = await helperWorld();
          const ids = await storeHelperProposal(h);
          const base = {
            projectId: PROJECT,
            ...ids,
            decidedAt: h.ports.clock.now().toISOString(),
            correlationId: CORRELATION,
          };
          if (alreadyAccepted) await recordAccepted(h.ports.db, { ...base, sub: ADMIN_SUB });
          const before = storeSnapshot(h);
          const blobs = h.ports.blob.currentKeys();
          const bytes = await Promise.all(
            blobs.map(async (key) => Buffer.from((await h.ports.blob.get(key))?.bytes ?? [])),
          );
          let first: unknown;
          let winner: string | undefined;
          for (const sub of callers) {
            try {
              const out = await rejectCandidate(h.ports.db, { ...base, sub });
              expect(alreadyAccepted).toBe(false);
              winner ??= sub;
              expect(sub).toBe(winner);
              expect(out.decision.decision).toBe('REJECTED');
              // Replays return the same body.
              if (first === undefined) first = out.decision;
              else expect(out.decision).toEqual(first);
            } catch (error) {
              expect(error).toBeInstanceOf(DomainError);
              expect((error as DomainError).code).toBe('PROPOSAL_DECIDED');
              expect(alreadyAccepted || sub !== winner).toBe(true);
            }
          }
          const after = storeSnapshot(h);
          const added = after.filter((line) => !before.includes(line));
          expect(before.every((line) => after.includes(line))).toBe(true);
          expect(added).toHaveLength(alreadyAccepted ? 0 : 1);
          if (!alreadyAccepted) expect(added[0]).toContain('"decision":"REJECTED"');
          // Scenario, versions, runs and artifacts are byte-equal.
          expect(h.ports.blob.currentKeys()).toEqual(blobs);
          const bytesAfter = await Promise.all(
            blobs.map(async (key) => Buffer.from((await h.ports.blob.get(key))?.bytes ?? [])),
          );
          expect(bytesAfter.map(String)).toEqual(bytes.map(String));
          expect((await h.ports.db.get(scenarioKey(PROJECT, SCENARIO)))?.['headVersionId']).toBe(
            SOURCE_VERSION,
          );
        },
      ),
      RUNS,
    );
  });
});

// ---------------------------------------------------------------------------
// Property 38
// ---------------------------------------------------------------------------
type Event =
  | { t: 'planning'; sub: 0 | 1 }
  | { t: 'proposal'; sub: 0 | 1; key: number }
  | { t: 'refused'; sub: 0 | 1; why: 'stale' | 'invalid' | 'role' }
  | { t: 'failed'; sub: 0 | 1; key: number }
  | { t: 'text'; sub: 0 | 1 }
  | { t: 'approve' }
  | { t: 'reject' }
  | { t: 'day' };

const subOf = (n: 0 | 1) => (n === 0 ? ADMIN_SUB : USER_A_SUB);
const roleOf = (n: 0 | 1): Role => (n === 0 ? 'simtj-admin' : 'simtj-scenario-admin');
const bit = fc.constantFrom<0 | 1>(0, 1);
const eventArbitrary: fc.Arbitrary<Event> = fc.oneof(
  { weight: 3, arbitrary: bit.map((sub): Event => ({ t: 'planning', sub })) },
  {
    weight: 5,
    arbitrary: fc
      .record({ sub: bit, key: fc.integer({ min: 0, max: 3 }) })
      .map((e): Event => ({ t: 'proposal', ...e })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({ sub: bit, why: fc.constantFrom('stale', 'invalid', 'role') })
      .map((e): Event => ({ t: 'refused', ...e })),
  },
  {
    weight: 2,
    arbitrary: fc
      .record({ sub: bit, key: fc.integer({ min: 4, max: 6 }) })
      .map((e): Event => ({ t: 'failed', ...e })),
  },
  { weight: 1, arbitrary: bit.map((sub): Event => ({ t: 'text', sub })) },
  { weight: 1, arbitrary: fc.constant<Event>({ t: 'approve' }) },
  { weight: 1, arbitrary: fc.constant<Event>({ t: 'reject' }) },
  { weight: 1, arbitrary: fc.constant<Event>({ t: 'day' }) },
);

describe('Property 38: Helper proposals count once per persisted proposal against the shared daily limit', () => {
  it('Validates: Requirements 17.58, 17.59, 17.60, 17.62', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 500 })),
        fc.array(eventArbitrary, { minLength: 1, maxLength: 14 }),
        async (limit, events) => {
          const { h } = await helperWorld();
          h.ports.params.set('maxAiRequestsPerUserPerDay', limit);
          const model = new Map<string, number>();
          const stored = new Set<string>();
          const storedIds: { proposalId: string; candidateId: string }[] = [];
          let headMoved = false;
          const days = new Set<string>([utcDay(h.ports.clock.now())]);
          const slot = (sub: 0 | 1) => `${subOf(sub)}|${utcDay(h.ports.clock.now())}`;
          for (const event of events) {
            const pointersBefore = helperPointers(h).length;
            const artifactsBefore = helperArtifactKeys(h).length;
            switch (event.t) {
              case 'planning': {
                // The Planning_API admission: the same item, the same condition (Requirement 9).
                const now = h.ports.clock.now();
                const admitted = (model.get(slot(event.sub)) ?? 0) < limit;
                try {
                  await h.ports.db.update(
                    aiRateCounterKey(subOf(event.sub), utcDay(now)),
                    {
                      set: { expiresAt: Math.floor(now.getTime() / 1000) + 2 * 86_400 },
                      add: { requestCount: 1 },
                    },
                    {
                      kind: 'or',
                      conditions: [
                        { kind: 'attributeNotExists', attribute: 'requestCount' },
                        { kind: 'lessThan', attribute: 'requestCount', value: limit },
                      ],
                    },
                  );
                  expect(admitted).toBe(true);
                  model.set(slot(event.sub), (model.get(slot(event.sub)) ?? 0) + 1);
                } catch (error) {
                  expect(error).toBeInstanceOf(ConditionFailed);
                  expect(admitted).toBe(false);
                }
                break;
              }
              case 'proposal': {
                const id = `${String(event.sub)}|${String(event.key)}`;
                const outcome = await persistHelperProposal(
                  deps(h),
                  input({
                    sub: subOf(event.sub),
                    role: roleOf(event.sub),
                    key: `idem-property-turn-${String(event.key)}`,
                    draft: draft([reverse('op-h1', 10 + event.key)]),
                  }),
                );
                if (headMoved) {
                  expect(outcome).toMatchObject({ kind: 'REFUSED', failure: 'PROPOSAL_STALE' });
                } else if (stored.has(id)) {
                  expect(outcome).toMatchObject({ kind: 'STORED', replay: true });
                } else if ((model.get(slot(event.sub)) ?? 0) >= limit) {
                  // At the limit: no pointer, no artifact, and the fixed message key.
                  expect(outcome).toMatchObject({
                    kind: 'REFUSED',
                    failure: 'PROPOSAL_RATE_LIMITED',
                  });
                  expect(helperPointers(h).length).toBe(pointersBefore);
                  expect(helperArtifactKeys(h).length).toBe(artifactsBefore);
                } else {
                  expect(outcome).toMatchObject({ kind: 'STORED', replay: false });
                  if (outcome.kind === 'STORED') {
                    storedIds.push({
                      proposalId: outcome.card.proposalId,
                      candidateId: outcome.card.candidateId,
                    });
                  }
                  stored.add(id);
                  model.set(slot(event.sub), (model.get(slot(event.sub)) ?? 0) + 1);
                }
                break;
              }
              case 'refused': {
                const outcome = await persistHelperProposal(
                  deps(h),
                  input({
                    sub: subOf(event.sub),
                    role: event.why === 'role' ? 'simtj-player' : roleOf(event.sub),
                    key: 'idem-property-refused-1',
                    draft: draft([reverse('op-h1', event.why === 'invalid' ? 9999 : 30)]),
                    request: {
                      ...input().request,
                      scenarioVersionId: event.why === 'stale' ? 'v000009' : SOURCE_VERSION,
                    },
                  }),
                );
                expect(outcome.kind).toBe('REFUSED');
                break;
              }
              case 'failed': {
                const faults = new FaultInjector();
                faults.failNth('db.transact', 1, new Error('boom'));
                const outcome = await persistHelperProposal(
                  { ...deps(h), db: withFaults('db', h.ports.db, faults) },
                  input({
                    sub: subOf(event.sub),
                    role: roleOf(event.sub),
                    key: `idem-property-turn-${String(event.key)}`,
                    draft: draft([reverse('op-h1', 40)]),
                  }),
                );
                expect(outcome.kind).toBe('REFUSED');
                break;
              }
              case 'text':
                // A turn with no draft never reaches the persister.
                break;
              case 'approve': {
                const target = storedIds[0];
                if (target === undefined) break;
                try {
                  await approveCandidate(h.deps, {
                    projectId: PROJECT,
                    ...target,
                    sub: ADMIN_SUB,
                    request: { expectedHeadVersionId: SOURCE_VERSION },
                    validator: noIssues,
                    correlationId: CORRELATION,
                  });
                  headMoved = true;
                } catch (error) {
                  expect(error).toBeInstanceOf(DomainError);
                }
                break;
              }
              case 'reject': {
                const target = storedIds[0];
                if (target === undefined) break;
                try {
                  await rejectCandidate(h.ports.db, {
                    projectId: PROJECT,
                    ...target,
                    sub: ADMIN_SUB,
                    decidedAt: h.ports.clock.now().toISOString(),
                    correlationId: CORRELATION,
                  });
                } catch (error) {
                  expect(error).toBeInstanceOf(DomainError);
                }
                break;
              }
              case 'day':
                // The counter item carries a two-day TTL: stay inside it, so an expired item
                // never reads as a lost count.
                if (days.size >= 3) break;
                h.ports.clock.advanceSeconds(86_400);
                days.add(utcDay(h.ports.clock.now()));
                break;
            }
            // The counter equals the model after every event; no other event moves it.
            for (const sub of [0, 1] as const) {
              for (const day of days) {
                expect(await counterOf(h, subOf(sub), day)).toBe(
                  model.get(`${subOf(sub)}|${day}`) ?? 0,
                );
              }
            }
          }
        },
      ),
      RUNS,
    );
  });
});
