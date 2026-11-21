// Status polling (Requirements 17.3, 18.17, 22.22). Pure. The next read starts only after the
// previous one returned, and never earlier than 2 seconds after the previous read started.
import type { ClientError } from '../../../shared';

export const POLL_INTERVAL_MS = 2000;

export function nextPollDelay(lastRequestStartedAt: number, now: number): number {
  return Math.max(0, POLL_INTERVAL_MS - (now - lastRequestStartedAt));
}

/**
 * Failed status reads in a row after which a poll stops, even when every error was retryable.
 * With one read every 2 s this bounds an outage to about 10 s of "Trying again" before the error
 * is shown and the user can start over. There was no deadline before; this is it.
 */
export const MAX_FAILED_POLL_READS = 5;

/** Codes that never get better by reading again (ED-17 for `NOT_FOUND`). */
const STOP_CODES: ReadonlySet<string> = new Set(['NOT_FOUND', 'FORBIDDEN', 'VALIDATION_ERROR']);

/** True when a failed status read must end the poll at once, whatever the count. */
export function isTerminalReadError(error: ClientError): boolean {
  const status = error.status;
  return (
    !error.envelope.retryable ||
    STOP_CODES.has(error.envelope.code) ||
    status === 400 ||
    status === 403 ||
    status === 404
  );
}

/**
 * What a poll does after a failed status read: `stop` on a non-retryable error (403, 404
 * `NOT_FOUND`, validation; as `pollPlan` stops on `NOT_FOUND`), or once `failedReadsInARow` (this
 * read included) reaches `MAX_FAILED_POLL_READS`; otherwise `retry`.
 */
export function pollReadOutcome(error: ClientError, failedReadsInARow: number): 'retry' | 'stop' {
  if (isTerminalReadError(error)) return 'stop';
  return failedReadsInARow >= MAX_FAILED_POLL_READS ? 'stop' : 'retry';
}

export type PollEvent =
  | {
      readonly kind: 'returned';
      readonly at: number;
      readonly terminal: boolean;
      readonly notFound: boolean;
    }
  | { readonly kind: 'tick'; readonly at: number };

/**
 * The start times of the reads a runner makes for a stream of events: each `tick` starts a read
 * after `nextPollDelay`; a read that returned terminal or `NOT_FOUND` stops the plan.
 */
export function pollPlan(events: readonly PollEvent[]): readonly number[] {
  const starts: number[] = [];
  let stopped = false;
  let inFlight = false;
  for (const event of events) {
    if (stopped) break;
    if (event.kind === 'returned') {
      inFlight = false;
      if (event.terminal || event.notFound) stopped = true;
      continue;
    }
    if (inFlight) continue;
    const last = starts.at(-1);
    const at = last === undefined ? event.at : event.at + nextPollDelay(last, event.at);
    starts.push(at);
    inFlight = true;
  }
  return starts;
}
