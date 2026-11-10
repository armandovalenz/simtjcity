// Project deletion rules (Requirements 21.4 to 21.8; design WS-17, WS-18). Pure: the dialog owns
// timers, requests and navigation, and runs the effects this module returns.
import type { ContractOf } from '@simtj/contracts';
import type { RuntimeConfig } from '../../shared/config/runtime-config';
import type { ApiResult, ClientError } from '../../shared/api/types';

type ProjectDeletionRecord = ContractOf<'ProjectDeletionRecord'>;

/** A-26 starting value: the interval between `projects.deletion` polls. */
export const DELETION_POLL_MS = 5000;

/** WS-18: how long an operator can recover the stored files, by environment. */
export const RECOVERY_WINDOW_DAYS: Readonly<Record<RuntimeConfig['envName'], number>> = {
  dev: 30,
  demo: 90,
};

/** Exact and case-sensitive: no trimming and no Unicode normalization (21.4). */
export function confirmEnabled(typed: string, projectName: string): boolean {
  return typed === projectName;
}

export type DeletionPhase =
  | { kind: 'confirming' }
  | { kind: 'deleting'; idempotencyKey: string; nextPollInMs: number }
  | { kind: 'deleted' }
  | { kind: 'failed'; idempotencyKey: string; error: ClientError };

export type DeletionInput =
  | { kind: 'confirm'; idempotencyKey: string }
  | { kind: 'deleteResult'; result: ApiResult<ProjectDeletionRecord> }
  | { kind: 'pollResult'; result: ApiResult<ProjectDeletionRecord> }
  | { kind: 'retry' };

export type DeletionEffect =
  | { kind: 'sendDelete'; idempotencyKey: string }
  | { kind: 'schedulePoll'; ms: number }
  | { kind: 'finish' }
  | { kind: 'none' };

const NONE: DeletionEffect = { kind: 'none' };

/** The `FAILED` record as a ClientError, so `ErrorMessage` can show it (21.8). */
export function failureAsClientError(
  record: ProjectDeletionRecord,
  correlationId: string,
): ClientError {
  const failure = record.failure ?? { code: 'PROJECT_DELETION_FAILED' as const, retryable: true };
  return {
    envelope: {
      code: failure.code,
      message: 'Client error.',
      correlationId,
      retryable: failure.retryable,
    },
    status: null,
    source: 'server',
  };
}

function afterResult(
  phase: Extract<DeletionPhase, { kind: 'deleting' }>,
  result: ApiResult<ProjectDeletionRecord>,
): { phase: DeletionPhase; effect: DeletionEffect } {
  if (!result.ok) {
    return {
      phase: { kind: 'failed', idempotencyKey: phase.idempotencyKey, error: result.error },
      effect: NONE,
    };
  }
  const record = result.data;
  if (record.status === 'DELETED')
    return { phase: { kind: 'deleted' }, effect: { kind: 'finish' } };
  if (record.status === 'FAILED') {
    return {
      phase: {
        kind: 'failed',
        idempotencyKey: phase.idempotencyKey,
        error: failureAsClientError(record, record.correlationId),
      },
      effect: NONE,
    };
  }
  return {
    phase: {
      kind: 'deleting',
      idempotencyKey: phase.idempotencyKey,
      nextPollInMs: DELETION_POLL_MS,
    },
    effect: { kind: 'schedulePoll', ms: DELETION_POLL_MS },
  };
}

/** The transitions of WS-17. An input that does not apply to the phase changes nothing. */
export function stepDeletion(
  phase: DeletionPhase,
  input: DeletionInput,
): { phase: DeletionPhase; effect: DeletionEffect } {
  switch (phase.kind) {
    case 'confirming':
      if (input.kind === 'confirm') {
        return {
          phase: {
            kind: 'deleting',
            idempotencyKey: input.idempotencyKey,
            nextPollInMs: DELETION_POLL_MS,
          },
          effect: { kind: 'sendDelete', idempotencyKey: input.idempotencyKey },
        };
      }
      return { phase, effect: NONE };
    case 'deleting':
      if (input.kind === 'deleteResult' || input.kind === 'pollResult') {
        return afterResult(phase, input.result);
      }
      return { phase, effect: NONE };
    case 'failed':
      if (input.kind === 'retry') {
        return {
          phase: {
            kind: 'deleting',
            idempotencyKey: phase.idempotencyKey,
            nextPollInMs: DELETION_POLL_MS,
          },
          effect: { kind: 'sendDelete', idempotencyKey: phase.idempotencyKey },
        };
      }
      return { phase, effect: NONE };
    case 'deleted':
      return { phase, effect: NONE };
  }
}
