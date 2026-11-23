export type DeletionStatus = 'DELETING' | 'DELETED' | 'FAILED';
export interface RecordLike {
  readonly status: DeletionStatus;
  readonly failureCode?: string | null;
}
export interface EnvelopeLike {
  readonly code: string;
  readonly retryable: boolean;
}
export type DeletionObservation =
  | { kind: 'delete-response'; httpStatus: number; record: RecordLike | null; envelope: EnvelopeLike | null }
  | { kind: 'status'; record: RecordLike }
  | { kind: 'tick'; elapsedSeconds: number };
export type CleanupAction =
  | { kind: 'poll'; afterSeconds: 5 }
  | { kind: 'resend'; idempotencyKey: string }
  | { kind: 'verify' }
  | { kind: 'stranded'; reason: string; lastStatus: DeletionStatus | null };
export interface DeletionState {
  readonly projectId: string;
  readonly idempotencyKey: string;
  readonly resent: boolean;
  readonly last: DeletionStatus | null;
  readonly done: boolean;
}
export const CLEANUP_DELETION_BOUND_SECONDS = 1200;
const POLL: CleanupAction = { kind: 'poll', afterSeconds: 5 };

export function initialDeletionState(projectId: string, idempotencyKey: string): DeletionState {
  return { projectId, idempotencyKey, resent: false, last: null, done: false };
}

export function stepDeletion(
  s: DeletionState,
  o: DeletionObservation,
  boundSeconds: number = CLEANUP_DELETION_BOUND_SECONDS,
): { state: DeletionState; action: CleanupAction } {
  if (s.done) return { state: s, action: POLL };
  const strand = (reason: string, last: DeletionStatus | null) => ({
    state: { ...s, last, done: true },
    action: { kind: 'stranded', reason, lastStatus: last } as CleanupAction,
  });
  const failedOrRetry = (reason: string, last: DeletionStatus | null) =>
    s.resent
      ? strand(reason, last)
      : {
          state: { ...s, resent: true, last },
          action: { kind: 'resend', idempotencyKey: s.idempotencyKey } as CleanupAction,
        };
  if (o.kind === 'tick') {
    if (o.elapsedSeconds > boundSeconds) return strand('E2E_CLEANUP_TIMEOUT', s.last);
    return { state: s, action: POLL };
  }
  if (o.kind === 'delete-response') {
    if (o.envelope !== null) {
      return o.envelope.retryable ? failedOrRetry(o.envelope.code, s.last) : strand(o.envelope.code, s.last);
    }
  }
  const rec = o.record;
  if (rec === null) return { state: s, action: POLL };
  if (rec.status === 'DELETED') return { state: { ...s, last: 'DELETED', done: true }, action: { kind: 'verify' } };
  if (rec.status === 'FAILED') {
    return failedOrRetry(`FAILED:${rec.failureCode ?? 'UNKNOWN'}`, 'FAILED');
  }
  return { state: { ...s, last: 'DELETING' }, action: POLL };
}
