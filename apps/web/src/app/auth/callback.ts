// Callback classification (Requirements 1.5 to 1.8). Pure.

export interface PendingSignIn {
  verifier: string;
  state: string;
  correlationId: string;
  returnTo: string;
}

export type CallbackDecision =
  | { kind: 'exchange'; code: string; pending: PendingSignIn }
  | {
      kind: 'failed';
      reason: 'CANCELLED_OR_FAILED' | 'STATE_MISMATCH' | 'NO_PENDING';
      correlationId: string;
    }
  | { kind: 'accessDenied'; correlationId: string };

export function classifyCallback(
  search: URLSearchParams,
  pending: PendingSignIn | null,
  newCorrelationId: () => string,
): CallbackDecision {
  const correlationId = pending?.correlationId ?? newCorrelationId();
  const error = search.get('error');
  if (error === 'access_denied') return { kind: 'accessDenied', correlationId };
  if (error !== null) return { kind: 'failed', reason: 'CANCELLED_OR_FAILED', correlationId };
  if (pending === null) return { kind: 'failed', reason: 'NO_PENDING', correlationId };
  const code = search.get('code');
  if (code === null || code === '') {
    return { kind: 'failed', reason: 'CANCELLED_OR_FAILED', correlationId };
  }
  if (search.get('state') !== pending.state) {
    return { kind: 'failed', reason: 'STATE_MISMATCH', correlationId };
  }
  return { kind: 'exchange', code, pending };
}
