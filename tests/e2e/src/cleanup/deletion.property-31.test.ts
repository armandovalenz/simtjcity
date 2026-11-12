import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { initialDeletionState, stepDeletion, type CleanupAction, type DeletionObservation } from './deletion.js';

const rec = fc.record({ status: fc.constantFrom('DELETING', 'DELETED', 'FAILED' as const), failureCode: fc.constant('X') });
const obs = fc.oneof(
  fc.record({ kind: fc.constant('delete-response' as const), httpStatus: fc.constantFrom(200, 202, 403, 404, 409, 503), record: fc.option(rec, { nil: null }), envelope: fc.option(fc.record({ code: fc.constantFrom('A', 'B'), retryable: fc.boolean() }), { nil: null }) }),
  fc.record({ kind: fc.constant('status' as const), record: rec }),
  fc.nat(2000).map((elapsedSeconds) => ({ kind: 'tick' as const, elapsedSeconds })),
);
describe('Feature: integrated-e2e', () => {
  it('Property 31: Deletion polling state machine (Validates: Requirements 1.11, 15.2, 15.3, 15.4, 15.12)', () => {
    // Feature: integrated-e2e, Property 31: Deletion polling state machine
    // @req REQ-INTEGRATED-E2E-15
    fc.assert(
      fc.property(fc.array(obs, { maxLength: 15 }), (seq) => {
        let s = initialDeletionState('prj-a', 'key-1');
        let resends = 0;
        let ended = false;
        let sawDeleted = false;
        for (const o of seq as DeletionObservation[]) {
          if (ended) break;
          if ((o.kind === 'status' || o.kind === 'delete-response') && o.record?.status === 'DELETED') sawDeleted = true;
          const r = stepDeletion(s, o);
          s = r.state;
          const a: CleanupAction = r.action;
          if (a.kind === 'resend') { resends++; expect(a.idempotencyKey).toBe('key-1'); }
          if (a.kind === 'verify') { expect(sawDeleted).toBe(true); ended = true; }
          if (a.kind === 'stranded') ended = true;
          if (a.kind === 'poll') expect(a.afterSeconds).toBe(5);
        }
        expect(resends).toBeLessThanOrEqual(1);
      }),
    );
  });
  it('examples: timeout, 409 stranded, 503 then resend once', () => {
    const s0 = initialDeletionState('prj-a', 'k');
    expect(stepDeletion(s0, { kind: 'tick', elapsedSeconds: 1200 }).action.kind).toBe('poll');
    expect(stepDeletion(s0, { kind: 'tick', elapsedSeconds: 1201 }).action).toMatchObject({ kind: 'stranded', reason: 'E2E_CLEANUP_TIMEOUT' });
    expect(stepDeletion(s0, { kind: 'delete-response', httpStatus: 409, record: null, envelope: { code: 'PROJECT_HAS_ACTIVE_RUNS', retryable: false } }).action).toMatchObject({ kind: 'stranded', reason: 'PROJECT_HAS_ACTIVE_RUNS' });
    const r = stepDeletion(s0, { kind: 'delete-response', httpStatus: 503, record: null, envelope: { code: 'PROJECT_DELETION_FAILED', retryable: true } });
    expect(r.action).toEqual({ kind: 'resend', idempotencyKey: 'k' });
    expect(stepDeletion(r.state, { kind: 'status', record: { status: 'FAILED', failureCode: 'Z' } }).action).toMatchObject({ kind: 'stranded', reason: 'FAILED:Z' });
  });
});
