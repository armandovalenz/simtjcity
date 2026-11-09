// Feature: web-shell-auth, Property 39: Project deletion succeeds only on `DELETED` and every attempt reuses one key
// Validates: Requirements 21.5, 21.6, 21.7, 21.8
import type { ContractOf } from '@simtj/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ApiResult, ClientError } from '../../shared/api/types';
import {
  DELETION_POLL_MS,
  stepDeletion,
  type DeletionEffect,
  type DeletionInput,
  type DeletionPhase,
} from './delete-project';

type Record_ = ContractOf<'ProjectDeletionRecord'>;

const CORRELATION_ID = '3f1c8a52-7d0e-4b6a-9c1f-0a2b3c4d5e6f';
const SUB = '0b6f1c3e-6a4e-4d2b-9f1a-2c3d4e5f6a7b';

function record(status: Record_['status']): Record_ {
  const base = {
    schemaVersion: '1.0.0',
    projectId: 'prj_00000000000000000000000000',
    status,
    requestedBy: SUB,
    startedAt: '2026-01-01T00:00:00.000Z',
    correlationId: CORRELATION_ID,
  } as unknown as Record_;
  if (status === 'FAILED') {
    return {
      ...base,
      finishedAt: '2026-01-01T00:01:00.000Z',
      failure: { code: 'PROJECT_DELETION_FAILED', retryable: true },
    } as Record_;
  }
  if (status === 'DELETED') return { ...base, finishedAt: '2026-01-01T00:01:00.000Z' } as Record_;
  return base;
}

const clientError: ClientError = {
  envelope: { code: 'SERVICE_UNAVAILABLE', message: 'x', correlationId: CORRELATION_ID, retryable: true },
  status: 503,
  source: 'server',
};

const okResult = (status: Record_['status']): ApiResult<Record_> => ({
  ok: true,
  status: 200,
  data: record(status),
  correlationId: CORRELATION_ID,
});

const resultArb = fc.oneof(
  fc.constantFrom<Record_['status']>('DELETING', 'DELETED', 'FAILED').map(okResult),
  fc.constant<ApiResult<Record_>>({ ok: false, error: clientError }),
);

const inputArb: fc.Arbitrary<DeletionInput> = fc.oneof(
  fc.uuid().map((idempotencyKey) => ({ kind: 'confirm' as const, idempotencyKey })),
  resultArb.map((result) => ({ kind: 'deleteResult' as const, result })),
  resultArb.map((result) => ({ kind: 'pollResult' as const, result })),
  fc.constant<DeletionInput>({ kind: 'retry' }),
);

describe('Property 39: deletion succeeds only on DELETED and every attempt reuses one key', () => {
  it('finishes only when a result carries DELETED, and never leaves `deleted`', () => {
    fc.assert(
      fc.property(fc.array(inputArb, { maxLength: 30 }), (inputs) => {
        let phase: DeletionPhase = { kind: 'confirming' };
        for (const input of inputs) {
          const before = phase;
          const step = stepDeletion(phase, input);
          phase = step.phase;
          if (step.effect.kind === 'finish') {
            expect(before.kind).toBe('deleting');
            expect(phase.kind).toBe('deleted');
            expect(
              (input.kind === 'deleteResult' || input.kind === 'pollResult') &&
                input.result.ok &&
                input.result.data.status === 'DELETED',
            ).toBe(true);
          }
          if (before.kind === 'deleted') expect(phase.kind).toBe('deleted');
        }
      }),
    );
  });

  it('sends every DELETE with the key of the first confirmation', () => {
    fc.assert(
      fc.property(fc.uuid(), fc.array(inputArb, { maxLength: 30 }), (key, inputs) => {
        let phase: DeletionPhase = { kind: 'confirming' };
        const effects: DeletionEffect[] = [];
        const first = stepDeletion(phase, { kind: 'confirm', idempotencyKey: key });
        phase = first.phase;
        effects.push(first.effect);
        for (const input of inputs) {
          // A second `confirm` cannot occur: the dialog creates one key per opening.
          const step = stepDeletion(phase, input.kind === 'confirm' ? { kind: 'retry' } : input);
          phase = step.phase;
          effects.push(step.effect);
        }
        for (const effect of effects) {
          if (effect.kind === 'sendDelete') expect(effect.idempotencyKey).toBe(key);
        }
      }),
    );
  });

  it('polls every 5 s while the record says DELETING', () => {
    const start = stepDeletion({ kind: 'confirming' }, { kind: 'confirm', idempotencyKey: 'k' });
    expect(start.effect).toEqual({ kind: 'sendDelete', idempotencyKey: 'k' });
    const again = stepDeletion(start.phase, { kind: 'deleteResult', result: okResult('DELETING') });
    expect(again.effect).toEqual({ kind: 'schedulePoll', ms: DELETION_POLL_MS });
    expect(DELETION_POLL_MS).toBe(5000);
    const poll = stepDeletion(again.phase, { kind: 'pollResult', result: okResult('DELETING') });
    expect(poll.effect).toEqual({ kind: 'schedulePoll', ms: 5000 });
  });

  it('turns a FAILED record and an error into `failed`, and retry reuses the key', () => {
    const start = stepDeletion({ kind: 'confirming' }, { kind: 'confirm', idempotencyKey: 'k' });
    const failedRecord = stepDeletion(start.phase, {
      kind: 'pollResult',
      result: okResult('FAILED'),
    });
    expect(failedRecord.phase.kind).toBe('failed');
    expect(failedRecord.effect.kind).toBe('none');
    if (failedRecord.phase.kind === 'failed') {
      expect(failedRecord.phase.error.envelope.code).toBe('PROJECT_DELETION_FAILED');
      expect(failedRecord.phase.error.envelope.correlationId).toBe(CORRELATION_ID);
    }
    const failedError = stepDeletion(start.phase, {
      kind: 'deleteResult',
      result: { ok: false, error: clientError },
    });
    expect(failedError.phase.kind).toBe('failed');
    const retried = stepDeletion(failedError.phase, { kind: 'retry' });
    expect(retried.effect).toEqual({ kind: 'sendDelete', idempotencyKey: 'k' });
  });
});
