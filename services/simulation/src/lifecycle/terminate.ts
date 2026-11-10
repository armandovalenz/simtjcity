// Writes a terminal status (FAILED or CANCELLED) for a run whose current non-terminal status
// may change underneath the writer (the runner moves QUEUED → PREPARING → RUNNING on its own).
// A REJECTED outcome with a non-terminal stored status means "the status moved, try again from
// there"; a terminal stored status means another writer already decided, and that wins.
import type { Run, RunStatus } from '@simtj/contracts';
import {
  isTerminalStatus,
  transition,
  type TransitionDeps,
  type TransitionOutcome,
  type TransitionRequest,
} from './transition.js';

/** Re-reads allowed after a REJECTED outcome (cancel uses 3, 6.4). */
export const TERMINATE_ATTEMPTS = 3;

export async function terminateRun(
  deps: TransitionDeps,
  run: Pick<Run, 'runId' | 'status' | 'correlationId'>,
  to: 'FAILED' | 'CANCELLED',
  set: TransitionRequest['set'],
  correlationId: string = run.correlationId,
): Promise<TransitionOutcome> {
  let from: RunStatus = run.status;
  let out: TransitionOutcome | undefined;
  for (let attempt = 0; attempt < TERMINATE_ATTEMPTS; attempt++) {
    out = await transition(deps, {
      runId: run.runId,
      from,
      to,
      correlationId,
      ...(set === undefined ? {} : { set }),
    });
    if (out.kind !== 'REJECTED' || isTerminalStatus(out.stored)) return out;
    from = out.stored;
  }
  return out as TransitionOutcome;
}
