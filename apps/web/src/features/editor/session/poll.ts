// Status polling (Requirements 17.3, 18.17, 22.22). Pure. The next read starts only after the
// previous one returned, and never earlier than 2 seconds after the previous read started.
export const POLL_INTERVAL_MS = 2000;

export function nextPollDelay(lastRequestStartedAt: number, now: number): number {
  return Math.max(0, POLL_INTERVAL_MS - (now - lastRequestStartedAt));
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
